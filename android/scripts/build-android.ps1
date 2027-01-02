param(
  [ValidateSet("debug", "release", "both")]
  [string]$Mode = "both"
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AndroidDir = Resolve-Path (Join-Path $ScriptDir "..")
$RootDir = Resolve-Path (Join-Path $AndroidDir "..")

Write-Host "==> Building shared BetterChat React bundle into dist-android/ (Windows dist/ untouched)"
Set-Location $RootDir
npx vite build --base=./ --outDir dist-android

Write-Host "==> Installing isolated Capacitor dependencies & syncing Android project"
Set-Location $AndroidDir
npm install --no-audit --no-fund --legacy-peer-deps
npx cap copy android
npx cap sync android

if (-not (Get-Command gradle -ErrorAction SilentlyContinue)) {
  throw "Gradle not found. Install JDK 21 + Android SDK (API 35) + Gradle, or open android/ in Android Studio."
}

if ($Mode -eq "debug") {
  gradle assembleDebug --no-daemon
} elseif ($Mode -eq "release") {
  gradle assembleRelease --no-daemon
} else {
  gradle assembleDebug assembleRelease --no-daemon
}

Write-Host "==> Android build complete. Check android/app/build/outputs/apk/"
