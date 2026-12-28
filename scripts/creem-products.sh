#!/usr/bin/env bash
# Creates the Creem products with the key from the selected generation and prints CREEM_PRODUCTS; store it with scripts/github-env.sh CREEM_PRODUCTS.
#   scripts/creem-products.sh           test mode
#   scripts/creem-products.sh --live    real products, needs the live key
set -euo pipefail
source "$(dirname "$0")/_prod.sh"
dc --profile tools run --rm --no-deps -T -w /app --entrypoint node migrate scripts/creem-products.mjs "$@"
