# Novalbum

Album service for event photographers: one QR, guests open the album in the browser, add photos, find themselves by selfie. Working name; brand values live in `config/brand.ts` and env.

## Map

- `apps/api` NestJS + Prisma. `src/main.ts` is the API, `src/worker.ts` the job worker (same build).
- `apps/web` Next.js. Guest side `src/guest`, workspace `src/studio`, shared UI `src/ui`.
- `services/faces` Python, ONNX Runtime, YuNet + SFace. Stateless.
- `packages/shared` types, zod schemas, colour and layout maths. `config` brand and plans.
- `infra` compose, Docker, Caddy, backups. `scripts` data generator, demo, load tests, deploy. `e2e` browser paths.
- `docs/STATUS.md` what is live now and what is open (read first when picking up work), `docs/PLAN.md` decisions with reasons, `docs/QA.md` measurements, `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/ENV.md`, `docs/RUNBOOK.md` how it works and runs, `docs/FEATURES.md` ideas, `docs/help` user guides (their quotes must match dictionary.tsv), `design/system/DESIGN.md` the source of truth for UI, `legal` drafts.

## Rules

- Code, commits and comments in English; talk to the owner in Russian. A push to `main` runs the whole pipeline and rolls out; add `[skip ci]` only to changes that need neither.
- Texts only through `apps/web/messages/dictionary.tsv` (uk, pl, en), then `python3 apps/web/scripts/dict.py`. Never edit the generated JSON.
- UI: neutral palette and one accent, no gradients, glass, coloured shadows or emoji in the interface. Check 360, 768 and 1440.
- Quota is reserved with one conditional UPDATE. Subscription state changes only from a signed webhook or the daily reconcile.
- Face data belongs to one album. Every query on faces filters by `albumId`. No ANN index. Never use InsightFace weights.
- The Lightroom plug-in (`apps/api/lightroom/plugin`, Lua 5.1) keeps its texts in `Strings.lua`. Use only SDK calls found in the reference, see `docs/LIGHTROOM.md`.
- Test pictures derive from `design/synthetic-photos`. Never add photos of real people.
- Previews and videos are public by unguessable key; originals only by presigned URL.

## Commands

`pnpm infra`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`, `pnpm lint`, `pnpm typecheck`, `scripts/test.sh`, `scripts/e2e.sh [guest|photographer|…]`.

## Deploy

Live since 24.12.2026 at https://novalbum.com (netcup VPS `152.53.253.52`); repository variable `DEPLOY_ENABLED=yes`, so every push to `main` without `[skip ci]` rolls out. Current state, open owner decisions and branches in flight: `docs/STATUS.md`, keep it current. Accounts, keys, domain, DNS and paid plans are decisions of the owner. Publishing `legal/` and `FACES_EU_ENABLED=true` too. `scripts/deploy.sh` refuses to run until `DEPLOY_CONFIRMED=yes` is set.

One server, `infra/docker-compose.prod.yml`. Settings and keys live in the GitHub environment `production`; every rollout and rollback writes `infra/.env.prod` from it (`scripts/env-render.py`, `scripts/github-env.sh`).

1. `.github/workflows/ci.yml` checks, builds, rehearses (`scripts/rehearsal.sh`), publishes to ghcr.io and calls `scripts/release.sh`.
2. `scripts/deploy.sh` pulls (or builds, without `IMAGE_PREFIX`), copies the database, migrates, starts, runs `scripts/smoke.sh` and rolls back on failure.
3. `scripts/rollback.sh [tag]` starts an earlier version. The database is not rolled back, so a migration must keep the previous version working: add first, remove one release later.
4. `scripts/restore-check.sh` monthly.
- Articles and search pages live in `content/<slug>/{uk,pl,en}.md`, legal texts in `legal/`: both are exceptions from the dictionary rule. Only true facts, no invented numbers or reviews. `node e2e/seo.mjs` checks every address of the sitemap.
