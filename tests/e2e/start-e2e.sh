#!/bin/bash
# Starting BloodFlow with files (Linux): one window, every file once, nothing lost while it is still starting.
# Each start has a home folder, a display and a D-Bus of its own (nothing of the user's is touched; the folders
# stay in $TMPDIR). BLOODFLOW_APP: the app to test (default: the debug build).
HERE="$(cd "$(dirname "$0")" && pwd)"
export APP="${BLOODFLOW_APP:-$HERE/../../src-tauri/target/debug/bloodflow}"

one() { # <display> <seconds until the second start, or -> <windows expected> <files expected>
  local run; run=$(mktemp -d "${TMPDIR:-/tmp}/bloodflow-start.XXXXXX")
  export RUN=$run GAP=$2 HOME=$run/home XDG_DATA_HOME=$run/home/.local/share XDG_CONFIG_HOME=$run/home/.config DISPLAY=:$1
  export DATA=$XDG_DATA_HOME/com.gmwester.bloodflow
  mkdir -p "$DATA/modules" "$run/work" "$XDG_CONFIG_HOME"
  cp -r "$HERE/fixtures/bloodtestfiles" "$DATA/modules/"
  echo a > "$run/work/a.bftest"; echo b > "$run/work/b.bftest"
  Xvfb ":$1" -screen 0 1200x800x24 > /dev/null 2>&1 & local x=$!
  local got
  got=$(timeout 25 dbus-run-session -- bash -c '
    "$APP" "$RUN/work/a.bftest" > "$RUN/1.log" 2>&1 & A=$!
    if [ "$GAP" != "-" ]; then sleep "$GAP"; "$APP" "$RUN/work/b.bftest" > "$RUN/2.log" 2>&1 & B=$!; fi
    sleep 7
    windows=$(xwininfo -root -tree | grep -c "\"The BloodFlow Program\"\|— The BloodFlow Program\"")
    echo "$windows $(python3 -c "import json,sys; print(\",\".join(sorted(json.load(open(sys.argv[1]))[\"got\"])))" "$DATA/module-data/bloodtestfiles.json" 2>/dev/null)"
    kill $A $B' 2>/dev/null | tail -1)
  kill $x
  if [ "$got" = "$3 $4" ]; then echo "PASS files at the start, second one after $2 s: $got"; else echo "FAIL files at the start, second one after $2 s: got \"$got\", expected \"$3 $4\" ($run)"; return 1; fi
}

pids=(); bad=0; n=150
for gap in - - 0.05 0.2 0.3 0.4 0.5; do
  want=a.bftest,b.bftest; [ "$gap" = "-" ] && want=a.bftest
  one $n "$gap" 1 "$want" & pids+=($!); n=$((n + 1))
done
for p in "${pids[@]}"; do wait "$p" || bad=1; done
exit $bad
