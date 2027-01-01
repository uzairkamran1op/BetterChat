@echo off
title BetterChat Windows EXE Builder — Made by Uzair
echo ============================================
echo   Building BetterChat Windows Installer EXE
echo   Made by Uzair
echo ============================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js is not installed. Download Node.js 22 LTS from https://nodejs.org/
  pause
  exit /b 1
)

echo [1/4] Installing project dependencies...
call npm ci --include=optional --legacy-peer-deps
if %errorlevel% neq 0 exit /b 1

echo [2/4] Installing Electron and electron-builder...
call npm install --no-save --legacy-peer-deps electron electron-builder
if %errorlevel% neq 0 exit /b 1

echo [3/4] Building BetterChat bundle...
call npm run build:electron
if %errorlevel% neq 0 exit /b 1

echo [4/4] Ensuring official icon and packaging BetterChat .exe into the "release" folder...
call node scripts\generate-windows-icon.cjs
if %errorlevel% neq 0 exit /b 1
call npx electron-builder --win --config electron-builder.json --publish never
if %errorlevel% neq 0 exit /b 1

echo.
echo Done! Your Windows installer and portable .exe are inside the "release" folder.
explorer release
pause
