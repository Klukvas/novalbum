#!/bin/bash
# Runs beside Postgres. Full copy every night at BACKUP_HOUR (UTC), 30 kept; WAL goes out continuously from Postgres itself.
set -u
run() { pgbackrest --stanza=main "$@"; }
until run stanza-create && run check; do echo "backup: waiting for the database and the bucket"; sleep 10; done
[ "${1:-}" = once ] && { run --type=full backup; exit $?; }
run info --output=json | grep -q '"type":"full"' || run --type=full backup
while :; do
  now=$(date -u +%s); next=$(date -u -d "today ${BACKUP_HOUR:-2}:30" +%s); [ "$next" -le "$now" ] && next=$((next + 86400))
  sleep $((next - now))
  if run --type=full backup; then [ -n "${BACKUP_PING_URL:-}" ] && curl -fsS -m 10 "$BACKUP_PING_URL" >/dev/null; else echo "backup: FAILED"; fi
done
