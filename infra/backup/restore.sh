#!/bin/bash
# Restores into an EMPTY data directory. Optional first argument: point in time, e.g. "2026-06-21 03:00:00+00".
set -eu
[ -z "$(ls -A "$PGDATA" 2>/dev/null)" ] || { echo "restore: $PGDATA is not empty, nothing changed"; exit 1; }
if [ -n "${1:-}" ]; then pgbackrest --stanza=main --type=time --target="$1" --target-action=promote restore; else pgbackrest --stanza=main restore; fi
echo "restore: done, start Postgres to replay the log"
