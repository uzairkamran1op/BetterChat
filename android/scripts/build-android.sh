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
    gradle assembleRelease --no-daemon
    ;;
  both)
    gradle assembleDebug assembleRelease --no-daemon
    ;;
  *)
    echo "Unknown mode: $MODE (expected debug|release|both)"
    exit 1
    ;;
esac

echo "==> Android build complete. Outputs:"
ls -lh "$ANDROID_DIR"/app/build/outputs/apk/*/*.apk 2>/dev/null || true
