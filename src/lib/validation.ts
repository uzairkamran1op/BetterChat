import { z } from 'zod';

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Username must be at least 3 characters.')
  .max(24, 'Username must be 24 characters or fewer.')
  .regex(/^[a-zA-Z0-9_]+$/, 'Use only letters, numbers, and underscores.');

export const fullNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter your full name.')
  .max(80, 'Name must be 80 characters or fewer.');

export const gmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address.')
  .refine((val) => val.endsWith('@gmail.com'), 'Registration currently requires an @gmail.com address.');

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password is too long.')
  .regex(/[A-Z]/, 'Include at least one uppercase letter.')
  .regex(/[0-9]/, 'Include at least one number.');

export const groupNameSchema = z
  .string()
  .trim()
  .min(2, 'Group name must be at least 2 characters.')
  .max(80, 'Group name must be 80 characters or fewer.');

export const serverNameSchema = z
  .string()
  .trim()
  .min(2, 'Server name must be at least 2 characters.')
  .max(80, 'Server name must be 80 characters or fewer.');

export const channelNameSchema = z
  .string()
  .trim()
  .min(1, 'Channel name is required.')
  .max(50, 'Channel name must be 50 characters or fewer.');

export type AttachmentCategory = 'image' | 'video' | 'audio' | 'document';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_DM_VIDEO_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_SHARED_VIDEO_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_AUDIO_BYTES = 12 * 1024 * 1024; // 12 MB
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_UPLOAD_BYTES = MAX_DM_VIDEO_BYTES;

const BLOCKED_EXTENSIONS = [
  '.exe', '.bat', '.cmd', '.msi', '.scr', '.js', '.mjs', '.cjs',
  '.vbs', '.vbe', '.ps1', '.hta', '.com', '.pif', '.jar', '.sh',
  '.dll', '.sys', '.reg',
];

const EXTENSION_MIME_MAP: Record<string, string> = {
  // Images
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  // Videos
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska',
  // Audio / Voice
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.weba': 'audio/webm',
  // Documents
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.rtf': 'application/rtf',
  '.zip': 'application/zip',
  '.7z': 'application/x-7z-compressed',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
};

const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.ogg', '.opus', '.aac', '.flac', '.weba'];

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx < 0) return '';
  return name.slice(idx).toLowerCase();
}

export function resolveFileMimeType(file: File): string {
  const declared = (file.type || '').trim().toLowerCase().split(';')[0];
  const ext = getFileExtension(file.name);
  if (declared && declared !== 'application/octet-stream') {
    return declared;
  }
  return EXTENSION_MIME_MAP[ext] || declared || 'application/octet-stream';
}

export function classifyAttachmentCategory(mimeType: string, fileName: string): AttachmentCategory {
  const lowerMime = mimeType.toLowerCase().split(';')[0];
  const ext = getFileExtension(fileName);
  if (lowerMime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.bmp'].includes(ext)) {
    return 'image';
  }
  if (lowerMime.startsWith('audio/') || AUDIO_EXTENSIONS.includes(ext)) {
    return 'audio';
  }
  if (lowerMime.startsWith('video/') || ['.mp4', '.m4v', '.webm', '.mov', '.ogv', '.mkv'].includes(ext)) {
    return 'video';
  }
  return 'document';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateUploadFile(
  file: File,
  options?: { scope?: 'dm' | 'group' | 'server' | 'profile'; imagesOnly?: boolean },
): string | null {
  if (!file || file.size <= 0) {
    return 'Selected file is empty (0 bytes) and cannot be uploaded.';
  }

  const lower = file.name.toLowerCase();
  if (BLOCKED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return 'Executable and script files are not permitted for security reasons.';
  }

  const mime = resolveFileMimeType(file);
  if (mime === 'image/svg+xml' || lower.endsWith('.svg')) {
    return 'SVG files are blocked as uploads to prevent embedded script payloads.';
  }

  const category = classifyAttachmentCategory(mime, file.name);
  if (options?.imagesOnly && category !== 'image') {
    return 'Please select a valid image file (PNG, JPG, WebP, or GIF).';
  }

  if (options?.scope === 'profile' || category === 'image') {
    if (file.size > MAX_IMAGE_BYTES) {
      return `Images must be 10 MB or smaller (selected file is ${formatFileSize(file.size)}).`;
    }
    return null;
  }

  if (category === 'audio') {
    if (file.size > MAX_AUDIO_BYTES) {
      return `Voice/audio messages must be 12 MB or smaller (selected file is ${formatFileSize(file.size)}).`;
    }
    return null;
  }

  if (category === 'video') {
    const maxVideo = options?.scope === 'dm' ? MAX_DM_VIDEO_BYTES : MAX_SHARED_VIDEO_BYTES;
    const maxMb = Math.round(maxVideo / (1024 * 1024));
    if (file.size > maxVideo) {
      return `Videos in this chat must be ${maxMb} MB or smaller (selected file is ${formatFileSize(file.size)}).`;
    }
    return null;
  }

  if (file.size > MAX_DOCUMENT_BYTES) {
    return `Documents must be 15 MB or smaller (selected file is ${formatFileSize(file.size)}).`;
  }

  return null;
}

export function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  if (url.startsWith('/src/assets/') || url.startsWith('./src/assets/')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function buildDirectConversationId(uidA: string, uidB: string): string {
  const [a, b] = [uidA, uidB].sort();
  return `dm_${a}_${b}`.slice(0, 128);
}

export function buildFriendshipId(uidA: string, uidB: string): string {
  const [a, b] = [uidA, uidB].sort();
  return `fr_${a}_${b}`.slice(0, 128);
}

export function buildFriendRequestId(fromUid: string, toUid: string): string {
  return `req_${fromUid}_${toUid}`.slice(0, 128);
}

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(8);
  crypto.getRandomValues(arr);
  return 'BC-' + Array.from(arr, (b) => chars[b % chars.length]).join('');
}

export function formatShortTime(date: Date | null): string {
  if (!date) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatRelativeDate(date: Date | null): string {
  if (!date) return '';
  const diffMs = Date.now() - date.getTime();
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min}m`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
