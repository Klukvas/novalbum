#!/usr/bin/env bash
# Dress rehearsal of production on this machine: start, smoke, browser path, backup, restore, rollback. Own volumes, removed at the end.
#   scripts/rehearsal.sh [--no-build] [--keep]
set -euo pipefail
cd "$(dirname "$0")/.."
r() { openssl rand -hex 24; }
export ENV_FILE=infra/.env.rehearsal COMPOSE_EXTRA="-p qr-album-rehearsal -f infra/docker-compose.rehearsal.yml" TAG=${TAG:-rehearsal}
pass=$(r)
umask 077
cat > $ENV_FILE <<X
NODE_ENV=production
APP_HOST=localhost:8443
APP_URL=https://localhost:8443
ACME_EMAIL=rehearsal@example.com
MEDIA_URL=https://localhost:9444/media
TRUST_PROXY=1
APP_SECRET=$(r)
FACES_TOKEN=$(r)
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
CREEM_API_KEY=
BREVO_API_KEY=
X
source scripts/_prod.sh
keep=; build=1; for a in "$@"; do [ "$a" = --keep ] && keep=1; [ "$a" = --no-build ] && build=; done
trap '[ -n "$keep" ] || { dc --profile tools down -v --remove-orphans >/dev/null 2>&1; rm -f $ENV_FILE; }' EXIT
step() { echo "--- $*"; }
[ -z "$build" ] || { step build; dc build; }
step "storage, database, migration"
dc up -d --no-build s3 s3media tls mailpit redis
bucket() { dc run --rm --no-deps -T --entrypoint node api -e "const {S3Client,CreateBucketCommand,PutBucketPolicyCommand}=require('@aws-sdk/client-s3');(async()=>{const c=(e,k,s,r='eu-central')=>new S3Client({endpoint:e,region:r,forcePathStyle:true,maxAttempts:10,credentials:{accessKeyId:k,secretAccessKey:s}});await c('http://s3:9000','rehearsal','rehearsal-secret').send(new CreateBucketCommand({Bucket:'backups'}));const m=c('http://s3media:9000','rehearsal-media','rehearsal-media-secret','auto');await m.send(new CreateBucketCommand({Bucket:'media'}));await m.send(new PutBucketPolicyCommand({Bucket:'media',Policy:JSON.stringify({Version:'2012-10-17',Statement:[{Effect:'Allow',Principal:{AWS:['*']},Action:['s3:GetObject'],Resource:['arn:aws:s3:::media/*']}]})}))})().catch(e=>{console.error(e);process.exit(1)})"; }
bucket
dc up -d --no-build --wait postgres
dc run --rm -T migrate
step "all services"; dc up -d --no-build --wait --wait-timeout 180
# Inside a container "localhost" is the container itself, so the stand-ins are reached by their service name.
step preflight; PREFLIGHT_ARGS="-e S3_PUBLIC_ENDPOINT=https://tls:9443 -e MEDIA_URL=https://tls:9444/media -e NODE_TLS_REJECT_UNAUTHORIZED=0" scripts/preflight.sh
step smoke; LEGAL=1 scripts/smoke.sh "$(val APP_URL)"
step "guest path in a browser"; APP_URL=https://localhost:8443 API=https://localhost:8443/api INSECURE_TLS=1 NODE_NO_WARNINGS=1 NODE_TLS_REJECT_UNAUTHORIZED=0 node e2e/guest.mjs android
step "backup and restore"; dc exec -T backup backup.sh once | tail -2
dc exec -T postgres psql -U app -d app -Atc "select 'live rows: '||count(*) from \"Photo\""
dc exec -T postgres psql -U app -d app -Atc "select pg_switch_wal()" >/dev/null; sleep 3
scripts/restore-check.sh
step rollback; for i in api web faces; do docker tag "${IMAGE_PREFIX}qr-album-$i:$TAG" "${IMAGE_PREFIX}qr-album-$i:$TAG-previous"; done
cp infra/.current /tmp/qr-album-current 2>/dev/null || true; scripts/rollback.sh "$TAG-previous"; rm -f infra/.current; [ -f /tmp/qr-album-current ] && mv /tmp/qr-album-current infra/.current
echo "rehearsal passed"
