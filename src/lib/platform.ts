/**
 * Cross-platform runtime detection & API URL resolution.
 * Preserves 100% identical behavior on Windows Electron and Web while allowing
 * the standalone Capacitor Android app (served from https://localhost) to reach
 * the existing BetterChat backend APIs cleanly.
 */

export type BetterChatRuntime = 'windows' | 'android' | 'web';

const DEFAULT_ANDROID_API_BASE =
  'https://ais-pre-smsawtdxgkbum2yfnapvs4-919666379865.asia-southeast1.run.app';

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, Record<string, unknown>>;
}

function getCapacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap || null;
}

export function isElectronDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as unknown as { betterchatDesktop?: unknown }).betterchatDesktop);
}

export function isAndroidNative(): boolean {
  const cap = getCapacitorGlobal();
  if (!cap) return false;
  const native = typeof cap.isNativePlatform === 'function' ? cap.isNativePlatform() : false;
  const platform = typeof cap.getPlatform === 'function' ? cap.getPlatform() : '';
  return native && platform === 'android';
}

export function getRuntimePlatform(): BetterChatRuntime {
  if (isElectronDesktop()) return 'windows';
  if (isAndroidNative()) return 'android';
  return 'web';
}

/**
 * Resolves a backend API path such as `/api/calls/ice-servers`.
 * - On Web and Electron: returns `path` unchanged (same-origin / existing behavior).
 * - On Android native Capacitor: prepends configured VITE_API_BASE_URL or hosted backend origin.
 */
export function resolveApiUrl(path: string): string {
  if (!path.startsWith('/')) return path;
  if (!isAndroidNative()) return path;

  const winOverride = (
    window as unknown as { __BETTERCHAT_API_BASE__?: string }
  ).__BETTERCHAT_API_BASE__;
  const envBase =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_API_BASE_URL as string | undefined)
      : undefined;
  const base = (winOverride || envBase || DEFAULT_ANDROID_API_BASE).trim().replace(/\/+$/, '');
  return `${base}${path}`;
}
