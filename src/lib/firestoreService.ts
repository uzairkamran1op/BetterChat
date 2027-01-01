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
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  buildEnvelopeFingerprint,
  encryptAttachmentBytes,
  encryptDirectMessage,
  setCachedDecryptedMessage,
  type StoredDeviceKeyBundle,
} from './e2ee';
import { db, handleFirestoreError, OperationType, storage } from './firebase';
import {
  buildDirectConversationId,
  buildFriendRequestId,
  buildFriendshipId,
  generateInviteCode,
  validateUploadFile,
} from './validation';
import type {
  AppNotification,
  Channel,
  MessageAttachment,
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

export async function uploadAttachment(
  pathPrefix: string,
  file: File,
  encrypt: boolean,
): Promise<MessageAttachment> {
  const validationErr = validateUploadFile(file);
  if (validationErr) throw new Error(validationErr);

  const safeName = file.name.replace(/[^a-zA-Z0-9._\-]/g, '_').slice(0, 80);
  const fullPath = `${pathPrefix}/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, fullPath);

  if (encrypt) {
    const buf = await file.arrayBuffer();
    const { encryptedBlob, ivB64, keyB64 } = await encryptAttachmentBytes(buf);
    await uploadBytes(storageRef, encryptedBlob);
    const url = await getDownloadURL(storageRef);
    return {
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      url,
      encrypted: true,
      iv: ivB64,
      keyEnvelope: keyB64,
    };
  }

  await uploadBytes(storageRef, file);
  const url = await getDownloadURL(storageRef);
  return {
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    url,
    encrypted: false,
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
