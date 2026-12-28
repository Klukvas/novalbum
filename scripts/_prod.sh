# Use the driver's selected generation. Only a local rehearsal supplies its own project and overlay.
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P) || exit 1
if [ -x "$root/release" ] || [ -z "${RELEASE_PROJECT:-}" ]; then
  cd "$root" || exit 1
  ./release recover >&2 || exit 1
  selection=$(python3 -I -c '
import json, pathlib, uuid
key = str(uuid.UUID(json.load(open(".releases/state.json"))["current"]))
path = pathlib.Path(".releases", key).resolve()
meta = json.load(open(path / "images.json"))
print(path, meta["TAG"], meta["IMAGE_PREFIX"], meta["PG_TAG"])
') || exit 1
  read -r root TAG IMAGE_PREFIX PG_TAG <<< "$selection"
  RELEASE_PROJECT=qr-album
  RELEASE_BASE=$PWD/infra
  RELEASE_OVERRIDE=$root/runtime.yml
  RELEASE_OVERLAY=
  APP_ENV_FILE=$root/infra/.env.prod
fi
ENV_FILE=${APP_ENV_FILE:?}
compose=(-p "$RELEASE_PROJECT" --project-directory "${RELEASE_BASE:?}" --env-file "$ENV_FILE" -f "$root/infra/docker-compose.prod.yml")
[ -z "${RELEASE_OVERLAY:-}" ] || compose+=(-f "$RELEASE_OVERLAY")
[ -z "${RELEASE_OVERRIDE:-}" ] || compose+=(-f "$RELEASE_OVERRIDE")
dc() {
  env -i PATH="$PATH" HOME="$HOME" ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} ${DOCKER_CONTEXT:+DOCKER_CONTEXT="$DOCKER_CONTEXT"} \
    ${DOCKER_CERT_PATH:+DOCKER_CERT_PATH="$DOCKER_CERT_PATH"} ${DOCKER_TLS_VERIFY:+DOCKER_TLS_VERIFY="$DOCKER_TLS_VERIFY"} \
    TAG="$TAG" IMAGE_PREFIX="$IMAGE_PREFIX" PG_TAG="$PG_TAG" APP_ENV_FILE="$ENV_FILE" \
    docker compose "${compose[@]}" "$@"
}
val() { grep -E "^$1=" "$ENV_FILE" | cut -d= -f2- | sed "s/^'//; s/'$//"; }
