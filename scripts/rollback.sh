#!/usr/bin/env bash
# Starts an earlier version: scripts/rollback.sh [tag]. Images stay on the server, so it takes seconds.
# Migrations are written to work with the previous version (add first, remove a release later), so the database is not touched.
set -euo pipefail
source "$(dirname "$0")/_prod.sh"
export TAG=${1:-$(cat infra/.previous)}
for i in api web faces; do docker image inspect "${IMAGE_PREFIX}qr-album-$i:$TAG" >/dev/null || { echo "no image qr-album-$i:$TAG on this server"; exit 1; }; done
dc up -d --no-build --wait --wait-timeout 180 web api worker faces
scripts/smoke.sh "$(val APP_URL)" && echo "$TAG" > infra/.current && echo "running $TAG"
