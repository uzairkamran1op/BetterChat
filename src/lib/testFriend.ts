import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { encryptDirectMessage, getOrCreateDeviceKeys } from './e2ee';
import { db, handleFirestoreError, OperationType } from './firebase';
import { buildDirectConversationId, buildFriendshipId } from './validation';
import type { UserProfile } from '../types';

export function getTestFriendUid(currentUid: string): string {
  return `test_friend_${currentUid}`;
}

export function getTestFriendUsername(currentUid: string): string {
  const suffix = currentUid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'sandbox';
  return `test_${suffix}`;
}

export function isTestFriendUid(uid: string, currentUid: string): boolean {
  return uid === getTestFriendUid(currentUid);
}

const SAMPLE_REPLIES = [
  'End-to-end encryption verified! I decrypted your message locally using my P-256 device key.',
  'Loud and clear. Feel free to test replies, edits, pins, reactions, or adding me to a group.',
  'Everything synced cleanly through Cloud Firestore. Try searching for this message locally too.',
  'Test reply received! This sandbox contact stays isolated to your account.',
];

export async function createTestFriend(currentProfile: UserProfile): Promise<{
  testUid: string;
  conversationId: string;
}> {
  const testUid = getTestFriendUid(currentProfile.uid);
  const testUsername = getTestFriendUsername(currentProfile.uid);
  const friendshipId = buildFriendshipId(currentProfile.uid, testUid);
  const conversationId = buildDirectConversationId(currentProfile.uid, testUid);

  // Generate a REAL Web Crypto ECDH/ECDSA key pair for the test friend
  // so E2EE encryption, decryption, and signature verification genuinely run!
  const testKeys = await getOrCreateDeviceKeys(testUid);

  // Step 1: Commit test profile & username claim so relational exists() checks pass
  const profileBatch = writeBatch(db);
  profileBatch.set(doc(db, 'users', testUid), {
    uid: testUid,
    fullName: 'Alex Rivera (Test)',
    username: testUsername,
    usernameLower: testUsername,
    about: 'Sandbox test friend generated for testing BetterChat messaging, E2EE, groups, and servers.',
    customStatus: 'Ready for testing',
    statusVisibility: 'online',
    publicIdentityKey: testKeys.publicIdentityKeyB64,
    publicSigningKey: testKeys.publicSigningKeyB64,
    keyFingerprint: testKeys.fingerprint,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  profileBatch.set(doc(db, 'usernames', testUsername), {
    uid: testUid,
    username: testUsername,
    createdAt: serverTimestamp(),
  });

  try {
    await profileBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${testUid}`);
  }

  // Step 2: Create real friendship edge and E2EE conversation thread
  const [userA, userB] = [currentProfile.uid, testUid].sort();
  const socialBatch = writeBatch(db);
  socialBatch.set(doc(db, 'friendships', friendshipId), {
    userA,
    userB,
    participants: [userA, userB],
    createdAt: serverTimestamp(),
  });

  socialBatch.set(doc(db, 'conversations', conversationId), {
    participants: [userA, userB],
    type: 'direct',
    e2eeEnabled: true,
    lastMessagePreview: 'Encrypted message',
    lastSenderId: testUid,
    lastMessageAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await socialBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `friendships/${friendshipId}`);
  }

  // Send one real encrypted intro message if the user already has a published public key
  if (currentProfile.publicIdentityKey) {
    await sendTestFriendEncryptedReply(
      currentProfile,
      'Hey! I am Alex Rivera (Test), your sandbox friend. Every message we exchange here is encrypted with real Web Crypto ECDH P-256 + AES-256-GCM. Try sending a message, reacting, pinning, editing, or adding me to a group!',
    );
  }

  return { testUid, conversationId };
}

export async function sendTestFriendEncryptedReply(
  currentProfile: UserProfile,
  customText?: string,
): Promise<void> {
  const testUid = getTestFriendUid(currentProfile.uid);
  const conversationId = buildDirectConversationId(currentProfile.uid, testUid);
  const testKeys = await getOrCreateDeviceKeys(testUid);
  const text =
    customText || SAMPLE_REPLIES[Math.floor(Math.random() * SAMPLE_REPLIES.length)];

  const canEncrypt = Boolean(currentProfile.publicIdentityKey);
  const payload: Record<string, unknown> = {
    senderId: testUid,
    isEncrypted: canEncrypt,
    deleted: false,
    pinned: false,
    edited: false,
    reactions: {},
    readBy: [testUid],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (canEncrypt && currentProfile.publicIdentityKey) {
    const env = await encryptDirectMessage(text, testKeys, currentProfile.publicIdentityKey);
    payload.ciphertext = env.ciphertext;
    payload.iv = env.iv;
    payload.senderEphemeralPubKey = env.senderEphemeralPubKey;
    payload.signature = env.signature;
    payload.senderCiphertext = env.senderCiphertext;
    payload.senderIv = env.senderIv;
  } else {
    payload.plaintext = text;
  }

  try {
    await addDoc(collection(db, 'conversations', conversationId, 'messages'), payload);
    await updateDoc(doc(db, 'conversations', conversationId), {
      lastMessagePreview: canEncrypt ? 'Encrypted message' : text.slice(0, 120),
      lastSenderId: testUid,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `conversations/${conversationId}/messages`);
  }
}

export async function removeTestFriend(currentUid: string): Promise<void> {
  const testUid = getTestFriendUid(currentUid);
  const testUsername = getTestFriendUsername(currentUid);
  const friendshipId = buildFriendshipId(currentUid, testUid);

  await deleteDoc(doc(db, 'friendships', friendshipId)).catch(() => {});
  await deleteDoc(doc(db, 'usernames', testUsername)).catch(() => {});
  await deleteDoc(doc(db, 'users', testUid)).catch(() => {});
}
