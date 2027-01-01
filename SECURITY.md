# BetterChat Security Model

**BetterChat — Made by Uzair**

## Client-Side End-to-End Encryption (Direct Messages)
BetterChat uses **browser-native Web Crypto API** (zero invented cryptography):
- **Identity & Ephemeral Key Agreement**: ECDH P-256 (`deriveBits`) with a fresh ephemeral key pair generated per message.
- **Key Derivation**: HKDF with SHA-256 (`BetterChat-E2EE-v1` salt, domain-separated labels for recipient and sender copy).
- **Authenticated Encryption**: AES-256-GCM with 96-bit random IV per message.
- **Authenticity**: ECDSA P-256 / SHA-256 signatures over `ephemeralPubKey.iv.ciphertext`.
- **Private Key Isolation**: Identity & signing private keys are generated `extractable: false` and stored strictly inside IndexedDB (`betterchat-e2ee-keystore`). They never leave the device and are never written to Firestore.
- **Encrypted Attachments**: Files in E2EE direct chats are encrypted client-side with AES-256-GCM before upload to Firebase Storage.

## Roadmap to Full Signal Protocol (X3DH + Double Ratchet)
- Current implementation provides per-message ephemeral ECDH forward isolation, dual-encrypted sender history sync, device rotation, and signature verification.
- Multi-device fan-out and full Double Ratchet symmetric chain stepping are recommended before high-risk production deployments.

## Firestore Rules & PII Isolation
- Default-deny catch-all rule (`allow read, write: if false`).
- Strict `hasAll`/`hasOnly` schema blueprints on all writes.
- Owner-only isolation for `users/{uid}/private/account` and `settings/preferences`.
- Membership-gated reads/writes for conversations, groups, servers, and calls.
- Verified email requirement (`request.auth.token.email_verified == true`) for all cross-user actions.
- Review and customize `firestore.rules` and `storage.rules` before broad public launch.
