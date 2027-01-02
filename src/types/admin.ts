import type { Timestamp } from 'firebase/firestore';

export type AdminRole = 'owner' | 'admin';

export const BOOTSTRAP_OWNER_EMAILS: readonly string[] = [
  'uzairking0908@gmail.com',
  'ukplayzbusiness@gmail.com',
];

export interface AdminAllowlistEntry {
  email: string;
  emailLower: string;
  role: AdminRole;
  active: boolean;
  addedByUid: string;
  addedByEmail: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AdminRecord {
  uid: string;
  email: string;
  emailLower: string;
  role: AdminRole;
  active: boolean;
  addedByUid: string;
  addedByEmail: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type ModerationStatus = 'active' | 'suspended' | 'banned';

export interface UserModeration {
  uid: string;
  status: ModerationStatus;
  suspensionEndsAt?: Timestamp | null;
  messagingRestricted: boolean;
  callsRestricted: boolean;
  reason: string;
  sessionRevokedAt?: Timestamp | null;
  updatedByUid: string;
  updatedByEmail: string;
  updatedAt: Timestamp | null;
}

export interface ModerationHistoryEntry {
  id: string;
  uid: string;
  action:
    | 'suspend'
    | 'ban'
    | 'unban'
    | 'revoke_sessions'
    | 'restrict_messaging'
    | 'restore_messaging'
    | 'restrict_calls'
    | 'restore_calls'
    | 'note';
  reason: string;
  suspensionEndsAt?: Timestamp | null;
  adminUid: string;
  adminEmail: string;
  createdAt: Timestamp | null;
}

export interface ModerationNote {
  id: string;
  uid: string;
  note: string;
  adminUid: string;
  adminEmail: string;
  createdAt: Timestamp | null;
}

export type AnnouncementType = 'info' | 'important' | 'maintenance' | 'update';
export type AnnouncementAudience = 'everyone' | 'selected_users' | 'selected_groups';
export type AnnouncementStatus = 'draft' | 'scheduled' | 'sent' | 'archived';

export interface AdminAnnouncement {
  id: string;
  title: string;
  body: string;
  bannerUrl?: string;
  type: AnnouncementType;
  playSound: boolean;
  audience: AnnouncementAudience;
  targetUids?: string[];
  targetGroupIds?: string[];
  status: AnnouncementStatus;
  scheduledFor?: Timestamp | null;
  sentAt?: Timestamp | null;
  recipientCount?: number;
  createdByUid: string;
  createdByEmail: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AnnouncementReceipt {
  announcementId: string;
  uid: string;
  status: 'delivered' | 'seen';
  deliveredAt: Timestamp | null;
  seenAt?: Timestamp | null;
  deviceId?: string;
}

export interface AppFeatureFlags {
  voiceCalls: boolean;
  videoCalls: boolean;
  voiceMessages: boolean;
  attachments: boolean;
  servers: boolean;
  groups: boolean;
  enhancedVoiceQuality: boolean;
}

export const DEFAULT_FEATURE_FLAGS: AppFeatureFlags = {
  voiceCalls: true,
  videoCalls: true,
  voiceMessages: true,
  attachments: true,
  servers: true,
  groups: true,
  enhancedVoiceQuality: true,
};

export interface AppGlobalConfig {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  maintenanceStartAt?: Timestamp | null;
  maintenanceEndAt?: Timestamp | null;
  disableRegistrations: boolean;
  disableGroupCreation: boolean;
  featureFlags: AppFeatureFlags;
  globalBannerEnabled: boolean;
  globalBannerText: string;
  globalBannerType: 'info' | 'important' | 'maintenance' | 'update';
  updatedByUid?: string;
  updatedByEmail?: string;
  updatedAt?: Timestamp | null;
}

export const DEFAULT_APP_GLOBAL_CONFIG: AppGlobalConfig = {
  maintenanceMode: false,
  maintenanceMessage: 'BetterChat is undergoing scheduled maintenance. Please check back shortly.',
  maintenanceStartAt: null,
  maintenanceEndAt: null,
  disableRegistrations: false,
  disableGroupCreation: false,
  featureFlags: { ...DEFAULT_FEATURE_FLAGS },
  globalBannerEnabled: false,
  globalBannerText: '',
  globalBannerType: 'info',
};

export type ReportStatus = 'pending' | 'reviewing' | 'resolved' | 'rejected';

export interface ModerationReport {
  id: string;
  reporterUid: string;
  reportedUid: string;
  targetType: 'user' | 'message';
  conversationId?: string;
  groupId?: string;
  serverId?: string;
  channelId?: string;
  messageId?: string;
  messageExcerpt?: string;
  reason: string;
  details?: string;
  status: ReportStatus;
  decisionNote?: string;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  reviewedAt?: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AuditLogEntry {
  id: string;
  adminUid: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  targetLabel?: string;
  reason: string;
  result: 'success' | 'failure';
  createdAt: Timestamp | null;
}

export type AdminSection =
  | 'overview'
  | 'users'
  | 'announcements'
  | 'reports'
  | 'app'
  | 'audit'
  | 'settings';

export function normalizeEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

export function isBootstrapOwnerEmail(email?: string | null): boolean {
  const normalized = normalizeEmail(email);
  return normalized.length > 0 && BOOTSTRAP_OWNER_EMAILS.includes(normalized);
}

/**
 * Checks whether a moderation document is currently blocking full app access.
 * Automatically treats expired temporary suspensions as active without deleting data.
 */
export function isModerationBlockingAccess(
  mod: UserModeration | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!mod) return false;
  if (mod.status === 'banned') return true;
  if (mod.status === 'suspended') {
    if (!mod.suspensionEndsAt) return true;
    const endsMs =
      typeof mod.suspensionEndsAt.toMillis === 'function'
        ? mod.suspensionEndsAt.toMillis()
        : 0;
    return endsMs > nowMs;
  }
  return false;
}

/**
 * Checks whether a user is currently restricted from sending messages.
 */
export function isMessagingCurrentlyRestricted(
  mod: UserModeration | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (isModerationBlockingAccess(mod, nowMs)) return true;
  return Boolean(mod?.messagingRestricted);
}

/**
 * Checks whether a user is currently restricted from starting voice/video calls.
 */
export function isCallsCurrentlyRestricted(
  mod: UserModeration | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (isModerationBlockingAccess(mod, nowMs)) return true;
  return Boolean(mod?.callsRestricted);
}
