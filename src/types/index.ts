import type { Timestamp } from 'firebase/firestore';

export type NavSection =
  | 'home'
  | 'messages'
  | 'friends'
  | 'groups'
  | 'servers'
  | 'calls'
  | 'notifications'
  | 'profile'
  | 'settings'
  | 'admin';

export type ThemeMode = 'dark' | 'light';
export type AccentOption = 'mono' | 'slate' | 'emerald' | 'cobalt' | 'amber';
export type FontSizeOption = 'compact' | 'default' | 'large';
export type PresenceState = 'online' | 'idle' | 'dnd' | 'invisible';

export interface UserProfile {
  uid: string;
  fullName: string;
  username: string;
  usernameLower: string;
  avatarUrl?: string;
  bannerUrl?: string;
  about?: string;
  customStatus?: string;
  statusVisibility?: PresenceState;
  publicIdentityKey?: string;
  publicSigningKey?: string;
  keyFingerprint?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PrivateAccount {
  uid: string;
  email: string;
  emailVerified: boolean;
  blockedUserIds?: string[];
  welcomeShown?: boolean;
  welcomeAnnouncementSeen?: boolean;
  welcomeAnnouncementSeenAt?: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface UserSettings {
  theme: ThemeMode;
  accent: AccentOption;
  fontSize: FontSizeOption;
  startupAnimation: boolean;
  startupSound: boolean;
  reducedMotion: boolean;
  notificationSounds: boolean;
  messageNotifications: boolean;
  friendNotifications: boolean;
  callNotifications: boolean;
  readReceipts: boolean;
  showOnlineStatus: boolean;
  showLastSeen: boolean;
  enhancedVoiceQuality?: boolean;
  updatedAt?: Timestamp | null;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  theme: 'dark',
  accent: 'mono',
  fontSize: 'default',
  startupAnimation: true,
  startupSound: true,
  reducedMotion: false,
  notificationSounds: true,
  messageNotifications: true,
  friendNotifications: true,
  callNotifications: true,
  readReceipts: true,
  showOnlineStatus: true,
  showLastSeen: true,
  enhancedVoiceQuality: false,
};

export interface DeviceRecord {
  deviceId: string;
  uid: string;
  label: string;
  platform: 'windows' | 'android' | 'web';
  publicIdentityKey?: string;
  publicSigningKey?: string;
  fingerprint?: string;
  revoked?: boolean;
  createdAt: Timestamp | null;
  lastActiveAt: Timestamp | null;
}

export interface FriendRequest {
  id: string;
  fromUid: string;
  toUid: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  note?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Friendship {
  id: string;
  userA: string;
  userB: string;
  participants: string[];
  createdAt: Timestamp | null;
}

export interface MessageAttachmentKeyEnvelope {
  ciphertext: string;
  iv: string;
  senderEphemeralPubKey: string;
  signature: string;
  senderCiphertext: string;
  senderIv: string;
}

export interface MessageAttachment {
  name: string;
  mimeType: string;
  size: number;
  url?: string;
  provider?: 'altare-s3' | 'firebase-storage';
  storageKey?: string;
  category?: 'image' | 'video' | 'audio' | 'document';
  storagePath?: string;
  encrypted?: boolean;
  iv?: string;
  durationSec?: number;
  keyEnvelope?: MessageAttachmentKeyEnvelope | string;
  /** Per-recipient ECDH-wrapped key envelopes for E2EE group attachments (e.g., voice messages) */
  keyEnvelopes?: Record<string, MessageAttachmentKeyEnvelope>;
}

export interface Conversation {
  id: string;
  participants: string[];
  type: 'direct';
  e2eeEnabled: boolean;
  lastMessagePreview?: string;
  lastSenderId?: string;
  pinnedMessageId?: string;
  lastMessageAt?: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface DirectMessage {
  id: string;
  senderId: string;
  isEncrypted: boolean;
  ciphertext?: string;
  iv?: string;
  senderEphemeralPubKey?: string;
  signature?: string;
  senderCiphertext?: string;
  senderIv?: string;
  plaintext?: string;
  replyToId?: string;
  deleted: boolean;
  pinned?: boolean;
  edited?: boolean;
  reactions?: Record<string, string[]>;
  readBy?: string[];
  attachment?: MessageAttachment;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  // Client-side decrypted text (never written to Firestore for E2EE messages)
  _decryptedText?: string;
  _signatureValid?: boolean;
}

export interface Group {
  id: string;
  name: string;
  description?: string;
  iconUrl?: string;
  ownerId: string;
  memberCount?: number;
  lastMessagePreview?: string;
  lastSenderId?: string;
  lastMessageAt?: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface GroupMember {
  uid: string;
  role: 'owner' | 'admin' | 'member';
  joinedAt: Timestamp | null;
}

export interface Server {
  id: string;
  name: string;
  description?: string;
  iconUrl?: string;
  ownerId: string;
  inviteCode: string;
  isPublic?: boolean;
  memberCount?: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ServerMember {
  uid: string;
  role: 'owner' | 'admin' | 'moderator' | 'member';
  joinedAt: Timestamp | null;
}

export interface Channel {
  id: string;
  name: string;
  type: 'text' | 'voice' | 'announcement';
  category?: string;
  topic?: string;
  order?: number;
  createdAt: Timestamp | null;
}

export interface SharedMessage {
  id: string;
  senderId: string;
  text?: string;
  replyToId?: string;
  mentions?: string[];
  reactions?: Record<string, string[]>;
  attachment?: MessageAttachment;
  edited?: boolean;
  deleted: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CallSession {
  id: string;
  callerId: string;
  calleeId: string;
  participants: string[];
  mode: 'audio' | 'video';
  status: 'ringing' | 'active' | 'declined' | 'ended' | 'missed';
  offer?: string;
  answer?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AppNotification {
  id: string;
  recipientUid: string;
  actorUid: string;
  type:
    | 'message'
    | 'friend_request'
    | 'friend_accepted'
    | 'group_invite'
    | 'server_invite'
    | 'mention'
    | 'call_incoming'
    | 'call_missed';
  title: string;
  body?: string;
  targetId?: string;
  read: boolean;
  createdAt: Timestamp | null;
}

export interface PresenceRecord {
  uid: string;
  state: 'online' | 'idle' | 'dnd' | 'offline';
  customStatus?: string;
  lastHeartbeatMs?: number;
  sessions?: Record<string, { state: 'online' | 'idle' | 'dnd'; lastHeartbeatMs: number; platform?: string }>;
  updatedAt: Timestamp | null;
}

export const BETTERCHAT_BRAND = {
  name: 'BetterChat',
  tagline: 'Made by Uzair',
  creatorCredit: 'The OG Developer: Uzair',
  version: '2.0.0',
} as const;

export const DEFAULT_BANNER_IMAGE = './src/assets/images/profile_banner_obsidian_1798798586813.jpg';
export const AUTH_BACKDROP_IMAGE = './src/assets/images/auth_monolith_backdrop_1798798585306.jpg';
