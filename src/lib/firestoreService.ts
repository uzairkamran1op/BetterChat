import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  increment,
} from 'firebase/firestore';
import {
  buildEnvelopeFingerprint,
  decryptAttachmentBytes,
  encryptAttachmentBytes,
  encryptDirectMessage,
  setCachedDecryptedMessage,
  unwrapAttachmentKeyEnvelope,
  wrapAttachmentKeyEnvelope,
  type StoredDeviceKeyBundle,
} from './e2ee';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  ALTARE_MEDIA_PREFIX,
  deleteAltareObject,
  fetchAltareBytes,
  requestPresignedDownloadUrl,
  uploadToAltareViaBackend,
} from './storageApi';
import {
  buildDirectConversationId,
  buildFriendRequestId,
  buildFriendshipId,
  classifyAttachmentCategory,
  generateInviteCode,
  resolveFileMimeType,
  validateUploadFile,
  type AttachmentCategory,
} from './validation';
import type {
  AppNotification,
  Channel,
  MessageAttachment,
  MessageAttachmentKeyEnvelope,
  UserProfile,
} from '../types';

// In-memory profile cache to prevent redundant Firestore reads
const profileCache = new Map<string, UserProfile>();

export async function fetchUserProfile(uid: string, forceRefresh = false): Promise<UserProfile | null> {
  if (!uid) return null;
  if (!forceRefresh && profileCache.has(uid)) {
    return profileCache.get(uid)!;
  }
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as UserProfile;
    profileCache.set(uid, data);
    return data;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }
}

export async function fetchMultipleProfiles(uids: string[]): Promise<Record<string, UserProfile>> {
  const unique = Array.from(new Set(uids.filter(Boolean)));
  const results: Record<string, UserProfile> = {};
  await Promise.all(
    unique.map(async (uid) => {
      try {
        const p = await fetchUserProfile(uid);
        if (p) results[uid] = p;
      } catch {
        // skip inaccessible profile
      }
    }),
  );
  return results;
}

export async function searchUsersByUsername(term: string, excludeUid?: string): Promise<UserProfile[]> {
  const clean = term.trim().toLowerCase().replace(/^@/, '');
  if (clean.length < 2) return [];
  try {
    const foundMap = new Map<string, UserProfile>();

    // Exact match fast path via atomic username registry
    const exactSnap = await getDoc(doc(db, 'usernames', clean));
    if (exactSnap.exists()) {
      const exactUid = exactSnap.data().uid as string;
      if (exactUid && exactUid !== excludeUid) {
        const p = await fetchUserProfile(exactUid);
        if (p) foundMap.set(p.uid, p);
      }
    }

    // Bounded prefix search across public user directory (limit 15 <= rule max 20)
    const q = query(
      collection(db, 'users'),
      where('usernameLower', '>=', clean),
      where('usernameLower', '<=', `${clean}\uf8ff`),
      limit(15),
    );
    const snap = await getDocs(q);
    snap.docs.forEach((d) => {
      const p = d.data() as UserProfile;
      profileCache.set(p.uid, p);
      if (p.uid !== excludeUid) {
        foundMap.set(p.uid, p);
      }
    });

    return Array.from(foundMap.values());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function createNotification(payload: {
  recipientUid: string;
  actorUid: string;
  type: AppNotification['type'];
  title: string;
  body?: string;
  targetId?: string;
}): Promise<void> {
  if (payload.recipientUid === payload.actorUid) return;
  try {
    await addDoc(collection(db, 'notifications'), {
      recipientUid: payload.recipientUid,
      actorUid: payload.actorUid,
      type: payload.type,
      title: payload.title.slice(0, 120),
      body: (payload.body || '').slice(0, 300),
      targetId: payload.targetId || '',
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking notification write
  }
}

export async function sendFriendRequest(fromProfile: UserProfile, toUid: string, note = ''): Promise<void> {
  if (fromProfile.uid === toUid) throw new Error('You cannot add yourself as a friend.');
  const reqId = buildFriendRequestId(fromProfile.uid, toUid);
  const reverseId = buildFriendRequestId(toUid, fromProfile.uid);
  const friendshipId = buildFriendshipId(fromProfile.uid, toUid);

  let existingFr;
  let existingReq;
  let existingRev;
  try {
    [existingFr, existingReq, existingRev] = await Promise.all([
      getDoc(doc(db, 'friendships', friendshipId)),
      getDoc(doc(db, 'friendRequests', reqId)),
      getDoc(doc(db, 'friendRequests', reverseId)),
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `friendRequests/${reqId}`);
  }

  if (existingFr.exists()) throw new Error('You are already friends with this user.');
  if (existingReq.exists() && existingReq.data().status === 'pending') {
    throw new Error('Friend request already sent.');
  }
  if (existingRev.exists() && existingRev.data().status === 'pending') {
    throw new Error('This user already sent you a friend request. Check incoming requests.');
  }

  try {
    if (existingReq.exists()) {
      await updateDoc(doc(db, 'friendRequests', reqId), {
        status: 'pending',
        note: note.trim().slice(0, 160),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'friendRequests', reqId), {
        fromUid: fromProfile.uid,
        toUid,
        status: 'pending',
        note: note.trim().slice(0, 160),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `friendRequests/${reqId}`);
  }

  await createNotification({
    recipientUid: toUid,
    actorUid: fromProfile.uid,
    type: 'friend_request',
    title: `${fromProfile.fullName} sent a friend request`,
    body: `@${fromProfile.username}`,
    targetId: reqId,
  });
}

export async function acceptFriendRequest(
  requestId: string,
  fromUid: string,
  accepter: UserProfile,
): Promise<void> {
  const [userA, userB] = [fromUid, accepter.uid].sort();
  const friendshipId = buildFriendshipId(userA, userB);

  const batch = writeBatch(db);
  batch.update(doc(db, 'friendRequests', requestId), {
    status: 'accepted',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'friendships', friendshipId), {
    userA,
    userB,
    participants: [userA, userB],
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `friendRequests/${requestId}`);
  }

  await createNotification({
    recipientUid: fromUid,
    actorUid: accepter.uid,
    type: 'friend_accepted',
    title: `${accepter.fullName} accepted your friend request`,
    body: `You can now send encrypted messages to @${accepter.username}.`,
    targetId: friendshipId,
  });
}

export async function updateFriendRequestStatus(
  requestId: string,
  status: 'declined' | 'cancelled',
): Promise<void> {
  try {
    await updateDoc(doc(db, 'friendRequests', requestId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `friendRequests/${requestId}`);
  }
}

export async function removeFriend(uidA: string, uidB: string): Promise<void> {
  const id = buildFriendshipId(uidA, uidB);
  try {
    await deleteDoc(doc(db, 'friendships', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `friendships/${id}`);
  }
}

export async function ensureDirectConversation(uidA: string, uidB: string): Promise<string> {
  const convId = buildDirectConversationId(uidA, uidB);
  const convRef = doc(db, 'conversations', convId);
  try {
    const snap = await getDoc(convRef);
    if (!snap.exists()) {
      const participants = [uidA, uidB].sort();
      await setDoc(convRef, {
        participants,
        type: 'direct',
        e2eeEnabled: true,
        lastMessagePreview: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return convId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `conversations/${convId}`);
  }
}

export function createDirectMessageId(conversationId: string): string {
  return doc(collection(db, 'conversations', conversationId, 'messages')).id;
}

export async function sendDirectMessageEncrypted(params: {
  conversationId: string;
  senderProfile: UserProfile;
  recipientProfile: UserProfile;
  text: string;
  senderKeys: StoredDeviceKeyBundle | null;
  e2eeEnabled: boolean;
  replyToId?: string;
  attachment?: MessageAttachment;
  messageId?: string;
}): Promise<string | undefined> {
  const {
    conversationId,
    senderProfile,
    recipientProfile,
    text,
    senderKeys,
    e2eeEnabled,
    replyToId,
    attachment,
    messageId,
  } = params;

  const trimmed = text.trim();
  if (!trimmed && !attachment) return undefined;

  const msgRef = messageId
    ? doc(db, 'conversations', conversationId, 'messages', messageId)
    : doc(collection(db, 'conversations', conversationId, 'messages'));

  const canEncrypt = Boolean(e2eeEnabled && senderKeys && recipientProfile.publicIdentityKey);
  const messagePayload: Record<string, unknown> = {
    senderId: senderProfile.uid,
    isEncrypted: canEncrypt,
    deleted: false,
    pinned: false,
    edited: false,
    reactions: {},
    readBy: [senderProfile.uid],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (replyToId) messagePayload.replyToId = replyToId;
  if (attachment) messagePayload.attachment = attachment;

  const plainForCache = trimmed || (attachment ? `[Attachment: ${attachment.name}]` : '');

  if (canEncrypt && senderKeys && recipientProfile.publicIdentityKey) {
    const envelope = await encryptDirectMessage(
      plainForCache,
      senderKeys,
      recipientProfile.publicIdentityKey,
    );
    messagePayload.ciphertext = envelope.ciphertext;
    messagePayload.iv = envelope.iv;
    messagePayload.senderEphemeralPubKey = envelope.senderEphemeralPubKey;
    messagePayload.signature = envelope.signature;
    messagePayload.senderCiphertext = envelope.senderCiphertext;
    messagePayload.senderIv = envelope.senderIv;

    // Pre-seed sender's in-memory session cache BEFORE Firestore snapshot arrives
    // so the message renders instantaneously without a "Decrypting…" flash.
    const fp = buildEnvelopeFingerprint({
      isEncrypted: true,
      deleted: false,
      ...envelope,
    });
    setCachedDecryptedMessage(msgRef.id, fp, {
      text: plainForCache,
      signatureValid: true,
      failed: false,
    });
  } else {
    messagePayload.plaintext = trimmed.slice(0, 4000);
    const fp = buildEnvelopeFingerprint({
      isEncrypted: false,
      deleted: false,
      plaintext: trimmed.slice(0, 4000),
    });
    setCachedDecryptedMessage(msgRef.id, fp, {
      text: trimmed.slice(0, 4000),
      signatureValid: false,
      failed: false,
    });
  }

  try {
    // Single atomic batch cuts write latency in half compared to sequential addDoc + updateDoc
    const batch = writeBatch(db);
    batch.set(msgRef, messagePayload);
    batch.update(doc(db, 'conversations', conversationId), {
      lastMessagePreview: canEncrypt ? 'Encrypted message' : (trimmed || attachment?.name || '').slice(0, 120),
      lastSenderId: senderProfile.uid,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `conversations/${conversationId}/messages`);
  }

  // Fire-and-forget notification so sender promise resolves immediately after batch commit
  void createNotification({
    recipientUid: recipientProfile.uid,
    actorUid: senderProfile.uid,
    type: 'message',
    title: senderProfile.fullName,
    body: canEncrypt ? 'Sent an encrypted message' : trimmed.slice(0, 120),
    targetId: conversationId,
  });

  return msgRef.id;
}

export interface UploadProgressState {
  phase: 'encrypting' | 'uploading' | 'finalizing';
  bytesTransferred: number;
  totalBytes: number;
  percent: number;
}

export interface UploadAttachmentParams {
  scope: 'dm' | 'group' | 'server';
  targetId: string;
  file: File;
  encrypt: boolean;
  durationSec?: number;
  senderKeys?: StoredDeviceKeyBundle | null;
  recipientPublicIdentityKey?: string;
  /** Map of memberUid -> publicIdentityKeyB64 for E2EE group attachments */
  groupRecipientKeys?: Record<string, string>;
  onProgress?: (progress: UploadProgressState) => void;
  onTaskCreated?: (cancel: () => void) => void;
}

export async function uploadProfileMedia(
  uid: string,
  file: File,
  kind: 'avatar' | 'banner',
  onProgress?: (percent: number) => void,
): Promise<string> {
  const validationErr = validateUploadFile(file, { scope: 'profile', imagesOnly: true });
  if (validationErr) throw new Error(validationErr);

  const mime = resolveFileMimeType(file);
  const extMatch = file.name.toLowerCase().match(/\.[a-z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '.png';

  const res = await uploadToAltareViaBackend({
    scope: 'profile',
    targetId: uid,
    blob: file,
    contentType: mime,
    encrypted: false,
    fileExt: ext,
    onProgress: (bytesTransferred, totalBytes) => {
      if (totalBytes > 0) {
        onProgress?.(Math.min(99, Math.round((bytesTransferred / totalBytes) * 100)));
      }
    },
  });

  if (!res?.storageKey) {
    throw new Error(`Uploaded ${kind} did not return a valid storage key.`);
  }

  onProgress?.(100);

  // Store private key pointer so Avatar/BannerImage resolve short-lived presigned URLs
  return `${ALTARE_MEDIA_PREFIX}${res.storageKey}`;
}

export async function uploadAttachment(params: UploadAttachmentParams): Promise<MessageAttachment> {
  const {
    scope,
    targetId,
    file,
    encrypt,
    durationSec,
    senderKeys,
    recipientPublicIdentityKey,
    groupRecipientKeys,
    onProgress,
    onTaskCreated,
  } = params;

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in to your account before uploading attachments.');
  }
  if (!user.emailVerified) {
    throw new Error('Verify your email address before uploading attachments.');
  }

  const validationErr = validateUploadFile(file, { scope });
  if (validationErr) throw new Error(validationErr);

  const resolvedMime = resolveFileMimeType(file);
  const category = classifyAttachmentCategory(resolvedMime, file.name);
  const extMatch = file.name.toLowerCase().match(/\.[a-z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '.bin';

  if (scope === 'dm') {
    if (!encrypt || !senderKeys || !recipientPublicIdentityKey) {
      throw new Error(
        'Cannot upload private DM attachment: both devices must have active E2EE identity keys.',
      );
    }

    onProgress?.({
      phase: 'encrypting',
      bytesTransferred: 0,
      totalBytes: file.size,
      percent: 0,
    });

    const buf = await file.arrayBuffer();
    const { encryptedBlob, ivB64, keyB64 } = await encryptAttachmentBytes(buf);
    const wrappedEnvelope = await wrapAttachmentKeyEnvelope(
      {
        v: 1,
        keyB64,
        ivB64,
        name: file.name,
        mimeType: resolvedMime,
        size: file.size,
        category,
      },
      senderKeys,
      recipientPublicIdentityKey,
    );

    const res = await uploadToAltareViaBackend({
      scope: 'dm',
      targetId,
      blob: encryptedBlob,
      contentType: 'application/octet-stream',
      encrypted: true,
      fileExt: '.enc',
      onProgress: (bytesTransferred, totalBytes) => {
        const percent = totalBytes > 0 ? Math.min(99, Math.round((bytesTransferred / totalBytes) * 100)) : 0;
        onProgress?.({
          phase: 'uploading',
          bytesTransferred,
          totalBytes,
          percent,
        });
      },
      onTaskCreated,
    });

    onProgress?.({
      phase: 'finalizing',
      bytesTransferred: encryptedBlob.size,
      totalBytes: encryptedBlob.size,
      percent: 100,
    });

    const result: MessageAttachment = {
      // Keep original filename & MIME sealed inside E2EE keyEnvelope
      name: category === 'audio' ? 'Encrypted voice message' : `Encrypted ${category}`,
      mimeType: 'application/octet-stream',
      size: file.size,
      category,
      provider: 'altare-s3',
      storageKey: res.storageKey,
      encrypted: true,
      keyEnvelope: wrappedEnvelope,
    };
    if (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0) {
      result.durationSec = Math.round(durationSec);
    }
    return result;
  }

  // Group E2EE attachment (e.g., encrypted voice messages): wrap AES key per member
  if (scope === 'group' && encrypt) {
    if (!senderKeys || !groupRecipientKeys || Object.keys(groupRecipientKeys).length === 0) {
      throw new Error(
        'Cannot encrypt group voice message: member device keys are missing.',
      );
    }

    onProgress?.({
      phase: 'encrypting',
      bytesTransferred: 0,
      totalBytes: file.size,
      percent: 0,
    });

    const buf = await file.arrayBuffer();
    const { encryptedBlob, ivB64, keyB64 } = await encryptAttachmentBytes(buf);
    const keyEnvelopes: Record<string, MessageAttachmentKeyEnvelope> = {};
    const payload = {
      v: 1 as const,
      keyB64,
      ivB64,
      name: file.name,
      mimeType: resolvedMime,
      size: file.size,
      category,
    };

    const entries = Object.entries(groupRecipientKeys).filter(([, pub]) => Boolean(pub));
    if (!entries.some(([uid]) => uid === user.uid)) {
      entries.push([user.uid, senderKeys.publicIdentityKeyB64]);
    }
    for (const [memberUid, pubKeyB64] of entries) {
      keyEnvelopes[memberUid] = await wrapAttachmentKeyEnvelope(payload, senderKeys, pubKeyB64);
    }

    const res = await uploadToAltareViaBackend({
      scope: 'group',
      targetId,
      blob: encryptedBlob,
      contentType: 'application/octet-stream',
      encrypted: true,
      fileExt: '.enc',
      onProgress: (bytesTransferred, totalBytes) => {
        const percent = totalBytes > 0 ? Math.min(99, Math.round((bytesTransferred / totalBytes) * 100)) : 0;
        onProgress?.({
          phase: 'uploading',
          bytesTransferred,
          totalBytes,
          percent,
        });
      },
      onTaskCreated,
    });

    onProgress?.({
      phase: 'finalizing',
      bytesTransferred: encryptedBlob.size,
      totalBytes: encryptedBlob.size,
      percent: 100,
    });

    const result: MessageAttachment = {
      name: category === 'audio' ? 'Encrypted voice message' : `Encrypted ${category}`,
      mimeType: 'application/octet-stream',
      size: file.size,
      category,
      provider: 'altare-s3',
      storageKey: res.storageKey,
      encrypted: true,
      keyEnvelopes,
    };
    if (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0) {
      result.durationSec = Math.round(durationSec);
    }
    return result;
  }

  const res = await uploadToAltareViaBackend({
    scope,
    targetId,
    blob: file,
    contentType: resolvedMime,
    encrypted: false,
    fileExt: ext,
    onProgress: (bytesTransferred, totalBytes) => {
      const percent = totalBytes > 0 ? Math.min(99, Math.round((bytesTransferred / totalBytes) * 100)) : 0;
      onProgress?.({
        phase: 'uploading',
        bytesTransferred,
        totalBytes,
        percent,
      });
    },
    onTaskCreated,
  });

  onProgress?.({
    phase: 'finalizing',
    bytesTransferred: file.size,
    totalBytes: file.size,
    percent: 100,
  });

  const result: MessageAttachment = {
    name: file.name,
    mimeType: resolvedMime,
    size: file.size,
    category,
    provider: 'altare-s3',
    storageKey: res.storageKey,
    encrypted: false,
  };
  if (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0) {
    result.durationSec = Math.round(durationSec);
  }
  return result;
}

export async function resolveAttachmentPresignedUrl(attachment: MessageAttachment): Promise<string | null> {
  if (attachment.storageKey) {
    return requestPresignedDownloadUrl(attachment.storageKey);
  }
  return attachment.url || null;
}

export async function deleteMessageAttachmentObject(attachment?: MessageAttachment): Promise<void> {
  if (!attachment?.storageKey) return;
  try {
    await deleteAltareObject(attachment.storageKey);
  } catch {
    // Non-blocking cleanup for already-deleted or permission-restricted S3 objects
  }
}

export interface DecryptedAttachmentResult {
  blob: Blob;
  name: string;
  mimeType: string;
  size: number;
  category: AttachmentCategory;
  signatureValid: boolean;
}

export async function unwrapAttachmentMetadata(
  attachment: MessageAttachment,
  senderId: string,
  currentUid: string,
  myBundle: StoredDeviceKeyBundle | null,
  senderPublicSigningKeyB64?: string,
): Promise<{
  name: string;
  mimeType: string;
  size: number;
  category: AttachmentCategory;
  keyB64?: string;
  ivB64?: string;
  signatureValid: boolean;
  locked: boolean;
}> {
  if (!attachment.encrypted) {
    return {
      name: attachment.name,
      mimeType: attachment.mimeType || 'application/octet-stream',
      size: attachment.size,
      category: attachment.category || classifyAttachmentCategory(attachment.mimeType || '', attachment.name),
      signatureValid: true,
      locked: false,
    };
  }

  // Modern ECDH-wrapped keyEnvelope object (DM) or per-member keyEnvelopes map (Group E2EE)
  const resolvedEnvelope =
    attachment.keyEnvelope && typeof attachment.keyEnvelope === 'object'
      ? (attachment.keyEnvelope as MessageAttachmentKeyEnvelope)
      : attachment.keyEnvelopes && typeof attachment.keyEnvelopes === 'object'
        ? attachment.keyEnvelopes[currentUid] ||
          (senderId === currentUid ? attachment.keyEnvelopes[senderId] : undefined)
        : undefined;

  if (resolvedEnvelope && myBundle) {
    const unwrapped = await unwrapAttachmentKeyEnvelope(
      resolvedEnvelope,
      senderId,
      currentUid,
      myBundle,
      senderPublicSigningKeyB64,
    );
    if (unwrapped) {
      return {
        name: unwrapped.payload.name,
        mimeType: unwrapped.payload.mimeType,
        size: unwrapped.payload.size || attachment.size,
        category: unwrapped.payload.category,
        keyB64: unwrapped.payload.keyB64,
        ivB64: unwrapped.payload.ivB64,
        signatureValid: unwrapped.signatureValid,
        locked: false,
      };
    }
    return {
      name: attachment.name,
      mimeType: attachment.mimeType,
      size: attachment.size,
      category: attachment.category || 'document',
      signatureValid: false,
      locked: true,
    };
  }

  // Backwards compatibility for legacy attachments with inline string keyEnvelope + iv
  if (typeof attachment.keyEnvelope === 'string' && attachment.iv) {
    return {
      name: attachment.name,
      mimeType: attachment.mimeType || 'application/octet-stream',
      size: attachment.size,
      category: attachment.category || classifyAttachmentCategory(attachment.mimeType || '', attachment.name),
      keyB64: attachment.keyEnvelope,
      ivB64: attachment.iv,
      signatureValid: false,
      locked: false,
    };
  }

  return {
    name: attachment.name,
    mimeType: attachment.mimeType,
    size: attachment.size,
    category: attachment.category || 'document',
    signatureValid: false,
    locked: true,
  };
}

export async function fetchAndDecryptAttachment(
  attachment: MessageAttachment,
  senderId: string,
  currentUid: string,
  myBundle: StoredDeviceKeyBundle | null,
  senderPublicSigningKeyB64?: string,
): Promise<DecryptedAttachmentResult> {
  const meta = await unwrapAttachmentMetadata(
    attachment,
    senderId,
    currentUid,
    myBundle,
    senderPublicSigningKeyB64,
  );

  if (meta.locked || (attachment.encrypted && (!meta.keyB64 || !meta.ivB64))) {
    throw new Error('Could not decrypt attachment key on this device.');
  }

  let rawBuf: ArrayBuffer;
  if (attachment.storageKey) {
    rawBuf = await fetchAltareBytes(attachment.storageKey);
  } else if (attachment.url) {
    const res = await fetch(attachment.url);
    if (!res.ok) {
      throw new Error(`Failed to fetch legacy attachment from Firebase Storage (HTTP ${res.status}).`);
    }
    rawBuf = await res.arrayBuffer();
  } else {
    throw new Error('Attachment has neither a storageKey nor a download URL.');
  }

  if (attachment.encrypted && meta.keyB64 && meta.ivB64) {
    const plainBuf = await decryptAttachmentBytes(rawBuf, meta.keyB64, meta.ivB64);
    return {
      blob: new Blob([plainBuf], { type: meta.mimeType }),
      name: meta.name,
      mimeType: meta.mimeType,
      size: meta.size,
      category: meta.category,
      signatureValid: meta.signatureValid,
    };
  }

  return {
    blob: new Blob([rawBuf], { type: meta.mimeType }),
    name: meta.name,
    mimeType: meta.mimeType,
    size: meta.size,
    category: meta.category,
    signatureValid: true,
  };
}

// --- Group Chat Helpers ---
export async function createGroup(params: {
  name: string;
  description: string;
  owner: UserProfile;
  memberUids: string[];
}): Promise<string> {
  const groupRef = doc(collection(db, 'groups'));
  const groupId = groupRef.id;
  const uniqueMembers = Array.from(new Set(params.memberUids.filter((u) => u && u !== params.owner.uid)));

  const batch = writeBatch(db);
  batch.set(groupRef, {
    name: params.name.trim().slice(0, 80),
    description: params.description.trim().slice(0, 300),
    ownerId: params.owner.uid,
    memberCount: uniqueMembers.length + 1,
    lastMessagePreview: 'Group created',
    lastSenderId: params.owner.uid,
    lastMessageAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'groups', groupId, 'members', params.owner.uid), {
    uid: params.owner.uid,
    role: 'owner',
    joinedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `groups/${groupId}`);
  }

  // Add invited friends after owner membership exists
  for (const uid of uniqueMembers) {
    try {
      await setDoc(doc(db, 'groups', groupId, 'members', uid), {
        uid,
        role: 'member',
        joinedAt: serverTimestamp(),
      });
      await createNotification({
        recipientUid: uid,
        actorUid: params.owner.uid,
        type: 'group_invite',
        title: `Added to ${params.name}`,
        body: `${params.owner.fullName} invited you to a group chat.`,
        targetId: groupId,
      });
    } catch {
      // continue adding remaining members
    }
  }

  return groupId;
}

// --- Server / Community Helpers ---
export async function createServer(params: {
  name: string;
  description: string;
  isPublic: boolean;
  owner: UserProfile;
}): Promise<{ serverId: string; inviteCode: string }> {
  const serverRef = doc(collection(db, 'servers'));
  const serverId = serverRef.id;
  const inviteCode = generateInviteCode();

  const batch = writeBatch(db);
  batch.set(serverRef, {
    name: params.name.trim().slice(0, 80),
    description: params.description.trim().slice(0, 400),
    ownerId: params.owner.uid,
    inviteCode,
    isPublic: params.isPublic,
    memberCount: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'servers', serverId, 'members', params.owner.uid), {
    uid: params.owner.uid,
    role: 'owner',
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'serverInvites', inviteCode), {
    serverId,
    serverName: params.name.trim().slice(0, 80),
    createdBy: params.owner.uid,
    createdAt: serverTimestamp(),
  });

  const starterChannels: Array<Omit<Channel, 'id' | 'createdAt'>> = [
    { name: 'announcements', type: 'announcement', category: 'Information', topic: 'Official updates and announcements.', order: 0 },
    { name: 'general', type: 'text', category: 'Text Channels', topic: 'General conversation for members.', order: 1 },
    { name: 'lounge', type: 'voice', category: 'Voice Channels', topic: 'Drop in for voice conversations.', order: 2 },
  ];

  starterChannels.forEach((ch) => {
    const chRef = doc(collection(db, 'servers', serverId, 'channels'));
    batch.set(chRef, { ...ch, createdAt: serverTimestamp() });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `servers/${serverId}`);
  }

  return { serverId, inviteCode };
}

export async function joinServerByInvite(inviteCode: string, uid: string): Promise<string> {
  const cleanCode = inviteCode.trim().toUpperCase();
  const invSnap = await getDoc(doc(db, 'serverInvites', cleanCode));
  if (!invSnap.exists()) {
    throw new Error('Invite code not found. Double-check and try again.');
  }
  const serverId = invSnap.data().serverId as string;
  const memberRef = doc(db, 'servers', serverId, 'members', uid);
  const existing = await getDoc(memberRef);
  if (!existing.exists()) {
    await setDoc(memberRef, {
      uid,
      role: 'member',
      joinedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'servers', serverId), {
      memberCount: increment(1),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
  return serverId;
}

export async function joinPublicServer(serverId: string, uid: string): Promise<void> {
  const memberRef = doc(db, 'servers', serverId, 'members', uid);
  const existing = await getDoc(memberRef);
  if (existing.exists()) return;
  await setDoc(memberRef, {
    uid,
    role: 'member',
    joinedAt: serverTimestamp(),
  });
}

export async function createServerChannel(
  serverId: string,
  payload: { name: string; type: Channel['type']; category: string; topic: string },
): Promise<void> {
  try {
    const existing = await getDocs(query(collection(db, 'servers', serverId, 'channels'), orderBy('order', 'desc'), limit(1)));
    const nextOrder = existing.empty ? 0 : ((existing.docs[0].data().order as number) || 0) + 1;
    await addDoc(collection(db, 'servers', serverId, 'channels'), {
      name: payload.name.trim().toLowerCase().replace(/\s+/g, '-').slice(0, 50),
      type: payload.type,
      category: payload.category.trim().slice(0, 50) || 'Text Channels',
      topic: payload.topic.trim().slice(0, 200),
      order: nextOrder,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `servers/${serverId}/channels`);
  }
}
