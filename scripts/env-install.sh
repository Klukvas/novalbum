#!/usr/bin/env bash
# Private transfer only. The driver also checks saved generations before activation.
set -euo pipefail
umask 077
exec python3 -I "${0%/*}/release-driver.py" --install "$@"
