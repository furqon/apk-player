#!/usr/bin/env bash
# Installs a repo-local Android SDK (command-line tools, emulator, arm64 image)
# and creates the apkplayer_api34 AVD. Safe to re-run.
set -euo pipefail
. "$(dirname "$0")/env.sh"

SDK="$ANDROID_HOME"
AVD_NAME="apkplayer_api34"
IMAGE="system-images;android-34;google_apis;arm64-v8a"
TOOLS_URL="https://dl.google.com/android/repository/commandlinetools-mac-11076708_latest.zip"

if [ -z "${JAVA_HOME:-}" ] || ! "$JAVA_HOME/bin/java" -version >/dev/null 2>&1; then
  echo "A JDK 17+ is required. Install one (e.g. Temurin 17) and re-run." >&2
  exit 1
fi

if [ -x "$SDK/platform-tools/adb" ] && [ -x "$SDK/emulator/emulator" ]; then
  echo "Android SDK already present at $SDK"
else
  echo "Installing Android SDK into $SDK"
  mkdir -p "$SDK/tmp" "$SDK/cmdline-tools"
  ZIP="$SDK/tmp/cmdline-tools.zip"
  if [ ! -f "$ZIP" ]; then
    curl -fL --retry 3 -o "$ZIP" "$TOOLS_URL"
  fi
  rm -rf "$SDK/tmp/unpack"
  unzip -q "$ZIP" -d "$SDK/tmp/unpack"
  rm -rf "$SDK/cmdline-tools/latest"
  mv "$SDK/tmp/unpack/cmdline-tools" "$SDK/cmdline-tools/latest"
  echo "Accepting SDK licences"
  yes | "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" --licenses >/dev/null || true
  "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" \
    "platform-tools" "emulator" "platforms;android-34" "build-tools;34.0.0" "$IMAGE"
fi

if ! "$SDK/cmdline-tools/latest/bin/avdmanager" list avd 2>/dev/null | grep -q "$AVD_NAME"; then
  echo "Creating AVD $AVD_NAME"
  echo no | "$SDK/cmdline-tools/latest/bin/avdmanager" create avd \
    -n "$AVD_NAME" -k "$IMAGE" -d pixel_6 --force
fi

echo
echo "SDK ready."
echo "  ANDROID_HOME=$SDK"
echo "  AVD=$AVD_NAME (ANDROID_AVD_HOME=$ANDROID_AVD_HOME)"
echo "Start it with: ./scripts/emulator-start.sh"
