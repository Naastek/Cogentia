#!/usr/bin/env bash
set -euo pipefail
# Linux / GNU tools. The Python suite extracts only production planners and
# replaces every operational root with a disposable synthetic fixture.
python3 -B "$(dirname "$0")/test_daily_retention.py"
