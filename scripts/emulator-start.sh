#!/usr/bin/env bash
# Boots the local emulator headless with gRPC enabled, then waits for boot.
set -euo pipefail
. "$(dirname "$0")/env.sh"

AVD_NAME="apkplayer_api34"
GRPC_PORT="${GRPC_PORT:-8554}"
ADB_PORT="${ADB_PORT:-5555}"
LOG="$ANDROID_USER_HOME/emulator.log"
PID_FILE="$ANDROID_USER_HOME/emulator.pid"

mkdir -p "$ANDROID_USER_HOME" "$ANDROID_AVD_HOME"

if ! command -v adb >/dev/null 2>&1 || ! command -v emulator >/dev/null 2>&1; then
  echo "Android SDK not found. Run ./scripts/sdk-setup.sh first." >&2
  exit 1
fi

if adb devices | grep -q "emulator-$ADB_PORT"; then
  echo "Emulator already running on port $ADB_PORT"
  exit 0
fi

if ! adb devices | grep -q "emulator-$ADB_PORT"; then
  if ! avdmanager list avd 2>/dev/null | grep -q "$AVD_NAME"; then
    echo "AVD $AVD_NAME is missing. Run ./scripts/sdk-setup.sh first." >&2
    exit 1
  fi

  echo "Booting $AVD_NAME (gRPC $GRPC_PORT, adb $ADB_PORT, log $LOG)"
  nohup emulator -avd "$AVD_NAME" \
    -port "$ADB_PORT" -grpc "$GRPC_PORT" \
    -no-window -no-audio -no-boot-anim -no-snapshot \
    -gpu swiftshader_indirect -no-metrics \
    >"$LOG" 2>&1 &
  echo $! >"$PID_FILE"
fi

echo "Waiting for the device to appear..."
for _ in $(seq 1 90); do
  if adb -s "emulator-$ADB_PORT" get-state 2>/dev/null | grep -q device; then break; fi
  sleep 2
done

echo "Waiting for Android to finish booting..."
for _ in $(seq 1 150); do
  BOOTED="$(adb -s "emulator-$ADB_PORT" shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")"
  if [ "$BOOTED" = "1" ]; then
    echo "Boot complete: emulator-$ADB_PORT"
    adb -s "emulator-$ADB_PORT" shell wm size
    exit 0
  fi
  sleep 2
done

echo "Emulator did not finish booting. Check $LOG" >&2
exit 1
