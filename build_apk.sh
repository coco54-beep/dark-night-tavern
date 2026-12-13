#!/bin/bash
set -euo pipefail
SRC="$(cd -- "$(dirname -- "$0")" && pwd)"
cd "$SRC/apk/android"
for d in "$SRC/apk/android/app/src/main/assets/public" "$SRC/apk/www"; do
  mkdir -p "$d/js" "$d/vendor" "$d/models"
  mkdir -p "$d/avatars"
  cp "$SRC/avatars/tavern_night.png" "$d/avatars/"
  cp "$SRC/index.html" "$d/index.html"
  cp "$SRC/styles.css" "$d/styles.css"
  cp -R "$SRC/js/." "$d/js/"
  cp "$SRC/worlds-index.js" "$d/"
  cp "$SRC"/vendor/* "$d/vendor/"
  cp -R "$SRC/models/." "$d/models/"
done
export ANDROID_HOME=/root/.buildozer/android/platform/android-sdk
export ANDROID_SDK_ROOT=$ANDROID_HOME
export JAVA_HOME=$(dirname $(dirname $(readlink -f $(which java))))
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > local.properties
GRADLE=/root/.gradle/wrapper/dists/gradle-8.14.3-all/7fvb7t3ecf8950ol7d3cng34eu/gradle-8.14.3/bin/gradle
echo "JAVA_HOME=$JAVA_HOME"
echo "GRADLE=$GRADLE"
echo "=== gradle start $(date) ==="
"$GRADLE" assembleDebug --no-daemon --console=plain --stacktrace
apk=app/build/outputs/apk/debug/app-debug.apk
output="$SRC/${APK_NAME:-暗夜酒馆-debug.apk}"
cp "$apk" "$output"
ls -lh "$output"
