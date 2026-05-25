#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || ./install.sh
. .venv/bin/activate
python server.py --host 127.0.0.1 --port 8340
