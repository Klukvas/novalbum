#!/usr/bin/env bash
# Starts the built apps and walks the main paths in a browser. Needs `pnpm infra`, the face service on 8100 and `pnpm build`.
#   scripts/e2e.sh [path...]     default: all of the list below
set -euo pipefail
cd "$(dirname "$0")/.."
# The path that moves a shoot in serves its own archive from this machine.
export IMPORT_ALLOW_LOCAL=true FACES_ENABLED=true
logs=${E2E_LOGS:-/tmp/qr-album-e2e}; mkdir -p "$logs"; pids=()
trap 'for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; wait 2>/dev/null || true' EXIT
pnpm db:migrate > "$logs/migrate.log"; node apps/api/dist/seed.js
(cd apps/api && exec node dist/main.js) > "$logs/api.log" 2>&1 & pids+=($!)
(cd apps/api && exec node dist/worker.js) > "$logs/worker.log" 2>&1 & pids+=($!)
site=apps/web/.next/standalone; rm -rf "$site/legal" "$site/content" "$site/apps/web/public" "$site/apps/web/.next/static"
cp -r legal content "$site/"; cp -r apps/web/public "$site/apps/web/"; cp -r apps/web/.next/static "$site/apps/web/.next/"
PORT=3000 HOSTNAME=0.0.0.0 node "$site/apps/web/server.js" > "$logs/web.log" 2>&1 & pids+=($!)
for u in http://127.0.0.1:4000/api/health http://127.0.0.1:4001/health http://127.0.0.1:3000/en/login; do curl -fsS --retry 40 --retry-delay 1 --retry-all-errors -o /dev/null "$u" 2>/dev/null || { echo "$u does not answer"; tail -30 "$logs"/*.log; exit 1; }; done
# A finished album for the paths that only look around.
[ -f /tmp/qr-album-demo.json ] || node scripts/demo.mjs --count 40 --guests 12 --faces > "$logs/demo.txt" 2>&1 || { echo "FAIL demo"; tail -20 "$logs/demo.txt"; exit 1; }
bad=0
for t in ${*:-guest guest-refresh photographer care comfort event profile auth-window qr-look seo}; do
  # The paths sign up many times from one address, which is what the limits are there to stop.
  docker compose -f infra/docker-compose.dev.yml exec -T redis sh -c 'redis-cli --scan --pattern "rl:*" | xargs -r redis-cli del' > /dev/null
  s=$SECONDS; if node "e2e/$t.mjs" > "$logs/$t.txt" 2>&1; then echo "pass $t, $((SECONDS - s)) s"; else bad=1; echo "FAIL $t"; tail -40 "$logs/$t.txt"; fi
done
exit $bad
