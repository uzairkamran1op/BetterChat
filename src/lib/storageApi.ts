import { auth } from './firebase';
import { resolveApiUrl } from './platform';

export const ALTARE_MEDIA_PREFIX = 'altare-key:';

export interface DesktopStorageStatus {
  configured: boolean;
  source: 'safeStorage' | 'env' | 'none';
  encryptionAvailable: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  error?: string | null;
}

export interface DesktopConnectionResult {
  ok: boolean;
  httpStatus: number;
  code: string;
  message: string;
}

export interface DesktopSaveCredentialsResult {
  ok: boolean;
  connection: DesktopConnectionResult;
  status: DesktopStorageStatus;
}

interface DesktopStorageBridge {
  getStatus: () => Promise<DesktopStorageStatus>;
  testConnection: (candidate?: {
    accessKeyId: string;
    secretAccessKey: string;
  }) => Promise<DesktopConnectionResult>;
  saveCredentials: (payload: {
    accessKeyId: string;
    secretAccessKey: string;
  }) => Promise<DesktopSaveCredentialsResult>;
  clearCredentials: () => Promise<DesktopStorageStatus>;
  upload: (payload: {
    uploadId: string;
    storageKey: string;
    bytes: Uint8Array;
    contentType: string;
  }) => Promise<BackendUploadResponse>;
  cancelUpload: (uploadId: string) => Promise<boolean>;
  presignDownload: (storageKey: string) => Promise<string>;
  downloadBytes: (storageKey: string) => Promise<Uint8Array>;
  deleteObject: (storageKey: string) => Promise<boolean>;
  onUploadProgress: (
    callback: (progress: { uploadId: string; bytesTransferred: number; totalBytes: number }) => void,
  ) => () => void;
}

export const DESKTOP_STORAGE_SETUP_EVENT = 'bc:desktop-storage-setup-open';
export const DESKTOP_STORAGE_UPDATED_EVENT = 'bc:desktop-storage-updated';

function notifyDesktopStorageUpdated(status: DesktopStorageStatus): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<DesktopStorageStatus>(DESKTOP_STORAGE_UPDATED_EVENT, { detail: status }));
  }
}

function getDesktopStorageBridge(): DesktopStorageBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { betterchatDesktop?: { storage?: DesktopStorageBridge } })
    .betterchatDesktop;
  return bridge?.storage || null;
}

export function isDesktopStorageSupported(): boolean {
  return Boolean(getDesktopStorageBridge());
}

export function requestDesktopStorageSetupOpen(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DESKTOP_STORAGE_SETUP_EVENT));
  }
}

export async function getDesktopStorageStatus(): Promise<DesktopStorageStatus | null> {
  const desktop = getDesktopStorageBridge();
  if (!desktop?.getStatus) return null;
  return desktop.getStatus();
}

export async function testDesktopStorageConnection(candidate?: {
  accessKeyId: string;
  secretAccessKey: string;
}): Promise<DesktopConnectionResult> {
  const desktop = getDesktopStorageBridge();
  if (!desktop?.testConnection) {
    throw new Error('Desktop storage configuration is only available in the Windows Electron app.');
  }
  return desktop.testConnection(candidate);
}

export async function saveDesktopStorageCredentials(payload: {
  accessKeyId: string;
  secretAccessKey: string;
}): Promise<DesktopSaveCredentialsResult> {
  const desktop = getDesktopStorageBridge();
  if (!desktop?.saveCredentials) {
    throw new Error('Desktop storage configuration is only available in the Windows Electron app.');
  }
  presignCache.clear();
  const result = await desktop.saveCredentials(payload);
  if (result.ok) {
    notifyDesktopStorageUpdated(result.status);
  }
  return result;
}

export async function clearDesktopStorageCredentials(): Promise<DesktopStorageStatus> {
  const desktop = getDesktopStorageBridge();
  if (!desktop?.clearCredentials) {
    throw new Error('Desktop storage configuration is only available in the Windows Electron app.');
  }
  presignCache.clear();
  const next = await desktop.clearCredentials();
  notifyDesktopStorageUpdated(next);
  return next;
}

async function getAuthUserOrThrow() {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in to your account before accessing BetterChat storage.');
  }
  return user;
}

async function getAuthToken(): Promise<string> {
  const user = await getAuthUserOrThrow();
  return user.getIdToken();
}

function extractApiErrorMessage(rawText: string, fallbackStatus: number): string {
  try {
    const parsed = JSON.parse(rawText) as { error?: { code?: string; message?: string } };
    if (parsed?.error?.message) {
      return parsed.error.code
        ? `${parsed.error.message} [${parsed.error.code}]`
        : parsed.error.message;
    }
  } catch {
    // ignore non-JSON body
  }
  if (fallbackStatus === 401) {
    return 'Authentication expired or missing. Please sign in again. [auth/unauthorized]';
  }
  if (fallbackStatus === 403) {
    return 'Permission denied by BetterChat or Altare U3 bucket policy. [s3/auth-or-permission-failed]';
  }
  return rawText.trim().slice(0, 300) || `Storage request failed with HTTP ${fallbackStatus}.`;
}

function buildDesktopStorageKey(params: {
  scope: 'dm' | 'group' | 'server' | 'profile';
  targetId: string;
  uid: string;
  encrypted: boolean;
  fileExt?: string;
}): string {
  const rand = new Uint8Array(8);
  crypto.getRandomValues(rand);
  const tokenHex = Array.from(rand)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const ts = Date.now();
  const safeExt = (params.fileExt || '')
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '');
  const ext = safeExt.startsWith('.') && safeExt.length >= 2 && safeExt.length <= 10 ? safeExt : '';

  if (params.scope === 'dm') return `dm/${params.targetId}/${params.uid}/${ts}_${tokenHex}.enc`;
  if (params.scope === 'group') {
    return `groups/${params.targetId}/${params.uid}/${ts}_${tokenHex}${params.encrypted ? '.enc' : ext || '.bin'}`;
  }
  if (params.scope === 'server') {
    return `servers/${params.targetId}/${params.uid}/${ts}_${tokenHex}${params.encrypted ? '.enc' : ext || '.bin'}`;
  }
  return `users/${params.uid}/${ts}_${tokenHex}${ext || '.png'}`;
}

export interface UploadViaBackendParams {
  scope: 'dm' | 'group' | 'server' | 'profile';
  targetId: string;
  blob: Blob;
  contentType: string;
  encrypted: boolean;
  fileExt?: string;
  onProgress?: (bytesTransferred: number, totalBytes: number) => void;
  onTaskCreated?: (cancel: () => void) => void;
}

export interface BackendUploadResponse {
  provider: 'altare-s3';
  storageKey: string;
  size: number;
  sha256: string;
}

async function uploadDirectToPresignedUrl(params: {
  uploadUrl: string;
  storageKey: string;
  blob: Blob;
  contentType: string;
  onProgress?: (bytesTransferred: number, totalBytes: number) => void;
  onTaskCreated?: (cancel: () => void) => void;
}): Promise<BackendUploadResponse> {
  return new Promise<BackendUploadResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', params.uploadUrl, true);
    xhr.setRequestHeader('Content-Type', params.contentType || 'application/octet-stream');

    params.onTaskCreated?.(() => xhr.abort());

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        params.onProgress?.(event.loaded, event.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({
          provider: 'altare-s3',
          storageKey: params.storageKey,
          size: params.blob.size,
          sha256: '',
        });
        return;
      }
      if (xhr.status === 403 || xhr.status === 401) {
        reject(
          new Error(
            `Altare U3 rejected the direct upload (HTTP ${xhr.status}). Check bucket permissions and presigned request settings. [s3/auth-or-permission-failed]`,
          ),
        );
        return;
      }
      reject(new Error(`Direct Altare U3 upload failed with HTTP ${xhr.status}. [s3/upload-failed]`));
    };

    xhr.onerror = () => {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const err = new Error(
        `Direct browser upload to Altare U3 was blocked by CORS or network failure${origin ? ` (origin: ${origin})` : ''}. [s3/cors-or-network]`,
      ) as Error & { code?: string };
      err.code = 's3/cors-or-network';
      reject(err);
    };

    xhr.onabort = () => {
      const err = new Error('Upload canceled.') as Error & { code?: string };
      err.code = 'storage/canceled';
      reject(err);
    };

    xhr.send(params.blob);
  });
}

async function uploadSameOriginFallback(
  params: UploadViaBackendParams,
  token: string,
): Promise<BackendUploadResponse> {
  return new Promise<BackendUploadResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', resolveApiUrl('/api/storage/upload'), true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', params.contentType || 'application/octet-stream');
    xhr.setRequestHeader('X-Storage-Scope', params.scope);
    xhr.setRequestHeader('X-Target-Id', params.targetId);
    xhr.setRequestHeader('X-Storage-Encrypted', params.encrypted ? 'true' : 'false');
    if (params.fileExt) {
      xhr.setRequestHeader('X-File-Ext', params.fileExt);
    }

    params.onTaskCreated?.(() => xhr.abort());

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        params.onProgress?.(event.loaded, event.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as BackendUploadResponse;
          if (!parsed?.storageKey) {
            reject(new Error('Upload succeeded but storageKey was missing.'));
            return;
          }
          resolve(parsed);
        } catch {
          reject(new Error('Invalid JSON response from BetterChat storage service.'));
        }
        return;
      }
      reject(new Error(extractApiErrorMessage(xhr.responseText || '', xhr.status)));
    };

    xhr.onerror = () => {
      reject(
        new Error(
          'Network error during Altare U3 upload. Check your internet connection and retry. [s3/unreachable]',
        ),
      );
    };

    xhr.onabort = () => {
      const err = new Error('Upload canceled.') as Error & { code?: string };
      err.code = 'storage/canceled';
      reject(err);
    };

    xhr.send(params.blob);
  });
}

export async function uploadToAltareViaBackend(
  params: UploadViaBackendParams,
): Promise<BackendUploadResponse> {
  // 1. Packaged Electron Desktop: direct Node.js AWS SigV4 upload to Altare U3 (no Express server, no CORS)
  const desktop = getDesktopStorageBridge();
  if (desktop) {
    const user = await getAuthUserOrThrow();
    if (params.scope !== 'profile' && !user.emailVerified) {
      throw new Error('Verify your email address before uploading chat attachments. [auth/unverified]');
    }
    const storageKey = buildDesktopStorageKey({
      scope: params.scope,
      targetId: params.targetId,
      uid: user.uid,
      encrypted: params.encrypted,
      fileExt: params.fileExt,
    });
    const uploadId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const buf = new Uint8Array(await params.blob.arrayBuffer());
    const unsub = desktop.onUploadProgress((evt) => {
      if (evt.uploadId === uploadId) {
        params.onProgress?.(evt.bytesTransferred, evt.totalBytes);
      }
    });
    params.onTaskCreated?.(() => {
      void desktop.cancelUpload(uploadId);
    });
    try {
      return await desktop.upload({
        uploadId,
        storageKey,
        bytes: buf,
        contentType: params.contentType || 'application/octet-stream',
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('desktop/s3-not-configured')) {
        requestDesktopStorageSetupOpen();
      }
      throw err;
    } finally {
      unsub();
    }
  }

  // 2. Web app: presign directly via same-origin server -> direct XHR PUT to Altare U3
  const token = await getAuthToken();
  const presignRes = await fetch(resolveApiUrl('/api/storage/presign-upload'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      scope: params.scope,
      targetId: params.targetId,
      size: params.blob.size,
      contentType: params.contentType || 'application/octet-stream',
      encrypted: params.encrypted,
      fileExt: params.fileExt,
    }),
  });

  if (!presignRes.ok) {
    const raw = await presignRes.text().catch(() => '');
    throw new Error(extractApiErrorMessage(raw, presignRes.status));
  }

  const presigned = (await presignRes.json()) as {
    storageKey: string;
    uploadUrl: string;
    contentType: string;
  };

  try {
    return await uploadDirectToPresignedUrl({
      uploadUrl: presigned.uploadUrl,
      storageKey: presigned.storageKey,
      blob: params.blob,
      contentType: presigned.contentType || params.contentType || 'application/octet-stream',
      onProgress: params.onProgress,
      onTaskCreated: params.onTaskCreated,
    });
  } catch (directErr) {
    const code = (directErr as { code?: string })?.code;
    if (code === 'storage/canceled') {
      throw directErr;
    }
    // If Altare U3 bucket CORS hasn't allowed this browser origin yet, transparently complete upload via same-origin Altare U3 stream
    if (code === 's3/cors-or-network' && (typeof navigator === 'undefined' || navigator.onLine)) {
      return uploadSameOriginFallback(params, token);
    }
    throw directErr;
  }
}

// Short-lived in-memory cache of presigned URLs (cleared well before 120s expiry)
const presignCache = new Map<string, { url: string; expiresAt: number }>();

export function invalidatePresignCache(storageKey?: string): void {
  if (storageKey) {
    presignCache.delete(storageKey);
  } else {
    presignCache.clear();
  }
}

export async function requestPresignedDownloadUrl(
  storageKey: string,
  options?: { forceRefresh?: boolean },
): Promise<string> {
  if (options?.forceRefresh) {
    presignCache.delete(storageKey);
  } else {
    const cached = presignCache.get(storageKey);
    if (cached && cached.expiresAt > Date.now() + 15_000) {
      return cached.url;
    }
  }

  const desktop = getDesktopStorageBridge();
  if (desktop) {
    await getAuthUserOrThrow();
    const url = await desktop.presignDownload(storageKey);
    presignCache.set(storageKey, { url, expiresAt: Date.now() + 100_000 });
    return url;
  }

  const token = await getAuthToken();
  const res = await fetch(resolveApiUrl('/api/storage/presign-download'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ storageKey }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(extractApiErrorMessage(text, res.status));
  }

  const parsed = JSON.parse(text) as { url?: string; expiresIn?: number };
  if (!parsed?.url) {
    throw new Error('Storage service did not return a presigned download URL.');
  }

  const ttlMs = ((parsed.expiresIn || 120) - 10) * 1000;
  presignCache.set(storageKey, { url: parsed.url, expiresAt: Date.now() + Math.max(10_000, ttlMs) });
  return parsed.url;
}

export async function fetchAltareBytes(storageKey: string): Promise<ArrayBuffer> {
  const desktop = getDesktopStorageBridge();
  if (desktop) {
    await getAuthUserOrThrow();
    const bytes = await desktop.downloadBytes(storageKey);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }

  // 1. Try direct browser fetch against short-lived presigned Altare U3 URL
  try {
    const signedUrl = await requestPresignedDownloadUrl(storageKey);
    const s3Res = await fetch(signedUrl);
    if (s3Res.ok) {
      return s3Res.arrayBuffer();
    }
    if (s3Res.status === 404) {
      throw new Error('Attachment object not found in Altare U3 storage (HTTP 404). [s3/object-not-found]');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('s3/object-not-found')) {
      throw err;
    }
    // Fall back to same-origin authenticated Altare U3 download stream if S3 CORS blocks direct GET
  }

  const token = await getAuthToken();
  const proxyRes = await fetch(
    resolveApiUrl(`/api/storage/download?key=${encodeURIComponent(storageKey)}`),
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!proxyRes.ok) {
    const text = await proxyRes.text().catch(() => '');
    throw new Error(extractApiErrorMessage(text, proxyRes.status));
  }
  return proxyRes.arrayBuffer();
}

export async function deleteAltareObject(storageKey: string): Promise<void> {
  const desktop = getDesktopStorageBridge();
  if (desktop) {
    await getAuthUserOrThrow();
    await desktop.deleteObject(storageKey);
    presignCache.delete(storageKey);
    return;
  }

  const token = await getAuthToken();
  const res = await fetch(resolveApiUrl('/api/storage/object'), {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ storageKey }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(extractApiErrorMessage(text, res.status));
  }
  presignCache.delete(storageKey);
}

export async function resolveMediaUrl(
  rawUrl?: string,
  options?: { forceRefresh?: boolean },
): Promise<string | null> {
  if (!rawUrl) return null;
  if (rawUrl.startsWith('blob:')) return null;
  if (!rawUrl.startsWith(ALTARE_MEDIA_PREFIX)) return rawUrl;
  const storageKey = rawUrl.slice(ALTARE_MEDIA_PREFIX.length);
  if (!storageKey) return null;
  try {
    return await requestPresignedDownloadUrl(storageKey, options);
  } catch {
    return null;
  }
}

export function isAltareMediaPointer(url?: string): boolean {
  return Boolean(url && url.startsWith(ALTARE_MEDIA_PREFIX));
}
