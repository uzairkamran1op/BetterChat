# BetterChat — Made by Uzair

**The OG Developer: Uzair**

BetterChat is a next-generation communication platform featuring real Firebase Authentication, Cloud Firestore real-time messaging, client-side Web Crypto end-to-end encryption, friends, groups, community servers, WebRTC voice/video calls, media sharing, notifications, and a Windows Electron desktop wrapper.

## Getting Started

1. **Firebase Project**
   - This workspace is provisioned with `firebase-applet-config.json` (project `ai-studio-applet-webapp-4cb88`).
   - Google Sign-In works immediately.
   - To enable `@gmail.com` Email/Password signup & real Firebase email verification links, open **Firebase Console → Authentication → Sign-in method** and enable **Email/Password**.

2. **Web Development**
   - `npm install`
   - `npm run dev`

3. **Windows Desktop `.exe` Installer (Electron)**
   - **Option A — Automated Cloud Build (GitHub Actions):** Push or sync this repository to GitHub. The included workflow (`.github/workflows/build-windows-exe.yml`) builds both the NSIS installer (`BetterChat-1.0.0-x64.exe`) and portable app (`BetterChat-Portable-1.0.0.exe`) automatically on `windows-latest`. Download them from your repo's **Actions → Build BetterChat Windows EXE → Artifacts**.
   - **Option B — One-Click Local Build on Windows:** Double-click `build-windows.bat` (requires Node.js 22 LTS). It compiles the app and opens the `release/` folder containing your `.exe` files.
   - **Manual command:** `npm install --save-dev electron electron-builder && npm run dist:win`

4. **Documentation**
   - [ARCHITECTURE.md](./ARCHITECTURE.md)
   - [SECURITY.md](./SECURITY.md)
   - [FEATURES.md](./FEATURES.md)
   - [security_spec.md](./security_spec.md)
