import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { BETTERCHAT_BRAND } from '../types';
import {
  GITHUB_LATEST_RELEASE_URL,
  GITHUB_RELEASES_URL,
  type BetterChatDesktopBridge,
  type UpdaterState,
} from '../types/updater';

const WEB_AUTO_CHECK_KEY = 'betterchat_updater_auto_check';
const WEB_LAST_CHECKED_KEY = 'betterchat_updater_last_checked';
const GITHUB_LATEST_API_URL = 'https://api.github.com/repos/uzairkamran1op/BetterChat/releases/latest';

function getDesktopUpdater() {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { betterchatDesktop?: BetterChatDesktopBridge }).betterchatDesktop?.updater;
}

function readLocalBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true';
  } catch {
    return fallback;
  }
}

function readLocalString(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parseSemver(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0];
  const parts = cleaned.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return [parts[0], parts[1], parts[2]];
}

function isNewerVersion(candidate: string, current: string): boolean {
  const a = parseSemver(candidate);
  const b = parseSemver(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

function createInitialState(): UpdaterState {
  const hasDesktop = Boolean(getDesktopUpdater());
  return {
    mode: hasDesktop ? 'installed' : 'web',
    isPackaged: hasDesktop,
    isPortable: false,
    canAutoUpdate: hasDesktop,
    currentVersion: BETTERCHAT_BRAND.version,
    latestVersion: null,
    releaseDate: null,
    releaseNotes: '',
    status: 'idle',
    statusMessage: hasDesktop
      ? 'Ready to check for updates.'
      : 'Automatic installation requires the Windows desktop app.',
    downloadSize: null,
    downloadedBytes: 0,
    percent: 0,
    bytesPerSecond: 0,
    lastCheckedAt: readLocalString(WEB_LAST_CHECKED_KEY),
    autoCheckEnabled: readLocalBoolean(WEB_AUTO_CHECK_KEY, true),
    releaseUrl: GITHUB_LATEST_RELEASE_URL,
    error: null,
  };
}

interface UpdaterContextValue {
  state: UpdaterState;
  modalOpen: boolean;
  openModal: () => void;
  dismissModal: () => void;
  checkForUpdates: () => Promise<void>;
  downloadUpdate: () => Promise<void>;
  cancelDownload: () => Promise<void>;
  quitAndInstall: () => Promise<void>;
  setAutoCheckEnabled: (enabled: boolean) => Promise<void>;
  openReleasesPage: (url?: string) => Promise<void>;
}

const UpdaterContext = createContext<UpdaterContextValue | null>(null);

export function UpdaterProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<UpdaterState>(() => createInitialState());
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const startupTriggeredRef = useRef(false);
  const webCheckingRef = useRef(false);

  const checkWebLatestRelease = useCallback(async () => {
    if (webCheckingRef.current) return;
    webCheckingRef.current = true;
    setState((prev) => ({
      ...prev,
      status: 'checking',
      statusMessage: 'Checking for updates...',
      error: null,
    }));

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(GITHUB_LATEST_API_URL, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      });
      const checkedAt = new Date().toISOString();
      try {
        localStorage.setItem(WEB_LAST_CHECKED_KEY, checkedAt);
      } catch {
        // ignore storage errors
      }

      if (res.status === 404) {
        setState((prev) => ({
          ...prev,
          status: 'not-available',
          statusMessage: 'No published release found yet.',
          latestVersion: prev.currentVersion,
          lastCheckedAt: checkedAt,
          error: null,
        }));
        return;
      }
      if (!res.ok) {
        throw new Error(`GitHub returned HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        tag_name?: string;
        published_at?: string;
        body?: string;
        html_url?: string;
        assets?: Array<{ name?: string; size?: number }>;
      };

      const latestVersion = String(data.tag_name || '').replace(/^v/i, '');
      const assets = Array.isArray(data.assets) ? data.assets : [];
      const installer = assets.find(
        (a) => !/portable/i.test(String(a?.name || '')) && /\.exe$/i.test(String(a?.name || '')),
      );
      const releaseUrl =
        typeof data.html_url === 'string' && data.html_url.startsWith(GITHUB_RELEASES_URL)
          ? data.html_url
          : GITHUB_LATEST_RELEASE_URL;

      setState((prev) => {
        const newer = Boolean(latestVersion && isNewerVersion(latestVersion, prev.currentVersion));
        return {
          ...prev,
          status: newer ? 'available' : 'not-available',
          statusMessage: newer
            ? 'New version found on GitHub Releases.'
            : 'You are viewing the latest version.',
          latestVersion: latestVersion || prev.currentVersion,
          releaseDate: data.published_at || null,
          releaseNotes: String(data.body || '').trim().slice(0, 6000),
          downloadSize: installer?.size && installer.size > 0 ? installer.size : null,
          lastCheckedAt: checkedAt,
          releaseUrl,
          error: null,
        };
      });
    } catch {
      const checkedAt = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        status: 'error',
        statusMessage: 'Unable to reach GitHub Releases.',
        lastCheckedAt: checkedAt,
        error: 'Could not check GitHub Releases right now. Please try again later.',
      }));
    } finally {
      window.clearTimeout(timer);
      webCheckingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const bridge = getDesktopUpdater();
    if (!bridge) return;

    let active = true;
    const unsubscribe = bridge.onStateChange((nextState) => {
      if (active) setState(nextState);
    });

    void bridge
      .getState()
      .then((initial) => {
        if (active && initial) setState(initial);
        if (active && !startupTriggeredRef.current) {
          startupTriggeredRef.current = true;
          void bridge.performStartupCheck().catch(() => {
            // Gracefully ignore startup network failures
          });
        }
      })
      .catch(() => {
        // Never block app startup on IPC error
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const checkForUpdates = useCallback(async () => {
    const bridge = getDesktopUpdater();
    if (bridge) {
      setDismissedVersion(null);
      const next = await bridge.checkForUpdates();
      if (next) setState(next);
      return;
    }
    setDismissedVersion(null);
    await checkWebLatestRelease();
  }, [checkWebLatestRelease]);

  const downloadUpdate = useCallback(async () => {
    const bridge = getDesktopUpdater();
    if (!bridge) return;
    setManualModalOpen(true);
    const next = await bridge.downloadUpdate();
    if (next) setState(next);
  }, []);

  const cancelDownload = useCallback(async () => {
    const bridge = getDesktopUpdater();
    if (!bridge?.cancelDownload) return;
    await bridge.cancelDownload();
    const next = await bridge.getState().catch(() => null);
    if (next) setState(next);
  }, []);

  const quitAndInstall = useCallback(async () => {
    const bridge = getDesktopUpdater();
    if (!bridge) return;
    const result = await bridge.quitAndInstall();
    if (!result?.ok && result?.reason) {
      setState((prev) => ({
        ...prev,
        status: 'error',
        statusMessage: 'Cannot install update yet.',
        error: result.reason || null,
      }));
    }
  }, []);

  const setAutoCheckEnabled = useCallback(async (enabled: boolean) => {
    try {
      localStorage.setItem(WEB_AUTO_CHECK_KEY, String(enabled));
    } catch {
      // ignore storage errors
    }
    const bridge = getDesktopUpdater();
    if (bridge) {
      const next = await bridge.setAutoCheck(enabled);
      if (next) setState(next);
      return;
    }
    setState((prev) => ({ ...prev, autoCheckEnabled: enabled }));
  }, []);

  const openReleasesPage = useCallback(
    async (url?: string) => {
      const target =
        url && url.startsWith(GITHUB_RELEASES_URL)
          ? url
          : state.releaseUrl || GITHUB_LATEST_RELEASE_URL;
      const bridge = getDesktopUpdater();
      if (bridge) {
        await bridge.openReleasesPage(target);
      }
    },
    [state.releaseUrl],
  );

  const dismissModal = useCallback(() => {
    setManualModalOpen(false);
    if (state.latestVersion) {
      setDismissedVersion(state.latestVersion);
    }
  }, [state.latestVersion]);

  const openModal = useCallback(() => {
    setManualModalOpen(true);
  }, []);

  const isDesktop = Boolean(getDesktopUpdater());
  const autoShow =
    isDesktop &&
    (state.status === 'available' ||
      state.status === 'downloading' ||
      state.status === 'verifying' ||
      state.status === 'downloaded' ||
      state.status === 'installing') &&
    !(
      (state.status === 'available' || state.status === 'downloaded') &&
      state.latestVersion &&
      dismissedVersion === state.latestVersion
    );

  const modalOpen = manualModalOpen || autoShow;

  const value = useMemo<UpdaterContextValue>(
    () => ({
      state,
      modalOpen,
      openModal,
      dismissModal,
      checkForUpdates,
      downloadUpdate,
      cancelDownload,
      quitAndInstall,
      setAutoCheckEnabled,
      openReleasesPage,
    }),
    [
      state,
      modalOpen,
      openModal,
      dismissModal,
      checkForUpdates,
      downloadUpdate,
      cancelDownload,
      quitAndInstall,
      setAutoCheckEnabled,
      openReleasesPage,
    ],
  );

  return <UpdaterContext.Provider value={value}>{children}</UpdaterContext.Provider>;
}

export function useUpdater(): UpdaterContextValue {
  const ctx = useContext(UpdaterContext);
  if (!ctx) throw new Error('useUpdater must be used inside UpdaterProvider');
  return ctx;
}
