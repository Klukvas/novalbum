#!/usr/bin/env bash
# Frees the disk of old versions: the running one and the one before it stay. Called after a successful deploy.
set -euo pipefail
source "$(dirname "$0")/_prod.sh"
keep=" $(cat infra/.current infra/.previous 2>/dev/null | tr '\n' ' ') "
[ "$keep" != "  " ] || { echo "nothing is known to be running, so nothing is removed"; exit 0; }
docker images --format '{{.Repository}} {{.Tag}}' | while read -r repo tag; do
  case $repo in "${IMAGE_PREFIX}"qr-album-web|"${IMAGE_PREFIX}"qr-album-api|"${IMAGE_PREFIX}"qr-album-faces|"${IMAGE_PREFIX}"qr-album-migrate) ;; *) continue;; esac
  [[ $keep == *" $tag "* ]] || docker rmi "$repo:$tag" > /dev/null || true
done
docker image prune -f > /dev/null
echo "images kept:$keep, disk: $(df -h --output=avail . | tail -1 | tr -d ' ') free"
