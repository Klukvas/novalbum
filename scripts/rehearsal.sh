#!/usr/bin/env bash
# One private Compose project, using the same installed protocol as production.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
r() { openssl rand -hex 24; }
step() { echo "--- ${SECONDS}s $*"; }
keep=; build=1
for a in "$@"; do case $a in --keep) keep=1;; --no-build) build=;; *) exit 1;; esac; done
tmp=$(mktemp -d)
tmp=$(cd "$tmp" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
export RELEASE_PROJECT="rehearsal-$(openssl rand -hex 8)" RELEASE_BASE="$tmp/infra" RELEASE_OVERLAY="$tmp/overlay.yml"
export TAG=${TAG:-rehearsal} PG_TAG=${PG_TAG:-17} IMAGE_PREFIX=${IMAGE_PREFIX:-}
export APP_ENV_FILE="$tmp/infra/.env.prod" RELEASE_OVERRIDE= BUILDX_CONFIG="$tmp/buildx"
if [ -z "$IMAGE_PREFIX" ] && [ -n "$build" ]; then IMAGE_PREFIX="$RELEASE_PROJECT/"; fi
mkdir "$tmp/infra" "$tmp/scripts" "$tmp/.release.tools"
cp scripts/{deploy,rollback,clean-images,_prod,restore-check,preflight,creem-products,smoke}.sh "$tmp/scripts/"
cp "$tmp/scripts/"* "$tmp/.release.tools/"
cp infra/Caddyfile "$tmp/infra/"
# Compose versions shipped with older Docker Desktop need file-backed configs and explicit ports.
python3 - "$tmp" <<'PYTHON'
import socket, sys, textwrap
from pathlib import Path
assert sys.version_info >= (3, 12), "Python 3.12 required"
root = Path(sys.argv[1])
for port in (8443, 9443, 9444):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", port))
prod = Path("infra/docker-compose.prod.yml").read_text()
overlay, tls = Path("infra/docker-compose.rehearsal.yml").read_text().split("    content: |\n")
(root / "tls").write_text(textwrap.dedent(tls))
overlay = overlay.replace('  caddy: { ports: !override ["127.0.0.1:8443:8443"] }', '')
(root / "overlay.yml").write_text(overlay + f'    file: "{root}/tls"\n')
ports = '["80:80", "443:443", "443:443/udp"]'
assert ports in prod
prod = prod.replace(ports, '["127.0.0.1:8443:8443"]')
prod = prod.replace("x-shared: &shared", "x-shared: &shared\n  REHEARSAL: 'yes'")
(root / "infra/docker-compose.prod.yml").write_text(prod)
(root / "candidate.yml").write_text(prod)
PYTHON
pass=$(r)
cat > "$APP_ENV_FILE" <<X
NODE_ENV=production
APP_HOST=localhost:8443
APP_URL=https://localhost:8443
ACME_EMAIL=rehearsal@example.com
MEDIA_URL=https://localhost:9444/media
TRUST_PROXY=1
APP_SECRET=$(r)
FACES_TOKEN=$(r)
FACES_ENABLED=true
METRICS_TOKEN=$(r)
POSTGRES_USER=app
POSTGRES_DB=app
POSTGRES_PASSWORD=$pass
DATABASE_URL=postgresql://app:$pass@postgres:5432/app
REDIS_URL=redis://redis:6379
S3_ENDPOINT=http://s3:9000
S3_PUBLIC_ENDPOINT=https://localhost:9443
S3_REGION=eu-central
S3_ACCESS_KEY=rehearsal
S3_SECRET_KEY=rehearsal-secret
S3_PATH_STYLE=true
S3_BUCKET_ORIGINALS=originals
S3_BUCKET_ARCHIVE=archive
MEDIA_S3_ENDPOINT=http://s3media:9000
MEDIA_S3_REGION=auto
MEDIA_S3_ACCESS_KEY=rehearsal-media
MEDIA_S3_SECRET_KEY=rehearsal-media-secret
S3_BUCKET_MEDIA=media
BACKUP_S3_ENDPOINT=tls:9443
BACKUP_S3_REGION=eu-central
BACKUP_S3_BUCKET=backups
BACKUP_S3_ACCESS_KEY=rehearsal
BACKUP_S3_SECRET_KEY=rehearsal-secret
BACKUP_S3_VERIFY_TLS=n
BACKUP_PASSPHRASE=$(r)
MAIL_DRIVER=smtp
SMTP_URL=smtp://mailpit:1025
MAIL_FROM=album@example.com
BILLING_DRIVER=fake
REHEARSAL=yes
LEGAL_PUBLISHED=true
LEGAL_ADDRESS=Kyiv
LEGAL_DATE=01.01.2030
LOG_LEVEL=info
CREEM_API_KEY=creem_test_$(r)
CREEM_WEBHOOK_SECRET=$(r)
BREVO_API_KEY=$(r)
CLOUDFLARE_API_TOKEN=$(r)
DEPLOY_CONFIRMED=yes
# end
X
source "$tmp/scripts/_prod.sh"
dc --profile tools config --quiet
for tool in heif-enc ffmpeg node; do command -v "$tool" >/dev/null || { echo "missing $tool"; exit 1; }; done
node -e 'require("playwright")'
published_tag=$TAG
legacy_tag=$(openssl rand -hex 6)
aliases=
cleanup() {
  if [ -n "$keep" ]; then echo "kept $RELEASE_PROJECT in $tmp"; return; fi
  dc --profile tools down -v --remove-orphans
  for ref in $aliases; do docker image rm --no-prune "$ref" >/dev/null 2>&1 || true; done
  if [ "$IMAGE_PREFIX" = "$RELEASE_PROJECT/" ]; then
    for name in web api faces migrate; do docker image rm --no-prune "${IMAGE_PREFIX}qr-album-$name:$published_tag" >/dev/null 2>&1 || true; done
    docker image rm --no-prune "${IMAGE_PREFIX}qr-album-postgres:$PG_TAG" >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
if [ -n "$build" ]; then
  step build
  # The source tree is used for builds only. CI publishes these exact tags afterwards.
  docker compose -p "$RELEASE_PROJECT" --project-directory "$PWD/infra" --env-file "$APP_ENV_FILE" \
    -f "$tmp/infra/docker-compose.prod.yml" --profile tools build web api migrate faces postgres
fi
docker run --rm --pull never --entrypoint sh "${IMAGE_PREFIX}qr-album-migrate:$TAG" -ec '
  test -f /app/.env.example
  test -z "$(find /app -name node_modules -prune -o \( -name ".env*" ! -path /app/.env.example -o -name .releases -o -name ".incoming.*" \) -print -quit)"'
# Source maps go to Sentry only (scripts/upload-sourcemaps.sh): the site serves neither a map nor a link to one.
docker run --rm --pull never --entrypoint sh "${IMAGE_PREFIX}qr-album-web:$TAG" -ec '
  test -z "$(find /app -name "*.map" -print -quit)"
  ! grep -rqs "sourceMappingURL=" /app/apps/web/.next/static'
step "legacy installation"
earlier_tag=$(openssl rand -hex 6)
legacy_tags=$legacy_tag
if [ "${REHEARSAL_SSH:-}" = yes ]; then
  legacy_tags="$earlier_tag $legacy_tag"
  step "build 9d58864 from its own sources"
  baseline=$(git rev-parse --short=12 9d58864)
  mkdir "$tmp/base"
  # Match checkout modes for the unprivileged image users.
  git archive 9d58864 | (umask 022; tar xf - -C "$tmp/base")
  for name in web api faces migrate; do
    ref="${IMAGE_PREFIX}qr-album-$name:$baseline"
    if docker image inspect "$ref" >/dev/null 2>&1; then exit 1; fi
    aliases="$aliases $ref"
  done
  TAG=$baseline docker compose -p "$RELEASE_PROJECT" --env-file "$APP_ENV_FILE" \
    -f "$tmp/base/infra/docker-compose.prod.yml" --profile tools build web api migrate faces
  sed 's/\["80:80", "443:443", "443:443\/udp"\]/["127.0.0.1:8443:8443"]/' \
    "$tmp/base/infra/docker-compose.prod.yml" > "$tmp/infra/docker-compose.prod.yml"
  rm -rf "$tmp/base"
fi
for alias in $legacy_tags; do
  for name in web api faces migrate; do
    ref="${IMAGE_PREFIX}qr-album-$name:$alias"
    if docker image inspect "$ref" >/dev/null 2>&1; then exit 1; fi
    docker tag "${IMAGE_PREFIX}qr-album-$name:${baseline:-$TAG}" "$ref"
    aliases="$aliases $ref"
  done
done
TAG=$legacy_tag
dc up -d --no-build s3 s3media tls mailpit
bucket() { dc run --rm --no-deps -T --entrypoint node api -e "const {S3Client,CreateBucketCommand,PutBucketPolicyCommand}=require('@aws-sdk/client-s3');(async()=>{const c=(e,k,s,r='eu-central')=>new S3Client({endpoint:e,region:r,forcePathStyle:true,maxAttempts:10,credentials:{accessKeyId:k,secretAccessKey:s}});await c('http://s3:9000','rehearsal','rehearsal-secret').send(new CreateBucketCommand({Bucket:'backups'}));const m=c('http://s3media:9000','rehearsal-media','rehearsal-media-secret','auto');await m.send(new CreateBucketCommand({Bucket:'media'}));await m.send(new PutBucketPolicyCommand({Bucket:'media',Policy:JSON.stringify({Version:'2012-10-17',Statement:[{Effect:'Allow',Principal:{AWS:['*']},Action:['s3:GetObject'],Resource:['arn:aws:s3:::media/*']}]})}))})().catch(e=>{console.error(e);process.exit(1)})"; }
bucket
restore="$tmp/scripts/restore-check.sh"
if [ "${REHEARSAL_SSH:-}" = yes ]; then
  step "two SSH releases under umask 0002, first driver, upgraded driver"
  python3 scripts/test_release.py --ssh-legacy "$tmp" "$RELEASE_PROJECT" "$IMAGE_PREFIX" "$PG_TAG" "$earlier_tag" "$legacy_tag"
  restore="$tmp/local/scripts/restore-check.sh"
  step "deploy $baseline with its own driver"
  candidate=$(mktemp -d "$tmp/.incoming.XXXXXXXX")
  tar xf "$tmp/base.tar" -C "$candidate" scripts infra
  cp "$tmp/infra/docker-compose.prod.yml" "$candidate/infra/"
  cp "$APP_ENV_FILE" "$candidate/settings"
  find "$candidate" -type f -exec chmod go-rwx {} +
  python3 "$candidate/scripts/release-driver.py" --rehearsal "$tmp" "$RELEASE_PROJECT" "$RELEASE_OVERLAY" \
    activate "$baseline" "$IMAGE_PREFIX" "$PG_TAG" "${candidate##*/}"
  legacy_tag=$baseline
  cp "$tmp/candidate.yml" "$tmp/infra/docker-compose.prod.yml"
else
  dc up -d --no-build --wait postgres redis
  dc --profile tools run --rm --no-deps -T migrate
  dc up -d --no-build --wait --wait-timeout 180
  # Wait for the startup backup to finish before issuing another backup command.
  for _ in $(seq 120); do
    if dc exec -T backup pgbackrest --stanza=main --output=json info | grep -q '"type":"full"'; then break; fi
    sleep 2
  done
  dc exec -T backup pgbackrest --stanza=main --output=json info | grep -q '"type":"full"'
  step "initial full backup complete"
  printf '%s\n' "$TAG" > "$tmp/infra/.current"
  cp "$tmp/infra/.current" "$tmp/infra/.candidate"
  printf 'IMAGE_PREFIX=%s\nPG_TAG=%s\n' "$IMAGE_PREFIX" "$PG_TAG" > "$tmp/infra/.images"
fi
TAG=$published_tag
release() { python3 scripts/release-driver.py --rehearsal "$tmp" "$RELEASE_PROJECT" "$RELEASE_OVERLAY" "$@"; }
stage() {
  candidate=$(mktemp -d "$tmp/.incoming.XXXXXXXX")
  mkdir "$candidate/infra"
  mkdir "$candidate/scripts"
  cp scripts/{deploy,rollback,clean-images,_prod,restore-check,preflight,creem-products,smoke}.sh "$candidate/scripts/"
  cp "$tmp/infra/"{docker-compose.prod.yml,Caddyfile} "$candidate/infra/"
  sed 's/LOG_LEVEL=info/LOG_LEVEL=warn/' "$APP_ENV_FILE" > "$candidate/settings"
  sed 's/cpu_shares: 512/cpu_shares: 768/;s/mem_limit: 1g/mem_limit: 1100m/' \
    "$tmp/infra/docker-compose.prod.yml" > "$candidate/infra/docker-compose.prod.yml"
  echo '# candidate' >> "$candidate/infra/Caddyfile"
}
activate() { release activate "$TAG" "$IMAGE_PREFIX" "$PG_TAG" "${candidate##*/}"; }
step "import and staged checks"
release recover
stage
sed '/^# end/d' "$APP_ENV_FILE" > "$candidate/settings"
if activate; then exit 1; fi
stage
sed 's/DEPLOY_CONFIRMED=yes/DEPLOY_CONFIRMED=no/' "$APP_ENV_FILE" > "$candidate/settings"
if activate; then exit 1; fi
stage
sed -e 's/LEGAL_PUBLISHED=true/LEGAL_PUBLISHED=false/' -e '/^# end/i\
SKIP_PREFLIGHT=yes\
CREEM_LIVE=true
' "$APP_ENV_FILE" > "$candidate/settings"
if activate; then exit 1; fi
stage
activate
cp "$tmp/.releases/state.json" "$tmp/published"
historical=$(dc exec -T postgres psql -U app -d app -Atc "select date_trunc('second', clock_timestamp())")
[ -n "$historical" ]
step "service settings, guest upload, authenticated faces, archive and mail"
export TEST_TERMS_VERSION=01.01.2030
check_settings() {
  python3 scripts/test_release.py --settings "$tmp" "$RELEASE_PROJECT"
}
check_settings
TMPDIR="$tmp" APP_URL=https://localhost:8443 API=https://localhost:8443/api INSECURE_TLS=1 NODE_NO_WARNINGS=1 NODE_TLS_REJECT_UNAUTHORIZED=0 node e2e/guest.mjs android
dc exec -T api node -e 'fetch("http://mailpit:8025/api/v1/messages").then(r=>r.json()).then(b=>{if(!b.total)process.exit(1)})'
step "signed test payment webhook"
APP_URL=https://localhost:8443 API=https://localhost:8443/api NODE_NO_WARNINGS=1 NODE_TLS_REJECT_UNAUTHORIZED=0 node --input-type=module <<'JS'
import { client } from './scripts/lib.mjs'
const me = client()
await me('POST', '/auth/register', { email: 'payment@example.com', password: 'rehearsal-only-123', studio: 'Demo', locale: 'en', country: 'UA' })
const { url } = await me('POST', '/studio/billing/checkout', { planId: 'start', interval: 'month' })
await me('POST', '/fake-billing/pay', { id: new URL(url).searchParams.get('id') })
const { plan } = await me('GET', '/auth/me')
if (plan.status !== 'ACTIVE' || plan.id !== 'start') throw new Error('test payment not applied')
JS
step "backup and restore"
dc exec -T backup backup.sh once | tail -2
count=$(dc exec -T postgres psql -U app -d app -Atc 'select count(*) from "Photo"')
[ "$count" -gt 0 ]
dc exec -T postgres psql -U app -d app -Atc "select pg_switch_wal()" >/dev/null; sleep 3
EXPECTED_PHOTOS="$count" "$restore"
step "point-in-time restore before guest upload"
EXPECTED_PHOTOS=0 "$restore" "$historical"
step "saved rollback and same-tag refresh"
if [ "${REHEARSAL_SSH:-}" = yes ]; then
  python3 scripts/test_release.py --ssh-rollback "$tmp" "$RELEASE_PROJECT"
else
  release rollback
fi
dc exec -T api sh -c 'test "$LOG_LEVEL" = info'
step "repeat imported release and roll back by tag"
cp "$tmp/.releases/state.json" "$tmp/restored"
dc ps -q | sort > "$tmp/containers"
stage
if [ -n "${baseline:-}" ]; then
  tar xf "$tmp/base.tar" -C "$candidate" scripts infra
  find "$candidate" -type f -exec chmod go-rwx {} +
  cp "$tmp/local/infra/docker-compose.prod.yml" "$candidate/infra/"
else
  cp "$tmp/infra/"{docker-compose.prod.yml,Caddyfile} "$candidate/infra/"
fi
cp "$APP_ENV_FILE" "$candidate/settings"
release activate "$legacy_tag" "$IMAGE_PREFIX" "$PG_TAG" "${candidate##*/}" | grep 'already published'
cmp "$tmp/restored" "$tmp/.releases/state.json"
dc ps -q | sort | cmp "$tmp/containers" -
release rollback "$TAG"
cmp "$tmp/published" "$tmp/.releases/state.json"
check_settings
dc exec -T api sh -c 'test "$LOG_LEVEL" = warn'
step "same-tag refresh"
stage
cp "$APP_ENV_FILE" "$candidate/settings"
release rollback "$TAG" "${candidate##*/}"
dc exec -T api sh -c 'test "$LOG_LEVEL" = info'
step "rollback after refresh"
release rollback
dc exec -T api sh -c 'test "$LOG_LEVEL" = warn'
step "rehearsal passed"
