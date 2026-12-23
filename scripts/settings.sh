#!/usr/bin/env bash
# Fills infra/.env.prod on the server: generates our own secrets, sets the usual values, asks for the keys of the services.
#   scripts/settings.sh            asks for what is still empty; Enter skips. Values already there are never changed
#   scripts/settings.sh NAME ...   asks for these again, for a key that was replaced
# Keys are not shown while typing and are written only to that file.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
f=${ENV_FILE:-infra/.env.prod}
[ -f "$f" ] || cp .env.example "$f"
chmod 600 "$f"
get() { grep -E "^$1=" "$f" | tail -1 | cut -d= -f2- || true; }
put() {
  local line found='' tmp; tmp=$(mktemp "$f.XXXX")
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ $line == "$1="* ]]; then [ -n "$found" ] || printf '%s=%s\n' "$1" "$2"; found=1; else printf '%s\n' "$line"; fi
  done < "$f" > "$tmp"
  [ -n "$found" ] || printf '%s=%s\n' "$1" "$2" >> "$tmp"
  mv "$tmp" "$f"
}
fill() { [ -n "$(get "$1")" ] || put "$1" "$2"; }
ask() { # NAME "what it is" [open]
  local v
  if [ -n "$(get "$1")" ] && [[ " $again " != *" $1 "* ]]; then return; fi
  printf '%s\n  %s: ' "$2" "$1" >&2
  if [ "${3:-}" = open ]; then read -r v || true; else read -rs v || true; echo >&2; fi
  v=$(tr -d '[:space:]' <<< "$v")
  if [ -z "$v" ]; then echo "  skipped" >&2; return; fi
  if [[ $v == *[\#\$\'\"\\]* ]]; then echo "  not saved: a key has no quotes, #, \$ or \\ in it" >&2; return; fi
  put "$1" "$v"; echo "  saved, ${#v} characters" >&2
}
again="$*"

for k in APP_SECRET FACES_TOKEN METRICS_TOKEN POSTGRES_PASSWORD BACKUP_PASSPHRASE; do fill $k "$(openssl rand -hex 32)"; done
fill NODE_ENV production; fill TRUST_PROXY 1; fill LOG_LEVEL info
fill POSTGRES_USER app; fill POSTGRES_DB app; fill REDIS_URL redis://redis:6379
fill DATABASE_URL "postgresql://$(get POSTGRES_USER):$(get POSTGRES_PASSWORD)@postgres:5432/$(get POSTGRES_DB)"
fill MAIL_DRIVER brevo; fill BILLING_DRIVER creem
fill CREEM_LIVE false; fill LEGAL_PUBLISHED false; fill FACES_EU_ENABLED false
fill IMAGE_CONCURRENCY "$(nproc)"; fill DEPLOY_CONFIRMED yes
fill ACME_EMAIL "$(get NEXT_PUBLIC_BRAND_SUPPORT_EMAIL)"

ask S3_ACCESS_KEY "R2, key for originals, archive and media: Access Key ID" open
ask S3_SECRET_KEY "R2, the same key: Secret Access Key"
if [ "$(get MEDIA_S3_ENDPOINT)" = "$(get S3_ENDPOINT)" ]; then put MEDIA_S3_ACCESS_KEY "$(get S3_ACCESS_KEY)"; put MEDIA_S3_SECRET_KEY "$(get S3_SECRET_KEY)"; fi
ask BACKUP_S3_ACCESS_KEY "R2, key for backups only: Access Key ID" open
ask BACKUP_S3_SECRET_KEY "R2, the same key: Secret Access Key"
ask CLOUDFLARE_API_TOKEN "Cloudflare token, Zone / Cache Purge"
ask TURNSTILE_SITE_KEY "Turnstile, site key" open
ask TURNSTILE_SECRET "Turnstile, secret key"
ask BREVO_API_KEY "Brevo, API key"
ask CREEM_API_KEY "Creem, test key (creem_test_...)"
ask CREEM_WEBHOOK_SECRET "Creem, webhook secret"

echo
for k in S3_ACCESS_KEY S3_SECRET_KEY BACKUP_S3_ACCESS_KEY BACKUP_S3_SECRET_KEY CLOUDFLARE_API_TOKEN TURNSTILE_SITE_KEY TURNSTILE_SECRET BREVO_API_KEY CREEM_API_KEY CREEM_WEBHOOK_SECRET CREEM_PRODUCTS; do [ -n "$(get $k)" ] || echo "still empty: $k"; done
echo "Keep a copy of $f in a password manager: without BACKUP_PASSPHRASE the backups cannot be read."
