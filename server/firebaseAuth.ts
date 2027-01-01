import fs from 'node:fs';
import path from 'node:path';
import { createRemoteJWKSet, jwtVerify } from 'jose';

interface FirebasePublicConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebasePublicConfig;

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
);

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  idToken: string;
}

export async function verifyFirebaseBearerToken(
  authHeader: string | undefined,
): Promise<VerifiedFirebaseUser> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    const err = new Error('Missing or malformed Authorization Bearer token.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) {
    const err = new Error('Invalid Firebase ID token.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }

  try {
    const { payload } = await jwtVerify(idToken, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${firebaseConfig.projectId}`,
      audience: firebaseConfig.projectId,
    });

    const uid = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    if (!uid || !/^[a-zA-Z0-9_\-]{1,128}$/.test(uid)) {
      throw new Error('Token subject (uid) missing or malformed.');
    }

    return {
      uid,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      emailVerified: payload.email_verified === true,
      idToken,
    };
  } catch (error) {
    const err = new Error(
      `Firebase ID token verification failed: ${error instanceof Error ? error.message : 'invalid token'}`,
    ) as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }
}

interface FirestoreFieldValue {
  stringValue?: string;
  arrayValue?: { values?: FirestoreFieldValue[] };
}

interface FirestoreDocumentResponse {
  fields?: Record<string, FirestoreFieldValue>;
}

async function fetchFirestoreDocument(
  docPath: string,
  idToken: string,
): Promise<{ exists: boolean; denied: boolean; fields?: Record<string, FirestoreFieldValue> }> {
  const encodedPath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents/${encodedPath}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(8000),
  });

  if (res.status === 404) {
    return { exists: false, denied: false };
  }
  if (res.status === 401 || res.status === 403) {
    return { exists: false, denied: true };
  }
  if (!res.ok) {
    throw new Error(`Firestore authorization check returned HTTP ${res.status}.`);
  }

  const json = (await res.json()) as FirestoreDocumentResponse;
  return { exists: true, denied: false, fields: json.fields || {} };
}

const VALID_SEG = /^[a-zA-Z0-9_\-]{1,128}$/;
const VALID_FILE = /^[a-zA-Z0-9._\-]{1,160}$/;

export type StorageOperationType = 'upload' | 'download' | 'delete';
export type StorageScope = 'dm' | 'group' | 'server' | 'profile';

export interface ParsedStorageKey {
  scope: StorageScope;
  targetId: string; // conversationId, groupId, serverId, or ownerUid
  senderUid: string;
  fileId: string;
}

export function parseAndValidateStorageKey(rawKey: string): ParsedStorageKey | null {
  if (!rawKey || rawKey.includes('..') || rawKey.startsWith('/') || rawKey.includes('\\')) {
    return null;
  }
  const parts = rawKey.split('/');
  if (parts[0] === 'dm' && parts.length === 4) {
    const [, targetId, senderUid, fileId] = parts;
    if (!targetId.startsWith('dm_') || !VALID_SEG.test(targetId) || !VALID_SEG.test(senderUid) || !VALID_FILE.test(fileId)) {
      return null;
    }
    return { scope: 'dm', targetId, senderUid, fileId };
  }
  if (parts[0] === 'groups' && parts.length === 4) {
    const [, targetId, senderUid, fileId] = parts;
    if (!VALID_SEG.test(targetId) || !VALID_SEG.test(senderUid) || !VALID_FILE.test(fileId)) {
      return null;
    }
    return { scope: 'group', targetId, senderUid, fileId };
  }
  if (parts[0] === 'servers' && parts.length === 4) {
    const [, targetId, senderUid, fileId] = parts;
    if (!VALID_SEG.test(targetId) || !VALID_SEG.test(senderUid) || !VALID_FILE.test(fileId)) {
      return null;
    }
    return { scope: 'server', targetId, senderUid, fileId };
  }
  if (parts[0] === 'users' && parts.length === 3) {
    const [, ownerUid, fileId] = parts;
    if (!VALID_SEG.test(ownerUid) || !VALID_FILE.test(fileId)) {
      return null;
    }
    return { scope: 'profile', targetId: ownerUid, senderUid: ownerUid, fileId };
  }
  return null;
}

function forbidden(message: string): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = 403;
  return err;
}

export async function authorizeStorageAccess(params: {
  user: VerifiedFirebaseUser;
  operation: StorageOperationType;
  scope: StorageScope;
  targetId: string;
  senderUid: string;
}): Promise<void> {
  const { user, operation, scope, targetId, senderUid } = params;

  if (scope === 'profile') {
    if ((operation === 'upload' || operation === 'delete') && senderUid !== user.uid) {
      throw forbidden('You can only modify your own profile media.');
    }
    // Any authenticated BetterChat user can download profile avatars/banners
    return;
  }

  if (!user.emailVerified) {
    throw forbidden('Verify your email address before accessing chat attachments.');
  }

  if (operation === 'upload' && senderUid !== user.uid) {
    throw forbidden('Sender UID mismatch.');
  }

  if (scope === 'dm') {
    const convDoc = await fetchFirestoreDocument(`conversations/${targetId}`, user.idToken);
    if (convDoc.denied || !convDoc.exists) {
      throw forbidden('You are not a participant in this conversation.');
    }
    const participants = (convDoc.fields?.participants?.arrayValue?.values || [])
      .map((v) => v.stringValue || '')
      .filter(Boolean);
    if (!participants.includes(user.uid)) {
      throw forbidden('Conversation membership check failed.');
    }
    if (operation === 'delete' && senderUid !== user.uid) {
      throw forbidden('Only the sender can delete this encrypted attachment.');
    }
    return;
  }

  if (scope === 'group') {
    const memberDoc = await fetchFirestoreDocument(`groups/${targetId}/members/${user.uid}`, user.idToken);
    if (memberDoc.denied || !memberDoc.exists) {
      throw forbidden('You are not a member of this group.');
    }
    if (operation === 'delete' && senderUid !== user.uid) {
      const role = memberDoc.fields?.role?.stringValue || 'member';
      if (role !== 'owner' && role !== 'admin') {
        throw forbidden('Only the uploader or a group admin can delete this attachment.');
      }
    }
    return;
  }

  if (scope === 'server') {
    const memberDoc = await fetchFirestoreDocument(`servers/${targetId}/members/${user.uid}`, user.idToken);
    if (memberDoc.denied || !memberDoc.exists) {
      throw forbidden('You are not a member of this server.');
    }
    if (operation === 'delete' && senderUid !== user.uid) {
      const role = memberDoc.fields?.role?.stringValue || 'member';
      if (role !== 'owner' && role !== 'admin' && role !== 'moderator') {
        throw forbidden('Only the uploader or server staff can delete this attachment.');
      }
    }
    return;
  }

  throw forbidden('Unsupported storage scope.');
}
