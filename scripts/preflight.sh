#!/usr/bin/env bash
# Checks infra/.env.prod against the real services. Nothing is started and nothing of yours is changed.
#   scripts/preflight.sh            uses the image of the current commit, builds it when it is missing
set -euo pipefail
source "$(dirname "$0")/_prod.sh"
export TAG=${TAG:-$(git rev-parse --short=12 HEAD)}
cores=$(nproc); mem=$(awk '/MemTotal/ {printf "%d", $2/1000000}' /proc/meminfo); disk=$(df -BG --output=avail . | tail -1 | tr -dc 0-9)
echo "server: $cores cores, $mem GB of memory, $disk GB free"
[ "$cores" -ge 4 ] && [ "$mem" -ge 15 ] || echo "warn server is smaller than planned (8 cores, 16 GB)"
[ "$disk" -ge 100 ] || echo "warn less than 100 GB free: archives and imports need room"
[ "$(stat -c %a "$ENV_FILE")" = 600 ] || echo "warn $ENV_FILE is readable by others: chmod 600 $ENV_FILE"
docker image inspect "${IMAGE_PREFIX}qr-album-api:$TAG" >/dev/null 2>&1 || dc build api
dc run --rm --no-deps -T ${PREFLIGHT_ARGS:-} --entrypoint node api dist/preflight.js
