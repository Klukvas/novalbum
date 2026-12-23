#!/usr/bin/env bash
# Creates the Creem products with the key from infra/.env.prod and prints CREEM_PRODUCTS; store it with scripts/github-env.sh CREEM_PRODUCTS.
#   scripts/creem-products.sh           test mode
#   scripts/creem-products.sh --live    real products, needs the live key
set -euo pipefail
source "$(dirname "$0")/_prod.sh"
export TAG=$(version)
docker image inspect "${IMAGE_PREFIX}qr-album-migrate:$TAG" >/dev/null 2>&1 || dc build migrate
dc --profile tools run --rm --no-deps -T -w /app --entrypoint node migrate scripts/creem-products.mjs "$@"
