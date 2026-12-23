#!/usr/bin/env bash
# Read-only check of a running installation: scripts/smoke.sh https://album.example.com [album-token]
set -u
url=${1:?address}; bad=0
want() { local got; got=$(curl -ks -o /tmp/smoke.$$ -w '%{http_code}' -m 15 "$2"); if [ "$got" = "$1" ] && { [ -z "${3:-}" ] || grep -q "$3" /tmp/smoke.$$; }; then echo "ok   $2"; else echo "FAIL $2: $got, expected $1 ${3:-}"; bad=1; fi; rm -f /tmp/smoke.$$; }
want 200 "$url/api/health" '"ok":true'
want 200 "$url/api/plans" priceMonth
for l in uk pl en; do want 200 "$url/$l" '<html'; done
want 200 "$url/en/login" password
want 200 "$url/robots.txt" "Sitemap: "
want 200 "$url/sitemap.xml" "<loc>"
for l in uk pl en; do want 200 "$url/$l/blog" "<h1"; want 200 "$url/$l/for/weddings" "<h1"; done
want 200 "$url/en/notice" '<form'
[ -n "${LEGAL:-}" ] && for l in uk pl en; do for d in terms privacy dpa; do want 200 "$url/$l/$d" '<article'; done; done
want 401 "$url/api/auth/me"
want 404 "$url/a/unknown-album-00"
want 404 "$url/api/internal/domain?domain=example.com"
[ -n "${2:-}" ] && want 200 "$url/a/$2" 'role="tablist"'
curl -ksI -m 15 "$url/en" | grep -qi '^content-security-policy:' && echo "ok   content security policy" || { echo "FAIL no content security policy"; bad=1; }
exit $bad
