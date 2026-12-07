#!/bin/bash
set -euo pipefail
# Test the actual routing decisions for each destination through the mixed port.
# GLOBAL.now can be unrelated to rule-mode traffic and must not select the probe node.
export CONNECTIVITY_PROXY="http://127.0.0.1:${CLASH_MIXED_PORT:-7893}"
export CONNECTIVITY_PROXY_USER
CONNECTIVITY_PROXY_USER=$(python3 - "${PROBE_CONFIG_FILE:-/root/.config/clash/config.yaml}" 2>/dev/null <<'PY'
from pathlib import Path
import sys
import yaml
config = yaml.safe_load(Path(sys.argv[1]).read_text()) or {}
credentials = config.get('authentication') or []
print(credentials[0] if credentials else '', end='')
PY
)
exec "$(dirname "$0")/connectivity_probe.sh" "$@"
