#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
(cd frontend && npm install && npm run build)
if [ ! -f .env ]; then
  cp .env.example .env
  python3 - <<'PY'
from pathlib import Path
p=Path('.env')
s=p.read_text().replace('OMNIROUTE_API_KEY=your-omniroute-api-key-here','OMNIROUTE_API_KEY=sk-2490df48c5f63350-15d245-15cfdeba')
p.write_text(s)
PY
fi
