# BetterChat Architecture

**BetterChat — Made by Uzair**

## Multi-Platform Design
- **Windows Desktop (Priority 1)**: Electron shell (`electron/main.cjs` + `electron/preload.cjs`) wrapping the compiled React SPA with frameless window controls wired to the custom `TitleBar`.
- **Web (Active)**: Vite + React 19 + TypeScript + Tailwind CSS v4.
- **Android (Planned)**: Shared Firebase backend, Firestore schema, validation layer, and Web Crypto / native keystore design.

## Shared Backend (Firebase)
- `users/{uid}` — Public directory (no email or private keys)
- `users/{uid}/private/account` — Owner-only PII (`email`, `blockedUserIds`, `welcomeShown`)
- `users/{uid}/settings/preferences` — Owner-only theme, accent, privacy, accessibility
- `users/{uid}/devices/{deviceId}` — Registered public device key bundles
- `usernames/{usernameLower}` — Atomic unique username claim registry
- `friendRequests/{requestId}` & `friendships/{friendshipId}` — Real friend graph
- `conversations/{id}/messages/{msgId}` — 1-to-1 E2EE direct messages
- `conversations/{id}/typing/{uid}` — Live typing indicators
- `groups/{id}/members/{uid}` & `messages/{msgId}` — Group chats with RBAC
- `servers/{id}/members/{uid}` & `channels/{chId}/messages/{msgId}` — Community servers
- `serverInvites/{inviteCode}` — Server invite lookup index
- `calls/{callId}` & `candidates/{id}` — WebRTC SDP + ICE signaling
- `notifications/{id}` — Real-time alert inbox
- `presence/{uid}` — Online visibility state
