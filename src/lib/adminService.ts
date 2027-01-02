import {
  addDoc,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { resolveApiUrl } from './platform';
import {
  DEFAULT_APP_GLOBAL_CONFIG,
  isBootstrapOwnerEmail,
  normalizeEmail,
  type AdminAllowlistEntry,
  type AdminAnnouncement,
  type AdminRecord,
  type AnnouncementAudience,
  type AnnouncementReceipt,
  type AnnouncementStatus,
  type AnnouncementType,
  type AppGlobalConfig,
  type AuditLogEntry,
  type ModerationHistoryEntry,
  type ModerationNote,
  type ModerationReport,
  type ModerationStatus,
  type ReportStatus,
  type UserModeration,
} from '../types/admin';
import type { Group, PresenceRecord, UserProfile } from '../types';

export interface AdminSessionVerifyResponse {
  authorized: boolean;
  uid: string;
  email: string;
  role: 'owner' | 'admin';
  verifiedAt: string;
}

export interface AdminHealthResponse {
  status: string;
  version: string;
  nodeVersion: string;
  mode: string;
  uptimeSeconds: number;
  memoryRssMb: number;
  storage: {
    configured: boolean;
    bucket: string;
    endpointHost: string;
    region: string;
  };
  calls: {
    turnConfigured: boolean;
    authMode: string;
    stunServerCount: number;
  };
  adminSdkStatus: {
    mode: string;
    iamPrivilegedOpsAvailable: boolean;
    note: string;
  };
  checkedAt: string;
}

export async function verifyAdminSessionServer(): Promise<AdminSessionVerifyResponse> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Not signed in.');
  const res = await fetch(resolveApiUrl('/api/admin/session/verify'), {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `Admin verification failed (HTTP ${res.status}).`);
  }
  return json as AdminSessionVerifyResponse;
}

export async function fetchAdminPlatformHealth(): Promise<AdminHealthResponse> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Not signed in.');
  const res = await fetch(resolveApiUrl('/api/admin/health'), {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `Health check failed (HTTP ${res.status}).`);
  }
  return json as AdminHealthResponse;
}

export async function writeAuditLog(params: {
  action: string;
  targetType: string;
  targetId: string;
  targetLabel?: string;
  reason: string;
  result?: 'success' | 'failure';
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const email = normalizeEmail(user.email) || 'unknown@admin';
  const payload: Record<string, unknown> = {
    adminUid: user.uid,
    adminEmail: email,
    action: params.action.slice(0, 80),
    targetType: params.targetType.slice(0, 60),
    targetId: params.targetId.slice(0, 180),
    reason: (params.reason.trim() || 'Administrative action').slice(0, 500),
    result: params.result || 'success',
    createdAt: serverTimestamp(),
  };
  if (params.targetLabel) {
    payload.targetLabel = params.targetLabel.slice(0, 160);
  }
  await addDoc(collection(db, 'auditLogs'), payload);
}

// --- Admin Management (Add / Remove Admin Emails) ---
export async function fetchAdminDirectory(): Promise<{
  allowlist: AdminAllowlistEntry[];
  adminRecords: AdminRecord[];
}> {
  const [allowSnap, recSnap] = await Promise.all([
    getDocs(collection(db, 'adminAllowlist')),
    getDocs(collection(db, 'admins')),
  ]);
  return {
    allowlist: allowSnap.docs.map((d) => d.data() as AdminAllowlistEntry),
    adminRecords: recSnap.docs.map((d) => d.data() as AdminRecord),
  };
}

export async function addAdminEmail(params: {
  rawEmail: string;
  reason: string;
}): Promise<void> {
  const actor = auth.currentUser;
  if (!actor) throw new Error('Not signed in.');
  const emailLower = normalizeEmail(params.rawEmail);
  if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(emailLower)) {
    throw new Error('Enter a valid email address.');
  }
  const cleanReason = params.reason.trim();
  if (!cleanReason) throw new Error('A reason is required to grant admin access.');

  const role = isBootstrapOwnerEmail(emailLower) ? 'owner' : 'admin';
  const ref = doc(db, 'adminAllowlist', emailLower);
  const existing = await getDoc(ref);
  const payload = {
    email: emailLower,
    emailLower,
    role,
    active: true,
    addedByUid: actor.uid,
    addedByEmail: normalizeEmail(actor.email),
    createdAt: existing.exists() ? existing.data().createdAt || serverTimestamp() : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(ref, payload);
  await writeAuditLog({
    action: 'admin_added',
    targetType: 'admin_email',
    targetId: emailLower,
    targetLabel: emailLower,
    reason: cleanReason,
  });
}

export async function removeAdminEmail(params: {
  emailLower: string;
  reason: string;
}): Promise<void> {
  const actor = auth.currentUser;
  if (!actor) throw new Error('Not signed in.');
  const target = normalizeEmail(params.emailLower);
  if (isBootstrapOwnerEmail(target)) {
    throw new Error('Protected owner accounts cannot be removed from the admin allowlist.');
  }
  const cleanReason = params.reason.trim();
  if (!cleanReason) throw new Error('A reason is required to remove admin access.');

  await deleteDoc(doc(db, 'adminAllowlist', target));

  // Also remove any materialized admins/{uid} docs matching this email
  const adminSnap = await getDocs(query(collection(db, 'admins'), where('emailLower', '==', target)));
  for (const d of adminSnap.docs) {
    await deleteDoc(d.ref).catch(() => {});
  }

  await writeAuditLog({
    action: 'admin_removed',
    targetType: 'admin_email',
    targetId: target,
    targetLabel: target,
    reason: cleanReason,
  });
}

// --- Users, Emails (Admin-only), Presence & Moderation ---
export interface AdminUserRow {
  profile: UserProfile;
  email: string;
  emailVerified: boolean;
  presence: PresenceRecord | null;
  moderation: UserModeration | null;
}

export async function fetchAllAdminData(): Promise<{
  users: AdminUserRow[];
  groups: Group[];
  totalCalls: number;
  announcements: AdminAnnouncement[];
  receipts: AnnouncementReceipt[];
  reports: ModerationReport[];
  auditLogs: AuditLogEntry[];
  appConfig: AppGlobalConfig;
}> {
  const [
    usersSnap,
    privateSnap,
    presenceSnap,
    modSnap,
    groupsSnap,
    callsSnap,
    annSnap,
    receiptsSnap,
    reportsSnap,
    auditSnap,
    configSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'users'), limit(200))),
    getDocs(query(collectionGroup(db, 'private'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'presence'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'userModeration'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'groups'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'calls'), limit(500))).catch(() => null),
    getDocs(query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(100))).catch(() => null),
    getDocs(query(collectionGroup(db, 'announcementReceipts'), limit(1000))).catch(() => null),
    getDocs(query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(200))).catch(() => null),
    getDoc(doc(db, 'appConfig', 'global')).catch(() => null),
  ]);

  const emailMap = new Map<string, { email: string; emailVerified: boolean }>();
  privateSnap?.docs.forEach((d) => {
    const data = d.data();
    const uid = String(data.uid || d.ref.parent.parent?.id || '');
    if (uid) {
      emailMap.set(uid, {
        email: String(data.email || ''),
        emailVerified: Boolean(data.emailVerified),
      });
    }
  });

  const presenceMap = new Map<string, PresenceRecord>();
  presenceSnap?.docs.forEach((d) => {
    const data = d.data() as PresenceRecord;
    presenceMap.set(d.id, data);
  });

  const modMap = new Map<string, UserModeration>();
  modSnap?.docs.forEach((d) => {
    modMap.set(d.id, d.data() as UserModeration);
  });

  const users: AdminUserRow[] = usersSnap.docs.map((d) => {
    const profile = d.data() as UserProfile;
    const priv = emailMap.get(profile.uid);
    return {
      profile,
      email: priv?.email || '',
      emailVerified: Boolean(priv?.emailVerified),
      presence: presenceMap.get(profile.uid) || null,
      moderation: modMap.get(profile.uid) || null,
    };
  });

  const groups: Group[] = (groupsSnap?.docs || []).map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Group, 'id'>),
  }));

  const announcements: AdminAnnouncement[] = (annSnap?.docs || []).map((d) => ({
    id: d.id,
    ...(d.data() as Omit<AdminAnnouncement, 'id'>),
  }));

  const receipts: AnnouncementReceipt[] = (receiptsSnap?.docs || []).map(
    (d) => d.data() as AnnouncementReceipt,
  );

  const reports: ModerationReport[] = (reportsSnap?.docs || []).map((d) => ({
    id: d.id,
    ...(d.data() as Omit<ModerationReport, 'id'>),
  }));

  const auditLogs: AuditLogEntry[] = (auditSnap?.docs || []).map((d) => ({
    id: d.id,
    ...(d.data() as Omit<AuditLogEntry, 'id'>),
  }));

  const appConfig: AppGlobalConfig = configSnap?.exists()
    ? {
        ...DEFAULT_APP_GLOBAL_CONFIG,
        ...(configSnap.data() as Partial<AppGlobalConfig>),
        featureFlags: {
          ...DEFAULT_APP_GLOBAL_CONFIG.featureFlags,
          ...((configSnap.data()?.featureFlags || {}) as AppGlobalConfig['featureFlags']),
        },
      }
    : DEFAULT_APP_GLOBAL_CONFIG;

  return {
    users,
    groups,
    totalCalls: callsSnap?.size || 0,
    announcements,
    receipts,
    reports,
    auditLogs,
    appConfig,
  };
}

export async function fetchUserModerationDetails(uid: string): Promise<{
  history: ModerationHistoryEntry[];
  notes: ModerationNote[];
  groupIds: string[];
}> {
  const [histSnap, notesSnap, memSnap] = await Promise.all([
    getDocs(query(collection(db, 'userModeration', uid, 'history'), orderBy('createdAt', 'desc'), limit(50))).catch(() => null),
    getDocs(query(collection(db, 'userModeration', uid, 'notes'), orderBy('createdAt', 'desc'), limit(50))).catch(() => null),
    getDocs(query(collectionGroup(db, 'members'), where('uid', '==', uid), limit(50))).catch(() => null),
  ]);

  const groupIds: string[] = [];
  memSnap?.docs.forEach((d) => {
    const parent = d.ref.parent.parent;
    if (parent?.parent.id === 'groups' && parent.id) groupIds.push(parent.id);
  });

  return {
    history: (histSnap?.docs || []).map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ModerationHistoryEntry, 'id'>),
    })),
    notes: (notesSnap?.docs || []).map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ModerationNote, 'id'>),
    })),
    groupIds: Array.from(new Set(groupIds)),
  };
}

export async function applyModerationAction(params: {
  target: AdminUserRow;
  action:
    | 'suspend'
    | 'ban'
    | 'unban'
    | 'revoke_sessions'
    | 'restrict_messaging'
    | 'restore_messaging'
    | 'restrict_calls'
    | 'restore_calls';
  reason: string;
  suspensionEndsAt?: Date | null;
}): Promise<UserModeration> {
  const actor = auth.currentUser;
  if (!actor) throw new Error('Not signed in.');
  const { target, action, suspensionEndsAt } = params;
  const cleanReason = params.reason.trim();
  if (!cleanReason) throw new Error('A moderation reason is required.');

  if (
    (action === 'ban' || action === 'suspend' || action === 'revoke_sessions') &&
    (target.profile.uid === actor.uid || isBootstrapOwnerEmail(target.email))
  ) {
    throw new Error('Protected owner accounts and your own active admin account cannot be banned, suspended, or force-logged out.');
  }

  const existing = target.moderation;
  let nextStatus: ModerationStatus = existing?.status || 'active';
  let nextEnds: Timestamp | null = existing?.suspensionEndsAt || null;
  let nextMsgRestricted = Boolean(existing?.messagingRestricted);
  let nextCallsRestricted = Boolean(existing?.callsRestricted);
  let nextRevokedAt: Timestamp | null = existing?.sessionRevokedAt || null;

  if (action === 'ban') {
    nextStatus = 'banned';
    nextEnds = null;
  } else if (action === 'suspend') {
    if (!suspensionEndsAt || Number.isNaN(suspensionEndsAt.getTime()) || suspensionEndsAt.getTime() <= Date.now()) {
      throw new Error('Select a future suspension expiry date and time.');
    }
    nextStatus = 'suspended';
    nextEnds = Timestamp.fromDate(suspensionEndsAt);
  } else if (action === 'unban') {
    nextStatus = 'active';
    nextEnds = null;
  } else if (action === 'revoke_sessions') {
    nextRevokedAt = Timestamp.now();
  } else if (action === 'restrict_messaging') {
    nextMsgRestricted = true;
  } else if (action === 'restore_messaging') {
    nextMsgRestricted = false;
  } else if (action === 'restrict_calls') {
    nextCallsRestricted = true;
  } else if (action === 'restore_calls') {
    nextCallsRestricted = false;
  }

  const payload = {
    uid: target.profile.uid,
    status: nextStatus,
    suspensionEndsAt: nextEnds,
    messagingRestricted: nextMsgRestricted,
    callsRestricted: nextCallsRestricted,
    reason: cleanReason.slice(0, 500),
    sessionRevokedAt: action === 'revoke_sessions' ? serverTimestamp() : nextRevokedAt,
    updatedByUid: actor.uid,
    updatedByEmail: normalizeEmail(actor.email),
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'userModeration', target.profile.uid), payload);

  await addDoc(collection(db, 'userModeration', target.profile.uid, 'history'), {
    uid: target.profile.uid,
    action,
    reason: cleanReason.slice(0, 500),
    suspensionEndsAt: action === 'suspend' ? nextEnds : null,
    adminUid: actor.uid,
    adminEmail: normalizeEmail(actor.email),
    createdAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: `user_${action}`,
    targetType: 'user',
    targetId: target.profile.uid,
    targetLabel: `${target.profile.fullName} (@${target.profile.username})`,
    reason: cleanReason,
  });

  return {
    uid: target.profile.uid,
    status: nextStatus,
    suspensionEndsAt: nextEnds,
    messagingRestricted: nextMsgRestricted,
    callsRestricted: nextCallsRestricted,
    reason: cleanReason,
    sessionRevokedAt: action === 'revoke_sessions' ? Timestamp.now() : nextRevokedAt,
    updatedByUid: actor.uid,
    updatedByEmail: normalizeEmail(actor.email),
    updatedAt: Timestamp.now(),
  };
}

export async function addInternalModerationNote(params: {
  target: AdminUserRow;
  note: string;
}): Promise<void> {
  const actor = auth.currentUser;
  if (!actor) throw new Error('Not signed in.');
  const cleanNote = params.note.trim();
  if (!cleanNote) throw new Error('Enter a note before saving.');

  await addDoc(collection(db, 'userModeration', params.target.profile.uid, 'notes'), {
    uid: params.target.profile.uid,
    note: cleanNote.slice(0, 1000),
    adminUid: actor.uid,
    adminEmail: normalizeEmail(actor.email),
    createdAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: 'user_note_added',
    targetType: 'user',
    targetId: params.target.profile.uid,
    targetLabel: `@${params.target.profile.username}`,
    reason: cleanNote.slice(0, 200),
  });
}

// --- Announcements ---
export async function saveAnnouncement(params: {
  id?: string;
  title: string;
  body: string;
  bannerUrl?: string;
  type: AnnouncementType;
  playSound: boolean;
  audience: AnnouncementAudience;
  targetUids: string[];
  targetGroupIds: string[];
  status: AnnouncementStatus;
  scheduledFor?: Date | null;
  totalUsersCount: number;
}): Promise<string> {
  const actor = auth.currentUser;
  if (!actor) throw new Error('Not signed in.');
  const title = params.title.trim();
  const body = params.body.trim();
  if (!title || !body) throw new Error('Announcement title and message are required.');

  // Resolve group members into targetUids so Firestore rules enforce exact targeting
  let resolvedTargetUids = Array.from(new Set(params.targetUids.filter(Boolean)));
  if (params.audience === 'selected_groups' && params.targetGroupIds.length > 0) {
    const memberSnaps = await Promise.all(
      params.targetGroupIds.map((gid) =>
        getDocs(collection(db, 'groups', gid, 'members')).catch(() => null),
      ),
    );
    const set = new Set<string>(resolvedTargetUids);
    memberSnaps.forEach((snap) => {
      snap?.docs.forEach((d) => {
        const uid = String(d.data().uid || d.id);
        if (uid) set.add(uid);
      });
    });
    resolvedTargetUids = Array.from(set);
  }

  if (params.audience === 'selected_users' && resolvedTargetUids.length === 0) {
    throw new Error('Select at least one recipient user.');
  }
  if (params.audience === 'selected_groups' && params.targetGroupIds.length === 0) {
    throw new Error('Select at least one target group.');
  }

  const recipientCount =
    params.audience === 'everyone' ? params.totalUsersCount : resolvedTargetUids.length;

  const data: Record<string, unknown> = {
    title: title.slice(0, 120),
    body: body.slice(0, 2000),
    type: params.type,
    playSound: Boolean(params.playSound),
    audience: params.audience,
    targetUids: params.audience === 'everyone' ? [] : resolvedTargetUids.slice(0, 500),
    targetGroupIds: params.audience === 'selected_groups' ? params.targetGroupIds.slice(0, 100) : [],
    status: params.status,
    scheduledFor: params.scheduledFor ? Timestamp.fromDate(params.scheduledFor) : null,
    sentAt: params.status === 'sent' ? serverTimestamp() : null,
    recipientCount,
    createdByUid: actor.uid,
    createdByEmail: normalizeEmail(actor.email),
    updatedAt: serverTimestamp(),
  };

  if (params.bannerUrl?.trim()) {
    const cleanUrl = params.bannerUrl.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      throw new Error('Announcement banner URL must start with https:// or http://.');
    }
    data.bannerUrl = cleanUrl.slice(0, 1000);
  }

  let docId = params.id || '';
  if (docId) {
    await updateDoc(doc(db, 'announcements', docId), data);
  } else {
    const created = await addDoc(collection(db, 'announcements'), {
      ...data,
      createdAt: serverTimestamp(),
    });
    docId = created.id;
  }

  await writeAuditLog({
    action: `announcement_${params.status}`,
    targetType: 'announcement',
    targetId: docId,
    targetLabel: title,
    reason: `${params.status === 'sent' ? 'Sent' : 'Saved'} ${params.type} announcement (${params.audience}, ${recipientCount} target(s))`,
  });

  return docId;
}

export async function updateAnnouncementStatus(
  announcement: AdminAnnouncement,
  nextStatus: AnnouncementStatus,
): Promise<void> {
  const payload: Record<string, unknown> = {
    status: nextStatus,
    updatedAt: serverTimestamp(),
  };
  if (nextStatus === 'sent') {
    payload.sentAt = serverTimestamp();
  }
  await updateDoc(doc(db, 'announcements', announcement.id), payload);
  await writeAuditLog({
    action: `announcement_${nextStatus}`,
    targetType: 'announcement',
    targetId: announcement.id,
    targetLabel: announcement.title,
    reason: `Changed announcement status to ${nextStatus}`,
  });
}

// --- Global App Config ---
export async function saveAppGlobalConfig(
  config: AppGlobalConfig,
  reason: string,
): Promise<void> {
  const actor = auth.currentUser;
  if (!actor) throw new Error('Not signed in.');
  const cleanReason = reason.trim() || 'Updated global app configuration';

  await setDoc(doc(db, 'appConfig', 'global'), {
    maintenanceMode: Boolean(config.maintenanceMode),
    maintenanceMessage: config.maintenanceMessage.trim().slice(0, 600),
    maintenanceStartAt: config.maintenanceStartAt || null,
    maintenanceEndAt: config.maintenanceEndAt || null,
    disableRegistrations: Boolean(config.disableRegistrations),
    disableGroupCreation: Boolean(config.disableGroupCreation),
    featureFlags: {
      voiceCalls: Boolean(config.featureFlags.voiceCalls),
      videoCalls: Boolean(config.featureFlags.videoCalls),
      voiceMessages: Boolean(config.featureFlags.voiceMessages),
      attachments: Boolean(config.featureFlags.attachments),
      servers: Boolean(config.featureFlags.servers),
      groups: Boolean(config.featureFlags.groups),
      enhancedVoiceQuality: Boolean(config.featureFlags.enhancedVoiceQuality),
    },
    globalBannerEnabled: Boolean(config.globalBannerEnabled),
    globalBannerText: config.globalBannerText.trim().slice(0, 240),
    globalBannerType: config.globalBannerType,
    updatedByUid: actor.uid,
    updatedByEmail: normalizeEmail(actor.email),
    updatedAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: config.maintenanceMode ? 'maintenance_updated' : 'app_config_updated',
    targetType: 'app_config',
    targetId: 'global',
    targetLabel: 'Global Configuration',
    reason: cleanReason,
  });
}

// --- Reports ---
export async function submitUserReport(params: {
  reportedUid: string;
  targetType: 'user' | 'message';
  reason: string;
  details?: string;
  conversationId?: string;
  groupId?: string;
  serverId?: string;
  channelId?: string;
  messageId?: string;
  messageExcerpt?: string;
}): Promise<string> {
  const actor = auth.currentUser;
  if (!actor) throw new Error('You must be signed in to submit a report.');
  if (!params.reason.trim()) throw new Error('Select or enter a reason for this report.');

  const payload: Record<string, unknown> = {
    reporterUid: actor.uid,
    reportedUid: params.reportedUid,
    targetType: params.targetType,
    reason: params.reason.trim().slice(0, 160),
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.details?.trim()) payload.details = params.details.trim().slice(0, 1000);
  if (params.conversationId) payload.conversationId = params.conversationId.slice(0, 128);
  if (params.groupId) payload.groupId = params.groupId.slice(0, 128);
  if (params.serverId) payload.serverId = params.serverId.slice(0, 128);
  if (params.channelId) payload.channelId = params.channelId.slice(0, 128);
  if (params.messageId) payload.messageId = params.messageId.slice(0, 128);
  if (params.messageExcerpt?.trim()) {
    payload.messageExcerpt = params.messageExcerpt.trim().slice(0, 1000);
  }

  const created = await addDoc(collection(db, 'reports'), payload);
  return created.id;
}

export async function reviewModerationReport(params: {
  report: ModerationReport;
  status: ReportStatus;
  decisionNote: string;
}): Promise<void> {
  const actor = auth.currentUser;
  if (!actor) throw new Error('Not signed in.');
  const note = params.decisionNote.trim();
  if (!note) throw new Error('A decision note is required.');

  await updateDoc(doc(db, 'reports', params.report.id), {
    status: params.status,
    decisionNote: note.slice(0, 500),
    reviewedByUid: actor.uid,
    reviewedByEmail: normalizeEmail(actor.email),
    reviewedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: `report_${params.status}`,
    targetType: 'report',
    targetId: params.report.id,
    targetLabel: params.report.reason,
    reason: note,
  });
}
