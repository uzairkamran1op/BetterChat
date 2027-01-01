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

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

export function validateUploadFile(file: File): string | null {
  if (file.size > MAX_UPLOAD_BYTES) {
    return 'File exceeds the 15 MB limit.';
  }
  const blockedExtensions = ['.exe', '.bat', '.cmd', '.msi', '.scr', '.js', '.vbs'];
  const lower = file.name.toLowerCase();
  if (blockedExtensions.some((ext) => lower.endsWith(ext))) {
    return 'Executable files are not permitted for security reasons.';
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
