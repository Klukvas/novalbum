#!/usr/bin/env bash
# Starts the current commit on this server: published images when IMAGE_PREFIX is given (GitHub Actions), otherwise built here. Rolls back by itself when the smoke check fails.
# NOT AGREED WITH THE OWNER: never run against a real server before the owner says so.
set -euo pipefail
source "$(dirname "$0")/_prod.sh"
[ "$(val DEPLOY_CONFIRMED)" = yes ] || { echo "The first deploy needs the owner's decision. After it, set DEPLOY_CONFIRMED=yes in $ENV_FILE."; exit 1; }
export TAG=${TAG:-$(git rev-parse --short=12 HEAD)}
prev=$(cat infra/.current 2>/dev/null || true)
echo "deploy $TAG (now running: ${prev:-nothing})"
if [ -n "$IMAGE_PREFIX" ]; then dc --profile tools pull -q --policy missing web api faces migrate postgres; else dc build; fi
# Stops here when a key, an address or a product is wrong: the running version is not touched yet.
[ "$(val SKIP_PREFLIGHT)" = yes ] || scripts/preflight.sh
printf 'IMAGE_PREFIX=%s\nPG_TAG=%s\n' "$IMAGE_PREFIX" "$PG_TAG" > infra/.images
dc up -d --no-build --wait postgres redis
if [ -n "$prev" ]; then echo "copy of the database before the migration"; dc exec -T -u postgres backup pgbackrest --stanza=main --type=incr backup; fi
dc run --rm migrate
if dc up -d --no-build --remove-orphans --wait --wait-timeout 180 && LEGAL=$(val LEGAL_PUBLISHED | grep -x true || true) scripts/smoke.sh "$(val APP_URL)"; then
  echo "$TAG" > infra/.current; [ -n "$prev" ] && [ "$prev" != "$TAG" ] && echo "$prev" > infra/.previous
  echo "deployed $TAG"
  scripts/clean-images.sh || true
  # New texts reach Bing sooner. A refusal there never spoils a release.
  [ -z "$(val INDEXNOW_KEY)" ] || scripts/indexnow.sh "$(val APP_URL)" "$(val INDEXNOW_KEY)" || true
else
  echo "the new version did not start or did not pass the smoke check"; [ -n "$prev" ] && scripts/rollback.sh "$prev"; exit 1
fi
