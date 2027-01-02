#!/usr/bin/env bash
set -euo pipefail

# Securely generate a BetterChat Android release signing keystore OUTSIDE the Git repository.
# NEVER commit the generated keystore file, base64 output, or passwords to GitHub.
#
# Usage:
#   ./android/scripts/generate-release-keystore.sh [output-path] [key-alias]
# Example:
#   ./android/scripts/generate-release-keystore.sh "$HOME/.android/betterchat-release.jks" betterchat-release

OUTPUT_PATH="${1:-$HOME/.android/betterchat-release.jks}"
KEY_ALIAS="${2:-betterchat-release}"

if ! command -v keytool >/dev/null 2>&1; then
  echo "ERROR: keytool not found. Install JDK 21 (Temurin) first."
  exit 1
fi

if [ -e "$OUTPUT_PATH" ]; then
  echo "ERROR: File already exists at '$OUTPUT_PATH'. Refusing to overwrite an existing signing key."
  echo "Back up your existing key or pass a different output path."
  exit 1
fi

# Prevent accidentally generating inside the repository working tree
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
mkdir -p "$(dirname "$OUTPUT_PATH")"
OUTPUT_DIR="$(cd "$(dirname "$OUTPUT_PATH")" && pwd)"
ABS_OUTPUT="$OUTPUT_DIR/$(basename "$OUTPUT_PATH")"

case "$ABS_OUTPUT" in
  "$ROOT_DIR"/*)
    echo "WARNING: '$ABS_OUTPUT' is inside the BetterChat repository folder."
    echo "It is gitignored, but storing your release keystore outside the repo (e.g. ~/.android/) is strongly recommended."
    ;;
esac

echo "==> Generating 4096-bit RSA PKCS12 release keystore"
echo "    Path : $ABS_OUTPUT"
echo "    Alias: $KEY_ALIAS"
echo ""
echo "You will be prompted to create a strong keystore password (remember it — PKCS12 uses the same password for key & keystore)."
echo ""

keytool -genkeypair -v \
  -keystore "$ABS_OUTPUT" \
  -storetype PKCS12 \
  -keyalg RSA \
  -keysize 4096 \
  -validity 10000 \
  -alias "$KEY_ALIAS"

chmod 600 "$ABS_OUTPUT"

echo ""
echo "==> Keystore generated successfully at: $ABS_OUTPUT"
echo "==> Certificate fingerprints (for Firebase Android registration if needed):"
keytool -list -v -keystore "$ABS_OUTPUT" -alias "$KEY_ALIAS" | grep -E "SHA1:|SHA256:" || true

echo ""
echo "==> Next steps — add these 4 EXACT GitHub Actions Secrets:"
echo "    (GitHub Repository -> Settings -> Secrets and variables -> Actions -> New repository secret)"
echo "    1. ANDROID_KEYSTORE_BASE64   : output of: base64 -w0 \"$ABS_OUTPUT\"   (macOS: base64 -i \"$ABS_OUTPUT\" | tr -d '\\n')"
echo "    2. ANDROID_KEYSTORE_PASSWORD : the keystore password you just chose"
echo "    3. ANDROID_KEY_ALIAS         : $KEY_ALIAS"
echo "    4. ANDROID_KEY_PASSWORD      : same password (for PKCS12 keystores)"
echo ""
echo "IMPORTANT: Store a secure offline backup of '$ABS_OUTPUT' and your password."
echo "If you lose this keystore, Android will NOT allow in-place updates for existing installs."
