#!/usr/bin/env bash
# Runs in GitHub Actions: sends the scripts of this commit to the server and rolls the published images out there.
#   scripts/release.sh            deploy TAG
#   scripts/release.sh rollback   go back to TAG, or to the version before the current one
# Needs HOST, HOST_KEY (a line of known_hosts), SSH_KEY. Settings and keys of the site live only on the server, in infra/.env.prod.
set -euo pipefail
: "${HOST:?}" "${HOST_KEY:?}" "${SSH_KEY:?}"; TAG=${TAG:-}
[[ $TAG =~ ^[0-9a-f]{0,12}$ ]] || { echo "a version is 12 characters of the commit"; exit 1; }
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT; umask 077
echo "$SSH_KEY" > "$dir/key"; echo "$HOST_KEY" > "$dir/hosts"
on() { ssh -i "$dir/key" -o IdentitiesOnly=yes -o UserKnownHostsFile="$dir/hosts" -o StrictHostKeyChecking=yes -o ServerAliveInterval=30 "deploy@$HOST" "$@"; }
if [ "${1:-}" = rollback ]; then on "cd /opt/qr-album && scripts/rollback.sh $TAG" < /dev/null; exit; fi
[ -n "$TAG" ] || { echo "no TAG"; exit 1; }
git archive HEAD infra scripts .env.example | on "tar x -C /opt/qr-album"
# The token dies with this job, so nothing that opens the registry stays on the server.
echo "${TOKEN:?}" | on "docker login ghcr.io -u github --password-stdin" > /dev/null
on "cd /opt/qr-album && TAG=$TAG PG_TAG=${PG_TAG:?} IMAGE_PREFIX=${IMAGE_PREFIX:?} scripts/deploy.sh; s=\$?; docker logout ghcr.io > /dev/null; exit \$s" < /dev/null
