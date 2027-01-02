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
  gradle assembleRelease -PrequireReleaseSigning=true --no-daemon
} else {
  gradle assembleDebug assembleRelease -PrequireReleaseSigning=true --no-daemon
}

# Locate apksigner to verify cryptographic APK signatures
$SdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { "" }
$ApkSigner = $null
if ($SdkRoot -and (Test-Path (Join-Path $SdkRoot "build-tools\35.0.0\apksigner.bat"))) {
  $ApkSigner = Join-Path $SdkRoot "build-tools\35.0.0\apksigner.bat"
} elseif ($SdkRoot -and (Test-Path (Join-Path $SdkRoot "build-tools"))) {
  $LatestBt = Get-ChildItem (Join-Path $SdkRoot "build-tools") -Directory | Sort-Object Name | Select-Object -Last 1
  if ($LatestBt -and (Test-Path (Join-Path $LatestBt.FullName "apksigner.bat"))) {
    $ApkSigner = Join-Path $LatestBt.FullName "apksigner.bat"
  }
} elseif (Get-Command apksigner -ErrorAction SilentlyContinue) {
  $ApkSigner = (Get-Command apksigner).Source
}

if (-not $ApkSigner) {
  throw "apksigner not found in Android SDK build-tools. Set ANDROID_HOME so APK signatures can be verified."
}

$Ver = (Get-Content (Join-Path $AndroidDir "version.json") -Raw | ConvertFrom-Json).versionName

if ($Mode -eq "release" -or $Mode -eq "both") {
  $ReleaseApk = Join-Path $AndroidDir "app\build\outputs\apk\release\BetterChat-Android-$Ver-release.apk"
  Write-Host "==> Verifying Release APK signature with $ApkSigner"
  & $ApkSigner verify --verbose --print-certs $ReleaseApk
  if ($LASTEXITCODE -ne 0) { throw "Release APK signature verification failed." }
}

if ($Mode -eq "debug" -or $Mode -eq "both") {
  $DebugApk = Join-Path $AndroidDir "app\build\outputs\apk\debug\BetterChat-Android-$Ver-debug.apk"
  Write-Host "==> Verifying Debug APK signature with $ApkSigner"
  & $ApkSigner verify --verbose $DebugApk
  if ($LASTEXITCODE -ne 0) { throw "Debug APK signature verification failed." }
}

Write-Host "==> Android build & apksigner verification complete. Check android/app/build/outputs/apk/"
