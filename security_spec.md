# BetterChat Security Specification

## 1. Data Invariants
1. Public profile documents (`users/{userId}`) MUST NOT contain email addresses, passwords, or private cryptographic keys.
2. PII (`email`, `emailVerified`, `blockedUserIds`) is strictly isolated under `users/{userId}/private/account` and readable/writable ONLY by `request.auth.uid == userId`.
3. Private encryption keys are generated as non-extractable Web Crypto API `CryptoKey` objects and stored strictly in browser IndexedDB (`betterchat-e2ee-keystore`), never written to Firestore.
4. Direct messages inside `conversations/{conversationId}/messages/{messageId}` are readable/writable ONLY by verified participants of the parent conversation document.
5. Group and server messages/channels are gated via subcollection membership lookups (`groups/{groupId}/members/{uid}` and `servers/{serverId}/members/{uid}`).
6. All document IDs are validated against `^[a-zA-Z0-9_\\-]+$` and bounded to `<= 128` characters.
7. All strings and arrays have explicit `.size()` upper bounds.
8. Friend requests cannot spoof `fromUid` and cannot target oneself.
9. Usernames are uniquely claimed under `usernames/{usernameLower}` and cannot be stolen from another UID.
10. Call signaling records (`calls/{callId}`) and ICE candidates are accessible ONLY to listed call participants.
11. Notifications can ONLY be read/updated/deleted by `recipientUid == request.auth.uid` and can only be created with `actorUid == request.auth.uid`.
12. All server-derived timestamps validate `request.time` on creation/update where applicable, and immutable identity fields (`ownerId`, `createdAt`, `senderId`, `fromUid`, `callerId`) cannot change on update.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Identity Spoofing on Message**: `{ senderId: "victimUid", ciphertext: "abc", isEncrypted: true, deleted: false, createdAt: serverTimestamp, updatedAt: serverTimestamp }` -> `PERMISSION_DENIED`
2. **PII Leak Attempt**: Signed-in non-owner reads `/users/victimUid/private/account` -> `PERMISSION_DENIED`
3. **Settings Cross-Write**: Signed-in user writes `/users/victimUid/settings/preferences` -> `PERMISSION_DENIED`
4. **Username Hijack**: User B attempts `setDoc` on `/usernames/uzair` owned by User A -> `PERMISSION_DENIED`
5. **Shadow Field Injection on Profile**: Update `/users/uid` with `{ fullName: "Test", isAdmin: true }` -> `PERMISSION_DENIED`
6. **Oversized Message Poisoning**: Create message with `ciphertext` length 20,000 (> 16,000) -> `PERMISSION_DENIED`
7. **Self Friend Request**: Create `/friendRequests/a_a` with `fromUid: "a", toUid: "a"` -> `PERMISSION_DENIED`
8. **Foreign Conversation Read**: User C lists `/conversations/dm_a_b/messages` -> `PERMISSION_DENIED`
9. **Unauthorized Server Role Escalation**: Normal server member updates `/servers/s1/members/uid` with `{ role: "owner" }` -> `PERMISSION_DENIED`
10. **Non-Participant Call Hijack**: User C reads `/calls/call_a_b` -> `PERMISSION_DENIED`
11. **Fake Notification Actor**: User A creates notification with `actorUid: "victimUid"` -> `PERMISSION_DENIED`
12. **Terminal Call Re-activation**: Updating a call document from `status: "ended"` back to `status: "active"` -> `PERMISSION_DENIED`
