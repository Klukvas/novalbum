#!/usr/bin/env bash
# Runs in GitHub Actions: sends the scripts of this commit to the server and rolls the published images out there.
#   scripts/release.sh            deploy TAG
#   scripts/release.sh rollback   go back to TAG, or to the version before the current one
# Needs HOST, HOST_KEY (a line of known_hosts), SSH_KEY, and SECRETS_JSON / VARS_JSON of the environment "production".
# Every run writes infra/.env.prod on the server from that environment (scripts/env-render.py, scripts/env-install.sh).
set -euo pipefail
: "${HOST:?}" "${HOST_KEY:?}" "${SSH_KEY:?}"; TAG=${TAG:-}
[[ $TAG =~ ^[0-9a-f]{0,12}$ ]] || { echo "a version is 12 characters of the commit"; exit 1; }
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT; umask 077

# Built here, before any connection: a missing key stops the job while the server is untouched.
render() {
  if [ -z "${SECRETS_JSON:-}" ] || [ -z "${VARS_JSON:-}" ]; then
    echo "SECRETS_JSON and VARS_JSON are not set: add them to the workflow"; return 1
  fi
  python3 "$(dirname "$0")/env-render.py" --out "$dir/env" --tag "$1"
}
if render "${1:-release}${TAG:+-$TAG}"; then rendered=yes; else rendered=no; fi
# The rendered file holds what ssh and the rest need; the full secret set leaves this process here.
unset SECRETS_JSON VARS_JSON

echo "$SSH_KEY" > "$dir/key"; echo "$HOST_KEY" > "$dir/hosts"
on() { ssh -i "$dir/key" -o IdentitiesOnly=yes -o UserKnownHostsFile="$dir/hosts" -o StrictHostKeyChecking=yes -o ServerAliveInterval=30 "deploy@$HOST" "$@"; }
install_env() { on "cd /opt/qr-album && scripts/env-install.sh" < "$dir/env"; }

if [ "${1:-}" = rollback ]; then
  # Going back must not depend on today's settings: without new ones the version starts with the file already there.
  if [ $rendered = no ] || ! install_env; then echo "settings not updated: rolling back with the settings already on the server"; fi
  on "cd /opt/qr-album && scripts/rollback.sh $TAG" < /dev/null; exit
fi
[ $rendered = yes ] || exit 1
[ -n "$TAG" ] || { echo "no TAG"; exit 1; }
git archive HEAD infra scripts .env.example | on "tar x -C /opt/qr-album"
install_env
# The token dies with this job, so nothing that opens the registry stays on the server.
echo "${TOKEN:?}" | on "docker login ghcr.io -u github --password-stdin" > /dev/null
on "cd /opt/qr-album && TAG=$TAG PG_TAG=${PG_TAG:?} IMAGE_PREFIX=${IMAGE_PREFIX:?} scripts/deploy.sh; s=\$?; docker logout ghcr.io > /dev/null; exit \$s" < /dev/null
