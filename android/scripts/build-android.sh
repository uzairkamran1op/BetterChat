#!/usr/bin/env bash
set -euo pipefail

# Build BetterChat Android APKs independently from Windows Electron.
# Usage: ./android/scripts/build-android.sh [debug|release|both]

MODE="${1:-both}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$ANDROID_DIR/.." && pwd)"

echo "==> Building shared BetterChat React bundle into dist-android/ (Windows dist/ untouched)"
cd "$ROOT_DIR"
npx vite build --base=./ --outDir dist-android

echo "==> Installing isolated Capacitor dependencies & syncing Android project"
cd "$ANDROID_DIR"
npm install --no-audit --no-fund --legacy-peer-deps
npx cap copy android
npx cap sync android

if ! command -v gradle >/dev/null 2>&1; then
  echo "ERROR: Gradle not found. Install JDK 21 + Android SDK (API 35) + Gradle, or open android/ in Android Studio."
  exit 1
fi

case "$MODE" in
  debug)
    gradle assembleDebug --no-daemon
    ;;
  release)
    gradle assembleRelease -PrequireReleaseSigning=true --no-daemon
    ;;
  both)
    gradle assembleDebug assembleRelease -PrequireReleaseSigning=true --no-daemon
    ;;
  *)
    echo "Unknown mode: $MODE (expected debug|release|both)"
    exit 1
    ;;
esac

# Locate apksigner to verify cryptographic APK signatures
SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
APKSIGNER=""
if [ -n "$SDK_ROOT" ] && [ -x "$SDK_ROOT/build-tools/35.0.0/apksigner" ]; then
  APKSIGNER="$SDK_ROOT/build-tools/35.0.0/apksigner"
elif [ -n "$SDK_ROOT" ] && [ -d "$SDK_ROOT/build-tools" ]; then
  LATEST_BT="$(ls -1 "$SDK_ROOT/build-tools" | sort -V | tail -n1)"
  if [ -n "$LATEST_BT" ] && [ -x "$SDK_ROOT/build-tools/$LATEST_BT/apksigner" ]; then
    APKSIGNER="$SDK_ROOT/build-tools/$LATEST_BT/apksigner"
  fi
elif command -v apksigner >/dev/null 2>&1; then
  APKSIGNER="$(command -v apksigner)"
fi

if [ -z "$APKSIGNER" ]; then
  echo "ERROR: apksigner not found in Android SDK build-tools. Set ANDROID_HOME so APK signatures can be verified."
  exit 1
fi

VER="$(node -p "JSON.parse(require('fs').readFileSync('$ANDROID_DIR/version.json', 'utf8')).versionName")"

if [ "$MODE" = "release" ] || [ "$MODE" = "both" ]; then
  RELEASE_APK="$ANDROID_DIR/app/build/outputs/apk/release/BetterChat-Android-${VER}-release.apk"
  echo "==> Verifying Release APK signature with $APKSIGNER"
  "$APKSIGNER" verify --verbose --print-certs "$RELEASE_APK"
fi

if [ "$MODE" = "debug" ] || [ "$MODE" = "both" ]; then
  DEBUG_APK="$ANDROID_DIR/app/build/outputs/apk/debug/BetterChat-Android-${VER}-debug.apk"
  echo "==> Verifying Debug APK signature with $APKSIGNER"
  "$APKSIGNER" verify --verbose "$DEBUG_APK"
fi

echo "==> Android build & apksigner verification complete. Outputs:"
ls -lh "$ANDROID_DIR"/app/build/outputs/apk/*/*.apk 2>/dev/null || true
