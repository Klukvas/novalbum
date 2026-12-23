#!/usr/bin/env bash
# Runs on the server: replaces infra/.env.prod with the settings file CI rendered, read from stdin.
#   scripts/env-install.sh < rendered-file
# The old file stays untouched when the transfer broke off or when a value the database already relies on changed.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
target=${ENV_FILE:-infra/.env.prod}
volume=qr-album_pg
# Values the running database, the backups or signed links already depend on: replacing one locks them out.
guarded="APP_SECRET POSTGRES_PASSWORD BACKUP_PASSPHRASE"

# Same directory as the target, so the final mv is an atomic rename.
tmp=$(mktemp "$target.XXXXXX"); trap 'rm -f "$tmp"' EXIT
cat > "$tmp"
[ "$(tail -n 1 "$tmp")" = "# end" ] || { echo "settings arrived incomplete, nothing changed"; exit 1; }

# Sets $found to the value of NAME in FILE, without the quotes val() in _prod.sh strips. Builtins only, nothing printed.
value_of() {
  local line; found=
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ $line == "$1="* ]]; then found=${line#*=}; fi
  done < "$2"
  found=${found#[\'\"]}; found=${found%[\'\"]}
}

if [ -f "$target" ] && docker volume inspect "$volume" > /dev/null 2>&1; then
  for name in $guarded; do
    value_of "$name" "$target"; old=$found
    value_of "$name" "$tmp"; new=$found
    # An empty old value was never used by the database, so filling it in is allowed.
    if [ -n "$old" ] && [ "$old" != "$new" ]; then
      echo "$name differs from the value this server already uses; nothing changed. The old value is in $target: put it back into GitHub as docs/RUNBOOK.md, \"Настройки\", says."
      exit 1
    fi
  done
  unset old new found
fi

chmod 600 "$tmp"
mv -f "$tmp" "$target"
echo "settings written, $(grep -cE '^[A-Za-z_][A-Za-z0-9_]*=' "$target") names"
