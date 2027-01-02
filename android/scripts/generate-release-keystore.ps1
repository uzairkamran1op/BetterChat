param(
  [string]$OutputPath = (Join-Path $HOME ".android\betterchat-release.jks"),
  [string]$KeyAlias = "betterchat-release"
)

$ErrorActionPreference = "Stop"

# Securely generate a BetterChat Android release signing keystore OUTSIDE the Git repository.
# NEVER commit the generated keystore file, base64 output, or passwords to GitHub.

if (-not (Get-Command keytool -ErrorAction SilentlyContinue)) {
  throw "keytool not found. Install JDK 21 (Temurin) and ensure its bin folder is on PATH."
}

if (Test-Path $OutputPath) {
  throw "File already exists at '$OutputPath'. Refusing to overwrite an existing signing key."
}

$OutputDir = Split-Path -Parent $OutputPath
if (-not (Test-Path $OutputDir)) {
  New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}

$RootDir = Resolve-Path (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "..\..")
$AbsOutput = [System.IO.Path]::GetFullPath($OutputPath)
if ($AbsOutput.StartsWith($RootDir.Path, [System.StringComparison]::OrdinalIgnoreCase)) {
  Write-Warning "'$AbsOutput' is inside the BetterChat repository folder. Storing it outside the repo (e.g. $HOME\.android\) is strongly recommended."
}

Write-Host "==> Generating 4096-bit RSA PKCS12 release keystore"
Write-Host "    Path : $AbsOutput"
Write-Host "    Alias: $KeyAlias"
Write-Host ""
Write-Host "You will be prompted to create a strong keystore password (PKCS12 uses the same password for key & keystore)."
Write-Host ""

keytool -genkeypair -v `
  -keystore $AbsOutput `
  -storetype PKCS12 `
  -keyalg RSA `
  -keysize 4096 `
  -validity 10000 `
  -alias $KeyAlias

Write-Host ""
Write-Host "==> Keystore generated successfully at: $AbsOutput"
Write-Host "==> Certificate fingerprints (for Firebase Android registration if needed):"
keytool -list -v -keystore $AbsOutput -alias $KeyAlias | Select-String -Pattern "SHA1:|SHA256:"

Write-Host ""
Write-Host "==> To copy ANDROID_KEYSTORE_BASE64 to your clipboard without printing it:"
Write-Host "    [Convert]::ToBase64String([IO.File]::ReadAllBytes('$AbsOutput')) | Set-Clipboard"
Write-Host ""
Write-Host "==> Add these 4 EXACT GitHub Actions Secrets:"
Write-Host "    (GitHub Repository -> Settings -> Secrets and variables -> Actions -> New repository secret)"
Write-Host "    1. ANDROID_KEYSTORE_BASE64   : clipboard output from command above"
Write-Host "    2. ANDROID_KEYSTORE_PASSWORD : the keystore password you just chose"
Write-Host "    3. ANDROID_KEY_ALIAS         : $KeyAlias"
Write-Host "    4. ANDROID_KEY_PASSWORD      : same password (for PKCS12 keystores)"
Write-Host ""
Write-Host "IMPORTANT: Store a secure offline backup of '$AbsOutput' and your password."
Write-Host "If you lose this keystore, Android will NOT allow in-place updates for existing installs."
