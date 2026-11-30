#!/usr/bin/env bash
# Orders P4.3 browser suite (Mobile One-task Focus) on the shared Tables T1 / Kitchen K2 harness and the Orders P4.1 stub.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
export K2_SUITE_DIR="$here"
exec bash "$here/../kitchen-k2/run.sh" "$@"
