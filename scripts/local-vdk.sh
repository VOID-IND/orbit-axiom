#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest="$PWD/.void/local-sdk"
mkdir -p "$dest"
sdk="${VOID_SDK_DIR:-$PWD/../../void-sdk}"
(cd "$sdk" && pnpm build)
for pkg in manifest sdk testing create-void-app cli; do
  (cd "$sdk/packages/$pkg" && pnpm pack --pack-destination "$dest")
done
npm install --no-save --package-lock=false --no-audit --no-fund --ignore-scripts .void/local-sdk/void-platform-{manifest,sdk,testing,cli}-0.3.0.tgz .void/local-sdk/create-void-app-0.3.0.tgz
