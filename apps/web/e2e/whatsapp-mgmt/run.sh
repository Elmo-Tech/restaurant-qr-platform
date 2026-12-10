#!/usr/bin/env bash
# Unified WhatsApp management browser suite on the shared Kitchen K2 harness and its isolated Next server.
# Real Next.js Staff UI; the page's own API calls (branches, WhatsApp connection) are answered by an in-spec fake
# (helpers.cjs), everything else by the stub API of the Menu suite. No database, no real Backend, no provider.
#   K2_SKIP_BROWSER_INSTALL=1   skip the Playwright browser download (use an already cached Chromium)
# Extra args go to Playwright, e.g. `bash run.sh overview.spec.cjs`.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
export K2_SUITE_DIR="$here"
exec bash "$here/../kitchen-k2/run.sh" "$@"
