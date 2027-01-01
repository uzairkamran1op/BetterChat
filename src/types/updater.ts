export type UpdaterMode = 'installed' | 'portable' | 'development' | 'web';

export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'verifying'
  | 'downloaded'
  | 'installing'
  | 'error'
  | 'unsupported';

export interface UpdaterState {
  mode: UpdaterMode;
  isPackaged: boolean;
  isPortable: boolean;
  canAutoUpdate: boolean;
  currentVersion: string;
  latestVersion: string | null;
  releaseDate: string | null;
  releaseNotes: string;
  status: UpdaterStatus;
  statusMessage: string;
  downloadSize: number | null;
  downloadedBytes: number;
  percent: number;
  bytesPerSecond: number;
  lastCheckedAt: string | null;
  autoCheckEnabled: boolean;
  releaseUrl: string;
  error: string | null;
}

export interface DesktopUpdaterBridge {
  getState: () => Promise<UpdaterState>;
  checkForUpdates: () => Promise<UpdaterState>;
  performStartupCheck: () => Promise<UpdaterState>;
  downloadUpdate: () => Promise<UpdaterState>;
  cancelDownload?: () => Promise<{ ok: boolean; reason?: string }>;
  quitAndInstall: () => Promise<{ ok: boolean; reason?: string }>;
  setAutoCheck: (enabled: boolean) => Promise<UpdaterState>;
  openReleasesPage: (url?: string) => Promise<{ ok: boolean; url: string }>;
  onStateChange: (callback: (state: UpdaterState) => void) => () => void;
}

export interface BetterChatDesktopBridge {
  minimize: () => void;
  maximize: () => void;
  close: () => void;
  updater?: DesktopUpdaterBridge;
}

export const GITHUB_RELEASES_URL = 'https://github.com/uzairkamran1op/BetterChat/releases';
export const GITHUB_LATEST_RELEASE_URL = `${GITHUB_RELEASES_URL}/latest`;

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSecond: number | null | undefined): string {
  if (!bytesPerSecond || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '';
  return `${formatBytes(bytesPerSecond)}/s`;
}
