# Shared by deploy.sh, rollback.sh and restore-check.sh.
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
ENV_FILE=${ENV_FILE:-infra/.env.prod}
[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE. Copy .env.example and fill it in."; exit 1; }
APP_ENV_FILE=$(realpath "$ENV_FILE"); export APP_ENV_FILE
# Where the images of the running version come from. Written by deploy.sh; empty when they are built on this machine.
if [ -z "${IMAGE_PREFIX+x}" ] && [ -f infra/.images ]; then source infra/.images; fi
export IMAGE_PREFIX=${IMAGE_PREFIX:-} PG_TAG=${PG_TAG:-17}
# The version to work with: given, the current commit, or the last one GitHub sent here (that folder has no git).
version() { if [ -n "${TAG:-}" ]; then echo "$TAG"; else git rev-parse --short=12 HEAD 2>/dev/null || cat infra/.candidate; fi; }
dc() { docker compose --env-file "$ENV_FILE" -f infra/docker-compose.prod.yml ${COMPOSE_EXTRA:-} "$@"; }
val() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed "s/[[:space:]]#.*//; s/[[:space:]]*$//; s/^['\"]//; s/['\"]$//"; }
