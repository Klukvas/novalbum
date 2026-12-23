#!/usr/bin/env bash
# Tells Bing and the other IndexNow engines about every page of the sitemap. Google does not take part: it reads the sitemap itself.
#   scripts/indexnow.sh https://example.com KEY
set -euo pipefail
url=${1:?address}; key=${2:?key}; host=${url#https://}
[ "$(curl -fsS -m 15 "$url/indexnow.txt")" = "$key" ] || { echo "indexnow: $url/indexnow.txt does not answer with the key"; exit 1; }
list=$(curl -fsS -m 15 "$url/sitemap.xml" | grep -o '<loc>[^<]*' | sed 's/<loc>\(.*\)/"\1"/' | paste -sd, -)
code=$(curl -sS -m 20 -o /dev/null -w '%{http_code}' -H 'content-type: application/json' "${INDEXNOW_API:-https://api.indexnow.org}/indexnow" -d "{\"host\":\"$host\",\"key\":\"$key\",\"keyLocation\":\"$url/indexnow.txt\",\"urlList\":[$list]}")
echo "indexnow: $code"; [ "$code" = 200 ] || [ "$code" = 202 ]
