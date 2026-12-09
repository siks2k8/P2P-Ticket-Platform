#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
runtime_dir="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies"
node_major="$(node -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || true)"
if [[ -z "$node_major" || "$node_major" -lt 24 ]]; then
  if [[ -x "$runtime_dir/node/bin/node" ]]; then
    export PATH="$runtime_dir/node/bin:$PATH"
  else
    echo "Node.js 24 이상이 필요합니다. Node 24 LTS 설치 후 다시 실행하세요." >&2
    exit 1
  fi
fi
if command -v pnpm >/dev/null 2>&1; then
  exec pnpm "$@"
elif [[ -x "$runtime_dir/bin/fallback/pnpm" ]]; then
  export PATH="$runtime_dir/bin/fallback:$PATH"
  exec "$runtime_dir/bin/fallback/pnpm" "$@"
else
  echo "pnpm 11.25.0을 설치한 후 다시 실행하세요." >&2
  exit 1
fi
