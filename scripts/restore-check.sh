#!/usr/bin/env bash
# Restore into a private throwaway volume and verify recovery before counting rows.
set -euo pipefail
source "$(dirname "$0")/_prod.sh"
name="restore-$(python3 -c 'import uuid; print(uuid.uuid4())')"
db=$(val POSTGRES_DB); user=$(val POSTGRES_USER)
volume=$(docker volume create)
container=
cleanup() {
  [ -z "$container" ] || docker rm -f "$container" >/dev/null
  docker volume rm "$volume" >/dev/null
}
trap cleanup EXIT
# Only the repository settings and image of the running backup are needed.
backup=$(dc ps -q backup)
image=$(docker inspect -f '{{.Image}}' "$backup")
settings=$(docker inspect -f '{{json .Config.Env}}' "$backup" | python3 -c '
import json, sys
for pair in json.load(sys.stdin):
    if pair.startswith("PGBACKREST_"):
        assert "\n" not in pair
        print(pair)')
restore=(--pull never --network "${RELEASE_PROJECT}_default" -v "$volume:/var/lib/postgresql/data")
while IFS= read -r pair; do
  [[ $pair =~ ^PGBACKREST_[A-Z0-9_]+= ]] || exit 1
  export "$pair"
  restore+=(-e "${pair%%=*}")
done <<< "$settings"
export PGDATA=/var/lib/postgresql/data/pgdata PGBACKREST_PG1_PATH=/var/lib/postgresql/data/pgdata
restore+=(-e PGDATA -e PGBACKREST_PG1_PATH)
docker run --rm "${restore[@]}" --user root --entrypoint bash "$image" -ec '
  install -d -o postgres -g postgres -m 700 "$PGDATA"
  su postgres -s /bin/bash -c '\''exec restore.sh "$@"'\'' restore "$@"
  test "$(cat "$PGDATA/PG_VERSION")" = 17 && test -s "$PGDATA/global/pg_control"
' restore "$@"
container=$(docker run -d --name "$name" "${restore[@]}" --user postgres --entrypoint postgres "$image" -c archive_mode=off -c unix_socket_directories=/tmp)
query() { docker exec "$container" psql -h /tmp -U "${user:-app}" -d "${db:-app}" -Atc "$1"; }
for _ in $(seq 60); do
  if [ "$(query 'select not pg_is_in_recovery()' 2>/dev/null)" = t ]; then
    count=$(query 'select count(*) from "Photo"')
    echo "restored photos $count"
    [ -z "${EXPECTED_PHOTOS:-}" ] || [ "$count" = "$EXPECTED_PHOTOS" ]
    query 'select (select count(*) from "Photographer"), (select count(*) from "Album"), (select max("createdAt") from "Photo")'
    exit 0
  fi
  sleep 2
done
echo "restore did not finish" >&2
exit 1
