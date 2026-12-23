#!/usr/bin/env bash
# Restores the latest copy into a throwaway container and counts rows. Production data is not touched. Run monthly.
set -euo pipefail
source "$(dirname "$0")/_prod.sh"
name=qr-album-restore-check; trap 'docker rm -f $name >/dev/null 2>&1; docker volume rm $name >/dev/null 2>&1' EXIT
db=$(val POSTGRES_DB); user=$(val POSTGRES_USER)
docker volume create $name >/dev/null
dc run --rm --no-deps -T -v $name:/restore -e PGDATA=/restore/pgdata -e PGBACKREST_PG1_PATH=/restore/pgdata --user root --entrypoint bash backup -c 'install -d -o postgres -g postgres -m 700 /restore/pgdata && su postgres -s /bin/bash -c "restore.sh ${*@Q}"' restore "$@"
dc run -d --no-deps -T --name $name -v $name:/restore -e PGDATA=/restore/pgdata -e PGBACKREST_PG1_PATH=/restore/pgdata --entrypoint docker-entrypoint.sh backup postgres -c archive_mode=off -c unix_socket_directories=/tmp >/dev/null
for _ in $(seq 60); do docker exec $name psql -h /tmp -U "${user:-app}" -d "${db:-app}" -Atc 'select not pg_is_in_recovery()' 2>/dev/null | grep -q t && break; sleep 2; done
docker exec $name psql -h /tmp -U "${user:-app}" -d "${db:-app}" -c 'select (select count(*) from "Photographer") photographers, (select count(*) from "Album") albums, (select count(*) from "Photo") photos, (select max("createdAt") from "Photo") last_photo'
