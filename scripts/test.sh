#!/usr/bin/env bash
# All unit and integration tests, parts side by side. TEST_JOBS limits how many at once. Needs `pnpm infra` and the face service.
cd "$(dirname "$0")/.." || exit 1
out=$(mktemp -d); pids=(); names=()
part() { local n=$1; shift; while [ "$(jobs -rp | wc -l)" -ge "${TEST_JOBS:-99}" ]; do sleep 0.3; done; ("$@") > "$out/$n" 2>&1 & pids+=($!); names+=("$n"); }
part shared pnpm --filter @app/shared test
part api-unit env TEST_SLOT=1 pnpm --filter @app/api exec vitest run src
part api-billing env TEST_SLOT=2 pnpm --filter @app/api exec vitest run test/billing
part api-uploads env TEST_SLOT=3 pnpm --filter @app/api exec vitest run test/uploads
part api-pipeline env TEST_SLOT=4 pnpm --filter @app/api exec vitest run test/pipeline
part api-events env TEST_SLOT=5 pnpm --filter @app/api exec vitest run test/events test/outbound
part api-studio env TEST_SLOT=6 pnpm --filter @app/api exec vitest run test/studio test/qr-style
part api-lightroom env TEST_SLOT=7 pnpm --filter @app/api exec vitest run test/lightroom
part api-launch env TEST_SLOT=8 pnpm --filter @app/api exec vitest run test/launch
part api-profile env TEST_SLOT=9 pnpm --filter @app/api exec vitest run test/profile test/account-kind
part api-guests env TEST_SLOT=10 pnpm --filter @app/api exec vitest run test/guests
part api-records env TEST_SLOT=11 pnpm --filter @app/api exec vitest run test/records.test.ts test/clean-records.test.ts
part env python3 scripts/test_env_render.py
part release python3 scripts/test_release.py
part status python3 scripts/test_server_status.py
part sourcemaps python3 scripts/test_upload_sourcemaps.py
part faces bash -c 'cd services/faces && .venv/bin/python -m pytest -q'
bad=0
for i in "${!pids[@]}"; do if wait "${pids[$i]}"; then echo "pass ${names[$i]}: $(grep -E 'Tests |passed' "$out/${names[$i]}" | tail -1)"; else bad=1; echo "FAIL ${names[$i]}"; tail -60 "$out/${names[$i]}"; fi; done
exit $bad
