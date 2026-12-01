#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/env.sh"

AVD_NAME="apkplayer_api34"
PID_FILE="$ANDROID_USER_HOME/emulator.pid"

if adb devices | grep -q "emulator-5555"; then
  adb -s emulator-5555 emu kill || true
fi
if [ -f "$PID_FILE" ]; then
  kill "$(cat "$PID_FILE")" 2>/dev/null || true
  rm -f "$PID_FILE"
fi
echo "Emulator stopped"
