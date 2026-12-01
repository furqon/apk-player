#!/usr/bin/env bash
# Source this file to use a repo-local Android SDK.
#   . ./scripts/env.sh

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export ANDROID_HOME="${ANDROID_HOME:-$REPO_ROOT/.android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_USER_HOME="${ANDROID_USER_HOME:-$REPO_ROOT/.android}"
export ANDROID_AVD_HOME="${ANDROID_AVD_HOME:-$REPO_ROOT/.android/avd}"
export ANDROID_EMULATOR_HOME="${ANDROID_EMULATOR_HOME:-$REPO_ROOT/.android}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"

if [ -z "${JAVA_HOME:-}" ]; then
  JAVA_HOME="$(/usr/libexec/java_home -v 17 2>/dev/null || true)"
  export JAVA_HOME
fi
