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

const MAX_DERIVED_KEY_CACHE = 400;
const MAX_IMPORTED_KEY_CACHE = 200;
const MAX_DECRYPTED_MSG_CACHE = 1200;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const HKDF_SALT = TEXT_ENCODER.encode('BetterChat-E2EE-v1');
const INFO_RECIPIENT = TEXT_ENCODER.encode('recipient-msg');
const INFO_SENDER = TEXT_ENCODER.encode('sender-copy');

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

export interface DecryptResult {
  text: string;
  signatureValid: boolean;
  failed: boolean;
}

export interface DecryptedCacheEntry extends DecryptResult {
  fingerprint: string;
}

// --- Session-scoped in-memory crypto caches (cleared on logout / key rotation) ---
let keyStorePromise: Promise<IDBDatabase> | null = null;
const importedEcdhKeyCache = new Map<string, Promise<CryptoKey>>();
const importedEcdsaKeyCache = new Map<string, Promise<CryptoKey>>();
const derivedAesKeyCache = new Map<string, Promise<CryptoKey>>();
const decryptedMessageCache = new Map<string, DecryptedCacheEntry>();

function lruSet<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export function clearE2eeSessionCaches(): void {
  importedEcdhKeyCache.clear();
  importedEcdsaKeyCache.clear();
  derivedAesKeyCache.clear();
  decryptedMessageCache.clear();
}

export function buildEnvelopeFingerprint(msg: {
  isEncrypted?: boolean;
  deleted?: boolean;
  plaintext?: string;
  ciphertext?: string;
  iv?: string;
  senderEphemeralPubKey?: string;
  signature?: string;
  senderCiphertext?: string;
  senderIv?: string;
}): string {
  if (msg.deleted) return 'deleted';
  if (!msg.isEncrypted) return `plain:${msg.plaintext || ''}`;
  return [
    'enc',
    msg.senderEphemeralPubKey || '',
    msg.iv || '',
    msg.ciphertext || '',
    msg.senderIv || '',
    msg.senderCiphertext || '',
    msg.signature || '',
  ].join('|');
}

export function getCachedDecryptedMessage(
  messageId: string,
  fingerprint: string,
): DecryptResult | null {
  const cached = decryptedMessageCache.get(messageId);
  if (cached && cached.fingerprint === fingerprint) {
    return {
      text: cached.text,
      signatureValid: cached.signatureValid,
      failed: cached.failed,
    };
  }
  return null;
}

export function setCachedDecryptedMessage(
  messageId: string,
  fingerprint: string,
  result: DecryptResult,
): void {
  lruSet(
    decryptedMessageCache,
    messageId,
    { fingerprint, ...result },
    MAX_DECRYPTED_MSG_CACHE,
  );
}

export function evictCachedDecryptedMessage(messageId: string): void {
  decryptedMessageCache.delete(messageId);
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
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
  if (keyStorePromise) return keyStorePromise;
  keyStorePromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      keyStorePromise = null;
      reject(req.error);
    };
  });
  return keyStorePromise;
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
  clearE2eeSessionCaches();

  const [identityKeyPair, signingKeyPair] = await Promise.all([
    crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      false, // private key cannot be extracted
      ['deriveBits'],
    ),
    crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign', 'verify'],
    ),
  ]);

  const [pubIdentityRaw, pubSigningRaw] = await Promise.all([
    crypto.subtle.exportKey('spki', identityKeyPair.publicKey),
    crypto.subtle.exportKey('spki', signingKeyPair.publicKey),
  ]);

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

function importEcdhPublicKeyCached(spkiB64: string): Promise<CryptoKey> {
  const existing = importedEcdhKeyCache.get(spkiB64);
  if (existing) return existing;
  const promise = crypto.subtle
    .importKey('spki', base64ToArrayBuffer(spkiB64), { name: 'ECDH', namedCurve: 'P-256' }, true, [])
    .catch((err) => {
      importedEcdhKeyCache.delete(spkiB64);
      throw err;
    });
  lruSet(importedEcdhKeyCache, spkiB64, promise, MAX_IMPORTED_KEY_CACHE);
  return promise;
}

function importEcdsaPublicKeyCached(spkiB64: string): Promise<CryptoKey> {
  const existing = importedEcdsaKeyCache.get(spkiB64);
  if (existing) return existing;
  const promise = crypto.subtle
    .importKey(
      'spki',
      base64ToArrayBuffer(spkiB64),
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['verify'],
    )
    .catch((err) => {
      importedEcdsaKeyCache.delete(spkiB64);
      throw err;
    });
  lruSet(importedEcdsaKeyCache, spkiB64, promise, MAX_IMPORTED_KEY_CACHE);
  return promise;
}

async function deriveAesKey(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
  infoBytes: Uint8Array<ArrayBuffer>,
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
      salt: HKDF_SALT,
      info: infoBytes,
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function deriveCachedSessionAesKey(
  myBundle: StoredDeviceKeyBundle,
  ephemeralPubKeyB64: string,
  purpose: 'recipient' | 'sender',
): Promise<CryptoKey> {
  const cacheKey = `${myBundle.deviceId}|${ephemeralPubKeyB64}|${purpose}`;
  const existing = derivedAesKeyCache.get(cacheKey);
  if (existing) return existing;
  const promise = (async () => {
    const ephemeralPub = await importEcdhPublicKeyCached(ephemeralPubKeyB64);
    return deriveAesKey(
      myBundle.identityKeyPair.privateKey,
      ephemeralPub,
      purpose === 'sender' ? INFO_SENDER : INFO_RECIPIENT,
    );
  })().catch((err) => {
    derivedAesKeyCache.delete(cacheKey);
    throw err;
  });
  lruSet(derivedAesKeyCache, cacheKey, promise, MAX_DERIVED_KEY_CACHE);
  return promise;
}

export async function encryptDirectMessage(
  plaintext: string,
  senderBundle: StoredDeviceKeyBundle,
  recipientPublicIdentityKeyB64: string,
): Promise<EncryptedEnvelope> {
  const encoded = TEXT_ENCODER.encode(plaintext);

  // Run ephemeral key generation and cached recipient public key import in parallel
  const [ephemeralPair, recipientPubKey] = await Promise.all([
    crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']),
    importEcdhPublicKeyCached(recipientPublicIdentityKeyB64),
  ]);

  const ivBytes = new Uint8Array(12);
  const senderIvBytes = new Uint8Array(12);
  crypto.getRandomValues(ivBytes);
  crypto.getRandomValues(senderIvBytes);

  // Derive recipient & self-copy AES keys and export ephemeral public key in parallel
  const [ephemeralPubRaw, recipientAesKey, senderAesKey] = await Promise.all([
    crypto.subtle.exportKey('spki', ephemeralPair.publicKey),
    deriveAesKey(ephemeralPair.privateKey, recipientPubKey, INFO_RECIPIENT),
    deriveAesKey(ephemeralPair.privateKey, senderBundle.identityKeyPair.publicKey, INFO_SENDER),
  ]);

  const senderEphemeralPubKey = arrayBufferToBase64(ephemeralPubRaw);

  // Encrypt recipient copy and sender self-copy in parallel
  const [ciphertextBuf, senderCiphertextBuf] = await Promise.all([
    crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivBytes }, recipientAesKey, encoded),
    crypto.subtle.encrypt({ name: 'AES-GCM', iv: senderIvBytes }, senderAesKey, encoded),
  ]);

  const ciphertext = arrayBufferToBase64(ciphertextBuf);
  const iv = arrayBufferToBase64(ivBytes.buffer);

  // Sign ciphertext + ephemeral key with sender's ECDSA identity key
  const sigPayload = TEXT_ENCODER.encode(`${senderEphemeralPubKey}.${iv}.${ciphertext}`);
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
    id?: string;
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
): Promise<DecryptResult> {
  if (!msg.senderEphemeralPubKey) {
    return {
      text: '[Encrypted payload missing key material]',
      signatureValid: false,
      failed: true,
    };
  }

  try {
    const isSelf = msg.senderId === currentUid;

    if (isSelf && msg.senderCiphertext && msg.senderIv) {
      const senderAes = await deriveCachedSessionAesKey(
        myBundle,
        msg.senderEphemeralPubKey,
        'sender',
      );
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToArrayBuffer(msg.senderIv) },
        senderAes,
        base64ToArrayBuffer(msg.senderCiphertext),
      );
      return {
        text: TEXT_DECODER.decode(plainBuf),
        signatureValid: true,
        failed: false,
      };
    }

    if (!msg.ciphertext || !msg.iv) {
      return {
        text: '[Encrypted message unavailable]',
        signatureValid: false,
        failed: true,
      };
    }

    const ephemeralPubB64 = msg.senderEphemeralPubKey;
    const ivB64 = msg.iv;
    const ciphertextB64 = msg.ciphertext;

    // Run ECDSA signature verification and ECDH/HKDF/AES-GCM decryption in parallel
    const verifyPromise =
      msg.signature && senderPublicSigningKeyB64
        ? importEcdsaPublicKeyCached(senderPublicSigningKeyB64).then((signingPub) =>
            crypto.subtle.verify(
              { name: 'ECDSA', hash: 'SHA-256' },
              signingPub,
              base64ToArrayBuffer(msg.signature!),
              TEXT_ENCODER.encode(`${ephemeralPubB64}.${ivB64}.${ciphertextB64}`),
            ),
          )
        : Promise.resolve(false);

    const decryptPromise = deriveCachedSessionAesKey(
      myBundle,
      ephemeralPubB64,
      'recipient',
    ).then((aesKey) =>
      crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToArrayBuffer(ivB64) },
        aesKey,
        base64ToArrayBuffer(ciphertextB64),
      ),
    );

    const [signatureValid, plainBuf] = await Promise.all([verifyPromise, decryptPromise]);
    return {
      text: TEXT_DECODER.decode(plainBuf),
      signatureValid,
      failed: false,
    };
  } catch {
    return {
      text: 'Could not decrypt this message (key rotated or sent to another device).',
      signatureValid: false,
      failed: true,
    };
  }
}

export interface AttachmentKeyPayload {
  v: 1;
  keyB64: string;
  ivB64: string;
  name: string;
  mimeType: string;
  size: number;
  category: 'image' | 'video' | 'audio' | 'document';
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

export async function decryptAttachmentBytes(
  encryptedBytes: ArrayBuffer,
  keyB64: string,
  ivB64: string,
): Promise<ArrayBuffer> {
  const symKey = await crypto.subtle.importKey(
    'raw',
    base64ToArrayBuffer(keyB64),
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToArrayBuffer(ivB64) },
    symKey,
    encryptedBytes,
  );
}

export async function wrapAttachmentKeyEnvelope(
  payload: AttachmentKeyPayload,
  senderBundle: StoredDeviceKeyBundle,
  recipientPublicIdentityKeyB64: string,
): Promise<EncryptedEnvelope> {
  return encryptDirectMessage(
    JSON.stringify(payload),
    senderBundle,
    recipientPublicIdentityKeyB64,
  );
}

export async function unwrapAttachmentKeyEnvelope(
  envelope: EncryptedEnvelope,
  senderId: string,
  currentUid: string,
  myBundle: StoredDeviceKeyBundle,
  senderPublicSigningKeyB64?: string,
): Promise<{ payload: AttachmentKeyPayload; signatureValid: boolean } | null> {
  const res = await decryptDirectMessage(
    {
      senderId,
      ciphertext: envelope.ciphertext,
      iv: envelope.iv,
      senderEphemeralPubKey: envelope.senderEphemeralPubKey,
      signature: envelope.signature,
      senderCiphertext: envelope.senderCiphertext,
      senderIv: envelope.senderIv,
    },
    currentUid,
    myBundle,
    senderPublicSigningKeyB64,
  );

  if (res.failed) return null;
  try {
    const parsed = JSON.parse(res.text) as AttachmentKeyPayload;
    if (!parsed?.keyB64 || !parsed?.ivB64) return null;
    return { payload: parsed, signatureValid: res.signatureValid };
  } catch {
    return null;
  }
}
