#!/bin/bash
# Runs tests/e2e/linux-e2e.mjs against a debug build under a virtual display.
# WARNING: uses (and fills) the real data folder ~/.local/share/com.gmwester.bloodflow
# and creates shortcuts in ~/.local/share/applications. Run it in a throwaway VM/container.
set -e
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" && npx tauri build --debug --no-bundle --ci >/dev/null
cd "$ROOT/tests/e2e"
Xvfb :99 -screen 0 1400x900x24 >/dev/null 2>&1 &
XVFB=$!
export DISPLAY=:99
eval "$(dbus-launch --sh-syntax)"
tauri-driver --native-driver "$(command -v WebKitWebDriver)" >/dev/null 2>&1 &
DRIVER=$!
sleep 2
node linux-e2e.mjs || STATUS=$?
kill $DRIVER $XVFB 2>/dev/null || true
exit ${STATUS:-0}
