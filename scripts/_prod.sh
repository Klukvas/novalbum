# Shared by deploy.sh, rollback.sh and restore-check.sh.
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
ENV_FILE=${ENV_FILE:-infra/.env.prod}
[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE. Copy .env.example and fill it in."; exit 1; }
APP_ENV_FILE=$(realpath "$ENV_FILE"); export APP_ENV_FILE
dc() { docker compose --env-file "$ENV_FILE" -f infra/docker-compose.prod.yml ${COMPOSE_EXTRA:-} "$@"; }
val() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed "s/[[:space:]]#.*//; s/[[:space:]]*$//; s/^['\"]//; s/['\"]$//"; }
