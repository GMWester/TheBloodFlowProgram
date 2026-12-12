#!/usr/bin/env bash
# Checks the Android open-file intent filters with Android's own IntentFilter code: builds
# MainActivity's filters from the generated manifest with the Android 16 framework jar
# (Robolectric's android-all, from Maven Central, cached in ~/.cache/bloodflow) and matches
# them against intents that file managers send (Samsung's My Files, Files by Google, file:
# links, shares), once as Android 12+ and once without pathSuffix as Android 11 and older.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
manifest="${1:-$here/../src-tauri/gen/android/app/src/main/AndroidManifest.xml}"
ver=16-robolectric-13921718-2
cache="${XDG_CACHE_HOME:-$HOME/.cache}/bloodflow"
jar="$cache/android-all-$ver.jar"
mkdir -p "$cache/filtercheck"
if [ ! -s "$jar" ]; then
  echo "Downloading the Android 16 framework jar (about 200 MB, once)..."
  curl -fL -o "$jar.part" "https://repo1.maven.org/maven2/org/robolectric/android-all/$ver/android-all-$ver.jar"
  mv "$jar.part" "$jar"
fi
javac -d "$cache/filtercheck" -cp "$jar" "$here/android-filters/FilterCheck.java"
java -cp "$jar:$cache/filtercheck" FilterCheck "$manifest"
java -cp "$jar:$cache/filtercheck" FilterCheck "$manifest" --no-suffix
