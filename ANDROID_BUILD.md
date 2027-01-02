# BetterChat Android Build & Release Guide

BetterChat ships **two completely independent applications** from one shared repository:

| Platform | Tech | Package / App ID | Version Source | Release Tag | Updater |
| --- | --- | --- | --- | --- | --- |
| **Windows Desktop** | Electron | `com.uzair.betterchat` | `package.json` (`2.0.0`) | `v2.0.0` (GitHub `latest`) | `electron-updater` (`latest.yml`) |
| **Android Mobile** | Capacitor 7 (WebView + Native) | `com.betterchat.app` | `android/version.json` (`1.0.0`, code `1`) | `android-v1.0.0` (`--latest=false`) | Manual APK / future separate Android channel |

Both apps share the **exact same Firebase project** (`ai-studio-applet-webapp-4cb88`), Firestore database (`ai-studio-ab1a8f64-d4fd-4173-a47b-72ac7c0309b8`), user accounts, E2EE direct messages, friends, groups, servers, voice messages, and WebRTC STUN calling.

---

## Windows Safety Guarantees

- Root `package.json` (`dependencies: ["electron-updater"]`) and `package-lock.json` are **unchanged**.
- `electron/`, `electron-builder.json`, `build/`, `scripts/`, and `.github/workflows/build-windows-exe.yml` are **unchanged**.
- All Capacitor tooling lives inside the isolated `android/package.json` and builds into `dist-android/` (never touching Windows `dist/` or `release/`).
- Android GitHub Releases use tag prefix `android-v*` with `--latest=false` so the Windows `/releases/latest` download URL and `latest.yml` auto-updater feed are never affected.

---

## Building APKs via GitHub Actions (Recommended)

1. Push the repository to GitHub.
2. Open **Actions → Build BetterChat Android APK → Run workflow**.
3. Optionally check **Publish Android APK** to create an independent `android-v<versionName>` release (with `--latest=false`).
4. Download the generated artifacts:
   - `BetterChat-Android-1.0.0-debug.apk`
   - `BetterChat-Android-1.0.0-release.apk`

### Optional GitHub Secrets for Android

| Secret | Purpose |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64-encoded `.jks` release keystore for signing the Release APK |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias inside keystore |
| `ANDROID_KEY_PASSWORD` | Key password |
| `GOOGLE_SERVICES_JSON` | Optional Firebase Android config for native FCM push notifications |
| `ANDROID_API_BASE_URL` (Variable) | Optional override for BetterChat Express API URL (uploads / ICE servers) |

> Without keystore secrets, the Release APK builds cleanly as unsigned (use the Debug APK for direct phone testing).

---

## Building APKs Locally

### Prerequisites
- Node.js 22+ (24 LTS recommended)
- JDK 21 (Temurin)
- Android Studio / Android SDK API 35 (`build-tools;35.0.0`)
- Gradle 8.11.1+

### Commands

**Linux / macOS:**
```bash
chmod +x android/scripts/build-android.sh
./android/scripts/build-android.sh both
```

**Windows (PowerShell):**
```powershell
./android/scripts/build-android.ps1 -Mode both
```

### APK Output Paths
- Debug: `android/app/build/outputs/apk/debug/BetterChat-Android-1.0.0-debug.apk`
- Release: `android/app/build/outputs/apk/release/BetterChat-Android-1.0.0-release.apk`

---

## Updating Android Independently

1. Edit **only** `android/version.json` (bump `versionName` and increment integer `versionCode`).
2. Do **not** change root `package.json` unless you intend to release a new Windows version.
3. Run the Android workflow or local script.

---

## Firebase Android Notes (Push & Google Sign-In)

- **Shared accounts & Email/Password Auth**: Work immediately out of the box over HTTPS against `ai-studio-applet-webapp-4cb88`.
- **Notifications**: Real-time Firestore unread notifications trigger native Android notifications automatically via Capacitor `LocalNotifications` (`betterchat_messages` & `betterchat_calls` channels). For background FCM push when the app is closed, register Android app `com.betterchat.app` in Firebase Console and place `google-services.json` at `android/app/google-services.json` (or in the `GOOGLE_SERVICES_JSON` secret).
- **Google Sign-In on Android WebView**: Google OAuth blocks embedded WebView popups (`disallowed_useragent`). Email/password sign-in and email verification work immediately inside the WebView; native Android Google Sign-In requires registering `com.betterchat.app` + your signing SHA-1 fingerprint in Firebase Console and wiring a native Credential Manager / Google Sign-In plugin.
- **WebRTC Voice & Video Calls**: Uses the existing public STUN server fallback (`stun.l.google.com:19302` / `stun1` / `stun2`) with Android runtime `RECORD_AUDIO` and `CAMERA` permissions bridged inside `MainActivity.java`. No new TURN server is added.
