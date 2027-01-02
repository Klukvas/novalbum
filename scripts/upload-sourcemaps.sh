#!/usr/bin/env bash
# Sends the browser source maps of the released web image to Sentry, for release = TAG. CI runs it after the images are built
# and before the rollout (docs/RUNBOOK.md, "Ошибки в Sentry"). It never stops a release: without a token it skips,
# and any failure is one warning line with exit 0.
#   TAG                 the 12-character image tag, also the release the browser reports
#   IMAGE_PREFIX        as for scripts/rehearsal.sh; the image ${IMAGE_PREFIX}qr-album-web:$TAG must be on this machine
#   SENTRY_AUTH_TOKEN   secret, read by sentry-cli from the environment only: never an argument, a build argument or output
#   SENTRY_ORG, SENTRY_PROJECT_WEB   slugs; SENTRY_URL only for a region the token does not name, e.g. https://de.sentry.io/
# The maps come from the stage web-maps of infra/node.Dockerfile, which the image build has already cached. Before anything
# is sent, every mapped file the image serves is compared with the built one minus its sourceMappingURL comment.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 0

# sentry-cli 3.3.5, the release binary itself: no package install script runs. Checksums from checksums.txt of @sentry/cli@3.3.5.
CLI_VERSION=3.3.5
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) CLI_ASSET=sentry-cli-Linux-x86_64 CLI_SUM=81bda3da764c957cdc9ddc6d368f9a2e1e4a1e385b6272180a0373830acaecdb ;;
  Linux-aarch64) CLI_ASSET=sentry-cli-Linux-aarch64 CLI_SUM=a7ed9089f28466ee830219100f70b6f13e9a7a7d03d54f9840e9b84436468661 ;;
  Darwin-*) CLI_ASSET=sentry-cli-Darwin-universal CLI_SUM=92a8672a36a885124e0fa688d9f146520a237c9a6b8b780037d6817a0b81b263 ;;
  *) CLI_ASSET='' CLI_SUM='' ;;
esac

if [ -n "${GITHUB_ACTIONS:-}" ]; then warn() { echo "::warning title=Source maps not uploaded::$*"; exit 0; }
else warn() { echo "warning: source maps not uploaded: $*" >&2; exit 0; }; fi

if [ -z "${SENTRY_AUTH_TOKEN:-}" ]; then echo "source maps: SENTRY_AUTH_TOKEN is empty, upload skipped"; exit 0; fi
# Out of the environment at once: only sentry-cli gets it back, in its own environment.
token=$SENTRY_AUTH_TOKEN
unset SENTRY_AUTH_TOKEN
[[ ${TAG:-} =~ ^[0-9a-f]{12}$ ]] || warn "TAG is not a 12-character release tag"
[[ ${SENTRY_ORG:-} =~ ^[a-z0-9][a-z0-9_-]{0,63}$ ]] || warn "SENTRY_ORG is empty or not a slug"
[[ ${SENTRY_PROJECT_WEB:-} =~ ^[a-z0-9][a-z0-9_-]{0,99}$ ]] || warn "SENTRY_PROJECT_WEB is empty or not a slug"
[[ -z ${SENTRY_URL:-} || ${SENTRY_URL} =~ ^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$ ]] || warn "SENTRY_URL is not an address like https://de.sentry.io/"
[ -n "$CLI_ASSET" ] || warn "no sentry-cli build for $(uname -sm)"
image="${IMAGE_PREFIX:-}qr-album-web:$TAG"
docker image inspect "$image" > /dev/null 2>&1 || warn "$image is not on this machine"

dir=$(mktemp -d) || warn "no temporary directory"
cid=
trap 'if [ -n "$cid" ]; then docker rm -f "$cid" > /dev/null 2>&1; fi; rm -rf "$dir"' EXIT

# The same Dockerfile, context and build arguments as the web image, so the build stages come from its cache.
docker build -q -f infra/node.Dockerfile --target web-maps \
  --build-arg NEXT_PUBLIC_BRAND_NAME --build-arg NEXT_PUBLIC_BRAND_DOMAIN --build-arg NEXT_PUBLIC_BRAND_SUPPORT_EMAIL \
  --build-arg NEXT_PUBLIC_BRAND_ABUSE_EMAIL --build-arg NEXT_PUBLIC_BRAND_LEGAL_ENTITY \
  --output "type=local,dest=$dir/built" . > "$dir/build.log" 2>&1 || { tail -5 "$dir/build.log" >&2; warn "the maps stage did not build"; }
cid=$(docker create "$image" 2> /dev/null) || warn "cannot open $image"
docker cp "$cid:/app/apps/web/.next/static" "$dir/served" > /dev/null 2>&1 || warn "cannot copy the scripts out of $image"

python3 -I - "$dir/built/static" "$dir/served" <<'PYTHON' || warn "the maps do not belong to $image"
import posixpath, re, sys
from pathlib import Path
built, served = Path(sys.argv[1]), Path(sys.argv[2])
# The rule of the stage web-files in infra/node.Dockerfile.
tail = re.compile(rb"\n(?://# sourceMappingURL=([^\n]*)|/\*# sourceMappingURL=([^\n]*?)\*/)\s*\Z")
def files(root):
    return {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()}
made, shipped = files(built), files(served)
maps = {f for f in made if f.endswith(".map")}
# A file is mapped when its comment names a map of this build (Turbopack names maps by their own hash).
ends = {f: tail.search((built / f).read_bytes()) for f in made if f.endswith((".js", ".mjs", ".cjs", ".css"))}
def target(f, m):
    ref = (m.group(1) or m.group(2) or b"").strip().decode("utf-8", "replace")
    return posixpath.normpath(posixpath.join(posixpath.dirname(f), ref)) if ref and "//" not in ref and not ref.startswith("data:") else None
mapped = {f for f, m in ends.items() if m and target(f, m) in maps}
if not maps:
    sys.exit("the build wrote no source maps")
if any(f.endswith(".map") for f in shipped):
    sys.exit("the image serves a source map")
# Every script of the image must be a file of this build, byte for byte once its comment is cut (a few, such as the
# polyfills, have no map). Only the folder named after the random build id holds manifests without maps, which may
# differ when the stage was built again.
chunks = {f for f in shipped if f.startswith("chunks/") and f.endswith(".js")}
if not chunks & mapped:
    sys.exit("no script of the image has a map in this build")
if chunks - made:
    sys.exit(f"{len(chunks - made)} scripts of the image are not in this build")
for name in sorted(chunks | (mapped & shipped)):
    data, m = (built / name).read_bytes(), ends.get(name)
    if (data[: m.start() + 1] if m else data) != (served / name).read_bytes():
        sys.exit(f"{name} differs")
if mapped - shipped:
    sys.exit(f"{len(mapped - shipped)} mapped files are not in the image")
print(f"source maps: {len(mapped)} files of the image match their {len(maps)} maps")
PYTHON

sha() { if command -v sha256sum > /dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
cache=${SENTRY_CLI_CACHE:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}}
cli="$cache/sentry-cli-$CLI_VERSION"
if [ ! -f "$cli" ] || [ "$(sha "$cli")" != "$CLI_SUM" ]; then
  curl -fsSL --proto '=https' --retry 3 -o "$dir/sentry-cli" "https://downloads.sentry-cdn.com/sentry-cli/$CLI_VERSION/$CLI_ASSET" ||
    warn "sentry-cli $CLI_VERSION could not be downloaded"
  [ "$(sha "$dir/sentry-cli")" = "$CLI_SUM" ] || warn "sentry-cli $CLI_VERSION has a wrong checksum"
  mkdir -p "$cache" && mv "$dir/sentry-cli" "$cli" || warn "cannot keep sentry-cli in $cache"
fi
chmod 755 "$cli" && [ "$(sha "$cli")" = "$CLI_SUM" ] || warn "sentry-cli $CLI_VERSION has a wrong checksum"

# Names become ~/_next/static/<path>: Sentry matches them to the abs_path app:///_next/static/<path> that scrubEvent gives
# a frame of the site (packages/shared/src/report.ts). sentry-cli reads no .env here and checks for no updates.
# shellcheck disable=SC2088 # the ~ is Sentry's "any scheme and host", not a home directory
prefix='~/_next/static'
[ -n "${SENTRY_URL:-}" ] || unset SENTRY_URL
if (cd "$dir" && SENTRY_AUTH_TOKEN=$token SENTRY_PROJECT=$SENTRY_PROJECT_WEB SENTRY_LOAD_DOTENV=0 SENTRY_DISABLE_UPDATE_CHECK=true SENTRY_NO_PROGRESS_BAR=1 \
  "$cli" sourcemaps upload --release "$TAG" --url-prefix "$prefix" built/static > "$dir/upload.log" 2>&1); then
  grep -E '^\s*(> )?(Uploaded|Found|Bundled|Nothing|File upload complete|Processing completed)' "$dir/upload.log" | head -5
  echo "source maps: uploaded for release $TAG"
else
  tail -5 "$dir/upload.log" >&2
  warn "sentry-cli could not upload them"
fi
exit 0
