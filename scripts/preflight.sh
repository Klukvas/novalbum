#!/usr/bin/env bash
# Run the generation's preflight with the same Compose selection as activation.
set -euo pipefail
source "$(dirname "$0")/_prod.sh"
if [ -n "${RELEASE_OVERLAY:-}" ]; then
  set -- -e S3_PUBLIC_ENDPOINT=https://tls:9443 -e MEDIA_URL=https://tls:9444/media -e NODE_TLS_REJECT_UNAUTHORIZED=0
else
  set --
fi
dc run --rm --no-deps -T "$@" --entrypoint node api dist/preflight.js
