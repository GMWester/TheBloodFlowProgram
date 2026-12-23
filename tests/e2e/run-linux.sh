#!/bin/bash
# Runs the end-to-end tests against a debug build, all at the same time: each has a home folder, a display,
# a D-Bus and a driver of its own, so nothing of the user's is touched (the folders stay in $TMPDIR).
#   bash tests/e2e/run-linux.sh [--no-build] [main] [windows] [start] [java]
#   (default: build, then all of them; java downloads Mojang's Java 21, about 110 MB)
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
E2E="$ROOT/tests/e2e"
BUILD=1
[ "$1" = "--no-build" ] && { BUILD=0; shift; }
TESTS=("$@"); [ ${#TESTS[@]} -eq 0 ] && TESTS=(main windows start java)
if [ $BUILD = 1 ]; then (cd "$ROOT" && npx tauri build --debug --no-bundle --ci > /dev/null) || exit 1; fi
export DRIVER_BIN="$(command -v tauri-driver || echo "${CARGO_HOME:-$HOME/.cargo}/bin/tauri-driver")"
export WEBDRIVER_BIN="$(command -v WebKitWebDriver)"

with_driver() { # <test file> <number>
  export RUN; RUN=$(mktemp -d "${TMPDIR:-/tmp}/bloodflow-e2e.XXXXXX")
  export TEST="$E2E/$1" WD_PORT=$((4500 + 2 * $2)) HOME=$RUN/home DISPLAY=:$((170 + $2)) BLOODFLOW_SHOTS="$RUN/shots"
  export XDG_DATA_HOME=$HOME/.local/share XDG_CONFIG_HOME=$HOME/.config
  mkdir -p "$XDG_DATA_HOME/applications" "$XDG_CONFIG_HOME" "$BLOODFLOW_SHOTS"
  Xvfb "$DISPLAY" -screen 0 1400x900x24 > /dev/null 2>&1 & local x=$!
  timeout "${E2E_TIMEOUT:-170}" dbus-run-session -- bash -c '
    "$DRIVER_BIN" --port $WD_PORT --native-port $((WD_PORT + 1)) --native-driver "$WEBDRIVER_BIN" > "$RUN/driver.log" 2>&1 & D=$!
    sleep 1.5; cd "$(dirname "$TEST")"; node "$TEST"; S=$?; kill $D; exit $S' > "$RUN/out.log" 2> "$RUN/err.log"
  local status=$?
  kill $x
  grep -E "^(PASS|FAIL|ERROR|INFO)" "$RUN/out.log"
  [ $status = 0 ] || { echo "$1 ended with $status ($RUN)"; tail -5 "$RUN/err.log"; }
  return $status
}

pids=(); i=0
for t in "${TESTS[@]}"; do
  i=$((i + 1))
  case $t in
    main) with_driver linux-e2e.mjs $i & ;;
    windows) with_driver windows-e2e.mjs $i & ;;
    java) with_driver java-e2e.mjs $i & ;;
    start) bash "$E2E/start-e2e.sh" 2> /dev/null & ;;
    *) echo "unknown test: $t"; exit 2 ;;
  esac
  pids+=($!)
done
bad=0
for p in "${pids[@]}"; do wait "$p" || bad=1; done
exit $bad
