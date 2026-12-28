#!/usr/bin/env bash
# Deployment requires a staged release from scripts/release.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
exec ./release activate "$@"
