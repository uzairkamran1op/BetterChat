# BetterChat Feature Checklist

**BetterChat — Made by Uzair**

- [x] Original BetterChat geometric "B" logo & monochrome identity
- [x] Animated startup screen with toggleable Web Audio chime & skip
- [x] Creator credits (Startup, Auth, Home, Settings, About)
- [x] Firebase Provisioning, Firestore Rules deployed, & Error Handling
- [x] Google Sign-In (`signInWithPopup`)
- [x] `@gmail.com` Email/Password Registration + Real Firebase Email Verification Gate
- [ ] Enable Email/Password provider in Firebase Console (manual one-click step by project owner)
- [x] Forgot Password, Password Reset, Sign Out, Account Deletion
- [x] Post-registration Welcome Celebration modal with sound
- [x] Navigation shell across Home, Messages, Friends, Groups, Servers, Calls, Notifications, Profile, Settings
- [x] Real Friend System (Search by username, Send/Accept/Decline/Cancel, Remove, Block)
- [x] Real-Time 1-to-1 Messaging (Typing, Read receipts, Reply, Edit, Delete, React, Pin, Local search)
- [x] Client-Side E2EE for Direct Messages (ECDH P-256 + HKDF-SHA-256 + AES-256-GCM + ECDSA)
- [x] Encrypted File Attachments & Firebase Storage rules
- [x] Group Chats (Create, Add/Remove, Admin roles, Mentions, Reactions, Media)
- [x] Community Servers (Create, Public discovery, Invite codes, Categories, Text/Voice/Announcement channels, RBAC)
- [x] WebRTC Voice & Video Calling (Firestore SDP/ICE signaling, Mute, Camera, Screen share, Ringtone)
- [x] Profiles (Avatar/Banner upload, Bio, Custom Status, Online Visibility, Key Fingerprint)
- [x] Notifications Inbox (Mark read, Dismiss, Sound cues, Click-through routing)
- [x] Complete Settings (Account, Dark/Light Theme, Accent, Font Size, Notifications, Privacy, Security/Devices, Accessibility, About)
- [x] Global Search (`Ctrl+K`) respecting E2EE privacy
- [x] Windows Electron Desktop Wrapper (`electron/main.cjs`, `electron/preload.cjs`)
