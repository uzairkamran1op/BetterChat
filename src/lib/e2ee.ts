/**
 * BetterChat Client-Side End-to-End Encryption (Web Crypto API)
 *
 * Uses standard audited browser cryptographic primitives only:
 * - ECDH (P-256) identity + ephemeral per-message key agreement
 * - HKDF (SHA-256) session key derivation
 * - AES-256-GCM authenticated encryption
 * - ECDSA (P-256, SHA-256) message signature verification
 * - Private keys are generated NON-EXTRACTABLE and persisted strictly in IndexedDB.
 *
 * Private keys NEVER leave the client device and are NEVER uploaded to Firestore.
 */

const DB_NAME = 'betterchat-e2ee-keystore';
const DB_VERSION = 1;
const STORE_NAME = 'keys';

export interface StoredDeviceKeyBundle {
  deviceId: string;
  identityKeyPair: CryptoKeyPair; // ECDH P-256 (private non-extractable)
  signingKeyPair: CryptoKeyPair; // ECDSA P-256 (private non-extractable)
  publicIdentityKeyB64: string;
  publicSigningKeyB64: string;
  fingerprint: string;
}

export interface EncryptedEnvelope {
  ciphertext: string;
  iv: string;
  senderEphemeralPubKey: string;
  signature: string;
  senderCiphertext: string;
  senderIv: string;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function openKeyStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function computeFingerprint(publicIdentityKeyB64: string): Promise<string> {
  const raw = base64ToArrayBuffer(publicIdentityKeyB64);
  const hash = await crypto.subtle.digest('SHA-256', raw);
  const bytes = new Uint8Array(hash).slice(0, 12);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('')
    .match(/.{1,4}/g)!
    .join(' ');
}

function generateDeviceId(): string {
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  return (
    'dev_' +
    Array.from(arr)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  );
}

export async function getOrCreateDeviceKeys(uid: string): Promise<StoredDeviceKeyBundle> {
  const storageKey = `bundle_${uid}`;
  const existing = await idbGet<StoredDeviceKeyBundle>(storageKey);
  if (existing?.identityKeyPair && existing?.signingKeyPair && existing?.publicIdentityKeyB64) {
    return existing;
  }

  return rotateDeviceKeys(uid);
}

export async function rotateDeviceKeys(uid: string): Promise<StoredDeviceKeyBundle> {
  const identityKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false, // private key cannot be extracted
    ['deriveBits'],
  );

  const signingKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify'],
  );

  const pubIdentityRaw = await crypto.subtle.exportKey('spki', identityKeyPair.publicKey);
  const pubSigningRaw = await crypto.subtle.exportKey('spki', signingKeyPair.publicKey);

  const publicIdentityKeyB64 = arrayBufferToBase64(pubIdentityRaw);
  const publicSigningKeyB64 = arrayBufferToBase64(pubSigningRaw);
  const fingerprint = await computeFingerprint(publicIdentityKeyB64);

  const bundle: StoredDeviceKeyBundle = {
    deviceId: generateDeviceId(),
    identityKeyPair,
    signingKeyPair,
    publicIdentityKeyB64,
    publicSigningKeyB64,
    fingerprint,
  };

  await idbSet(`bundle_${uid}`, bundle);
  return bundle;
}

async function importEcdhPublicKey(spkiB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'spki',
    base64ToArrayBuffer(spkiB64),
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    [],
  );
}

async function importEcdsaPublicKey(spkiB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'spki',
    base64ToArrayBuffer(spkiB64),
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['verify'],
  );
}

async function deriveAesKey(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
  infoLabel: string,
): Promise<CryptoKey> {
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: publicKey },
    privateKey,
    256,
  );
  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode('BetterChat-E2EE-v1'),
      info: new TextEncoder().encode(infoLabel),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptDirectMessage(
  plaintext: string,
  senderBundle: StoredDeviceKeyBundle,
  recipientPublicIdentityKeyB64: string,
): Promise<EncryptedEnvelope> {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(plaintext);

  // Ephemeral key pair per message provides forward-secrecy style isolation
  const ephemeralPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const ephemeralPubRaw = await crypto.subtle.exportKey('spki', ephemeralPair.publicKey);
  const senderEphemeralPubKey = arrayBufferToBase64(ephemeralPubRaw);

  // Derive key for recipient
  const recipientPubKey = await importEcdhPublicKey(recipientPublicIdentityKeyB64);
  const recipientAesKey = await deriveAesKey(ephemeralPair.privateKey, recipientPubKey, 'recipient-msg');
  const ivBytes = new Uint8Array(12);
  crypto.getRandomValues(ivBytes);
  const ciphertextBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: ivBytes },
    recipientAesKey,
    encoded,
  );

  // Derive self-copy key so sender can decrypt their own sent history after reload
  const senderAesKey = await deriveAesKey(
    ephemeralPair.privateKey,
    senderBundle.identityKeyPair.publicKey,
    'sender-copy',
  );
  const senderIvBytes = new Uint8Array(12);
  crypto.getRandomValues(senderIvBytes);
  const senderCiphertextBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: senderIvBytes },
    senderAesKey,
    encoded,
  );

  const ciphertext = arrayBufferToBase64(ciphertextBuf);
  const iv = arrayBufferToBase64(ivBytes.buffer);

  // Sign ciphertext + ephemeral key with sender's ECDSA identity key
  const sigPayload = encoder.encode(`${senderEphemeralPubKey}.${iv}.${ciphertext}`);
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    senderBundle.signingKeyPair.privateKey,
    sigPayload,
  );

  return {
    ciphertext,
    iv,
    senderEphemeralPubKey,
    signature: arrayBufferToBase64(sigBuf),
    senderCiphertext: arrayBufferToBase64(senderCiphertextBuf),
    senderIv: arrayBufferToBase64(senderIvBytes.buffer),
  };
}

export async function decryptDirectMessage(
  msg: {
    senderId: string;
    ciphertext?: string;
    iv?: string;
    senderEphemeralPubKey?: string;
    signature?: string;
    senderCiphertext?: string;
    senderIv?: string;
  },
  currentUid: string,
  myBundle: StoredDeviceKeyBundle,
  senderPublicSigningKeyB64?: string,
): Promise<{ text: string; signatureValid: boolean }> {
  if (!msg.senderEphemeralPubKey) {
    return { text: '[Encrypted payload missing key material]', signatureValid: false };
  }

  try {
    const ephemeralPub = await importEcdhPublicKey(msg.senderEphemeralPubKey);
    const isSelf = msg.senderId === currentUid;

    if (isSelf && msg.senderCiphertext && msg.senderIv) {
      const senderAes = await deriveAesKey(
        myBundle.identityKeyPair.privateKey,
        ephemeralPub,
        'sender-copy',
      );
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToArrayBuffer(msg.senderIv) },
        senderAes,
        base64ToArrayBuffer(msg.senderCiphertext),
      );
      return { text: new TextDecoder().decode(plainBuf), signatureValid: true };
    }

    if (!msg.ciphertext || !msg.iv) {
      return { text: '[Encrypted message unavailable]', signatureValid: false };
    }

    let signatureValid = false;
    if (msg.signature && senderPublicSigningKeyB64) {
      const signingPub = await importEcdsaPublicKey(senderPublicSigningKeyB64);
      const payload = new TextEncoder().encode(
        `${msg.senderEphemeralPubKey}.${msg.iv}.${msg.ciphertext}`,
      );
      signatureValid = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        signingPub,
        base64ToArrayBuffer(msg.signature),
        payload,
      );
    }

    const aesKey = await deriveAesKey(
      myBundle.identityKeyPair.privateKey,
      ephemeralPub,
      'recipient-msg',
    );
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToArrayBuffer(msg.iv) },
      aesKey,
      base64ToArrayBuffer(msg.ciphertext),
    );
    return { text: new TextDecoder().decode(plainBuf), signatureValid };
  } catch {
    return {
      text: '[Cannot decrypt — key rotated or sent to a different device]',
      signatureValid: false,
    };
  }
}

export async function encryptAttachmentBytes(
  fileBytes: ArrayBuffer,
): Promise<{ encryptedBlob: Blob; ivB64: string; keyB64: string }> {
  const symKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encryptedBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, symKey, fileBytes);
  const rawKey = await crypto.subtle.exportKey('raw', symKey);
  return {
    encryptedBlob: new Blob([encryptedBuf], { type: 'application/octet-stream' }),
    ivB64: arrayBufferToBase64(iv.buffer),
    keyB64: arrayBufferToBase64(rawKey),
  };
}
