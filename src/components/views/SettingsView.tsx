import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import {
  Accessibility,
  ArrowDownToLine,
  Bell,
  CheckCircle2,
  ExternalLink,
  HardDrive,
  Info,
  KeyRound,
  Loader2,
  LogOut,
  Palette,
  RefreshCw,
  RotateCcw,
  Shield,
  Trash2,
  User,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useUpdater } from '../../context/UpdaterContext';
import { db } from '../../lib/firebase';
import {
  clearDesktopStorageCredentials,
  DESKTOP_STORAGE_UPDATED_EVENT,
  getDesktopStorageStatus,
  isDesktopStorageSupported,
  requestDesktopStorageSetupOpen,
  testDesktopStorageConnection,
  type DesktopConnectionResult,
  type DesktopStorageStatus,
} from '../../lib/storageApi';
import {
  BETTERCHAT_BRAND,
  type AccentOption,
  type DeviceRecord,
  type FontSizeOption,
} from '../../types';
import { formatBytes, formatSpeed } from '../../types/updater';
import { BetterChatLogo } from '../common/BetterChatLogo';

type SettingsTab =
  | 'account'
  | 'appearance'
  | 'notifications'
  | 'privacy'
  | 'security'
  | 'accessibility'
  | 'updates'
  | 'about';

export function SettingsView() {
  const {
    user,
    profile,
    settings,
    deviceKeys,
    updateUserSettings,
    sendResetPassword,
    rotateMyKeys,
    logout,
    deleteMyAccount,
  } = useAuth();
  const {
    state: updater,
    checkForUpdates,
    downloadUpdate,
    cancelDownload,
    quitAndInstall,
    setAutoCheckEnabled,
    openReleasesPage,
    openModal: openUpdateModal,
  } = useUpdater();

  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isDesktopStorage = isDesktopStorageSupported();
  const [desktopStorageStatus, setDesktopStorageStatus] = useState<DesktopStorageStatus | null>(null);
  const [desktopConnCheck, setDesktopConnCheck] = useState<DesktopConnectionResult | null>(null);
  const [testingDesktopConn, setTestingDesktopConn] = useState(false);

  useEffect(() => {
    if (!isDesktopStorage || tab !== 'security') return;
    void getDesktopStorageStatus().then(setDesktopStorageStatus);
    const handleUpdated = (evt: Event) => {
      const next = (evt as CustomEvent<DesktopStorageStatus>).detail;
      if (next) {
        setDesktopStorageStatus(next);
        setDesktopConnCheck(null);
      } else {
        void getDesktopStorageStatus().then(setDesktopStorageStatus);
      }
    };
    window.addEventListener(DESKTOP_STORAGE_UPDATED_EVENT, handleUpdated);
    return () => window.removeEventListener(DESKTOP_STORAGE_UPDATED_EVENT, handleUpdated);
  }, [isDesktopStorage, tab]);

  useEffect(() => {
    if (!user || tab !== 'security') return;
    const q = query(collection(db, 'users', user.uid, 'devices'), where('uid', '==', user.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setDevices(snap.docs.map((d) => d.data() as DeviceRecord));
      },
      (err) => {
        if (err.code === 'permission-denied') {
          setDevices([]);
          return;
        }
        setNotice(`Unable to load devices: ${err.message}`);
      },
    );
    return unsub;
  }, [user?.uid, tab]);

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof User }> = [
    { id: 'account', label: 'Account', icon: User },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'privacy', label: 'Privacy', icon: Shield },
    { id: 'security', label: 'Security', icon: Shield },
    { id: 'accessibility', label: 'Accessibility', icon: Accessibility },
    { id: 'updates', label: 'Updates', icon: ArrowDownToLine },
    { id: 'about', label: 'About', icon: Info },
  ];

  const Toggle = ({
    label,
    desc,
    checked,
    onChange,
  }: {
    label: string;
    desc: string;
    checked: boolean;
    onChange: (next: boolean) => void;
  }) => (
    <div className="flex items-center justify-between gap-4 py-3.5">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-[var(--bc-text-muted)]">{desc}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
          checked ? 'bg-[var(--bc-accent)]' : 'bg-[var(--bc-border)]'
        }`}
      >
        <span
          className={`block w-5 h-5 rounded-full transition-transform ${
            checked
              ? 'translate-x-5 bg-[var(--bc-accent-fg)]'
              : 'translate-x-0 bg-[var(--bc-surface)]'
          }`}
        />
      </button>
    </div>
  );

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto p-6 sm:p-8 flex flex-col md:flex-row gap-8">
        <aside className="md:w-52 shrink-0 space-y-1">
          <h1 className="font-display text-xl font-semibold px-3 pb-3">Settings</h1>
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setNotice(null);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm transition-colors cursor-pointer whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] font-medium'
                    : 'text-[var(--bc-text-secondary)] hover:bg-[var(--bc-surface-muted)] hover:text-[var(--bc-text)]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </aside>

        <div className="flex-1 min-w-0 space-y-6">
          {notice && (
            <div className="px-4 py-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-xs">
              {notice}
            </div>
          )}

          {tab === 'account' && (
            <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-5">
              <div>
                <h2 className="font-display text-lg font-semibold">Account</h2>
                <p className="text-xs text-[var(--bc-text-muted)]">
                  Manage credentials, session, and account lifecycle.
                </p>
              </div>
              <div className="space-y-2 py-3 border-y border-[var(--bc-border)] text-sm">
                <p><span className="text-[var(--bc-text-muted)]">Email:</span> {user?.email}</p>
                <p><span className="text-[var(--bc-text-muted)]">Username:</span> <span className="font-mono">@{profile?.username}</span></p>
                <p><span className="text-[var(--bc-text-muted)]">Email verified:</span> {user?.emailVerified ? 'Yes' : 'No'}</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    if (!user?.email) return;
                    await sendResetPassword(user.email);
                    setNotice('Password reset email dispatched by Firebase Auth.');
                  }}
                  className="px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                >
                  Send Password Reset Email
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>

              <div className="pt-4 border-t border-[var(--bc-border)] space-y-3">
                <p className="text-xs font-medium text-rose-400">Danger zone</p>
                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-rose-500/30 text-rose-400 text-xs hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Account</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void deleteMyAccount()}
                      className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-medium cursor-pointer"
                    >
                      Confirm Permanent Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'appearance' && (
            <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-6">
              <div>
                <h2 className="font-display text-lg font-semibold">Appearance</h2>
                <p className="text-xs text-[var(--bc-text-muted)]">Personalize BetterChat theme and scale.</p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-[var(--bc-text-secondary)]">Theme</p>
                <div className="grid grid-cols-2 gap-3 max-w-sm">
                  {(['dark', 'light'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void updateUserSettings({ theme: mode })}
                      className={`py-2.5 px-4 rounded-xl border text-sm capitalize cursor-pointer ${
                        settings.theme === mode
                          ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] border-transparent font-medium'
                          : 'border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)]'
                      }`}
                    >
                      {mode} mode
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[var(--bc-text-secondary)]">Accent</p>
                <div className="flex flex-wrap gap-2">
                  {(['mono', 'slate', 'emerald', 'cobalt', 'amber'] as AccentOption[]).map((acc) => (
                    <button
                      key={acc}
                      type="button"
                      onClick={() => void updateUserSettings({ accent: acc })}
                      className={`px-3.5 py-2 rounded-xl border text-xs capitalize cursor-pointer ${
                        settings.accent === acc
                          ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] border-transparent font-medium'
                          : 'border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)]'
                      }`}
                    >
                      {acc === 'mono' ? 'Monochrome' : acc}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[var(--bc-text-secondary)]">Font size</p>
                <div className="flex flex-wrap gap-2">
                  {(['compact', 'default', 'large'] as FontSizeOption[]).map((fs) => (
                    <button
                      key={fs}
                      type="button"
                      onClick={() => void updateUserSettings({ fontSize: fs })}
                      className={`px-3.5 py-2 rounded-xl border text-xs capitalize cursor-pointer ${
                        settings.fontSize === fs
                          ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] border-transparent font-medium'
                          : 'border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)]'
                      }`}
                    >
                      {fs}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'notifications' && (
            <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 divide-y divide-[var(--bc-border)]">
              <Toggle
                label="Notification sounds"
                desc="Play gentle Web Audio cues for incoming alerts."
                checked={settings.notificationSounds}
                onChange={(v) => void updateUserSettings({ notificationSounds: v })}
              />
              <Toggle
                label="Message notifications"
                desc="Alert when you receive a new direct message."
                checked={settings.messageNotifications}
                onChange={(v) => void updateUserSettings({ messageNotifications: v })}
              />
              <Toggle
                label="Friend request alerts"
                desc="Notify on incoming and accepted friend requests."
                checked={settings.friendNotifications}
                onChange={(v) => void updateUserSettings({ friendNotifications: v })}
              />
              <Toggle
                label="Call notifications"
                desc="Ring on incoming voice and video calls."
                checked={settings.callNotifications}
                onChange={(v) => void updateUserSettings({ callNotifications: v })}
              />
            </div>
          )}

          {tab === 'privacy' && (
            <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 divide-y divide-[var(--bc-border)]">
              <Toggle
                label="Read receipts"
                desc="Let contacts see when you have opened a direct message."
                checked={settings.readReceipts}
                onChange={(v) => void updateUserSettings({ readReceipts: v })}
              />
              <Toggle
                label="Show online status"
                desc="Broadcast active presence to BetterChat contacts."
                checked={settings.showOnlineStatus}
                onChange={(v) => void updateUserSettings({ showOnlineStatus: v })}
              />
              <Toggle
                label="Show last seen"
                desc="Allow friends to see recent activity times."
                checked={settings.showLastSeen}
                onChange={(v) => void updateUserSettings({ showLastSeen: v })}
              />
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4">
                <h2 className="font-display text-lg font-semibold">End-to-End Encryption Keys</h2>
                <p className="text-xs text-[var(--bc-text-secondary)] leading-relaxed">
                  BetterChat uses browser-native Web Crypto API (ECDH P-256 + HKDF-SHA-256 +
                  AES-256-GCM + ECDSA P-256 signatures). Private keys are generated non-extractable
                  and remain inside this device&apos;s IndexedDB.
                </p>
                <div className="p-3.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] font-mono text-xs break-all">
                  {deviceKeys?.fingerprint || 'Generating key…'}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await rotateMyKeys();
                    setNotice('New device identity keys generated and published.');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Rotate Device Keys</span>
                </button>
              </div>

              <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-3">
                <h3 className="font-display text-sm font-semibold">Registered Devices</h3>
                {devices.length === 0 ? (
                  <p className="text-xs text-[var(--bc-text-muted)]">No registered devices found.</p>
                ) : (
                  <div className="divide-y divide-[var(--bc-border)]">
                    {devices.map((dev) => (
                      <div key={dev.deviceId} className="py-3 flex items-center justify-between gap-4 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium truncate">
                            {dev.label} {dev.deviceId === deviceKeys?.deviceId ? '(Current)' : ''}
                          </p>
                          <p className="font-mono text-[11px] text-[var(--bc-text-muted)] truncate">
                            {dev.fingerprint || dev.deviceId} · {dev.revoked ? 'Revoked' : 'Active'}
                          </p>
                        </div>
                        {!dev.revoked && dev.deviceId !== deviceKeys?.deviceId && user && (
                          <button
                            type="button"
                            onClick={() =>
                              void updateDoc(doc(db, 'users', user.uid, 'devices', dev.deviceId), {
                                revoked: true,
                              })
                            }
                            className="px-3 py-1 rounded-lg border border-rose-500/30 text-rose-400 cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {isDesktopStorage && (
                <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <HardDrive className="w-5 h-5 text-[var(--bc-text-secondary)] shrink-0" />
                      <div>
                        <h3 className="font-display text-sm font-semibold">
                          Windows Attachment Storage (Altare U3)
                        </h3>
                        <p className="text-xs text-[var(--bc-text-muted)]">
                          Private bucket <span className="font-mono">{desktopStorageStatus?.bucket || 'betterchat-attachments'}</span> via{' '}
                          <span className="font-mono">u3.altare.global</span>
                        </p>
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border ${
                        desktopStorageStatus?.configured
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                      }`}
                    >
                      {desktopStorageStatus?.configured ? (
                        <>
                          <CheckCircle2 className="w-3 h-3" />
                          <span>
                            {desktopStorageStatus.source === 'safeStorage'
                              ? 'Encrypted (Windows DPAPI)'
                              : 'Environment Key Active'}
                          </span>
                        </>
                      ) : (
                        <span>Not Configured</span>
                      )}
                    </span>
                  </div>

                  {desktopConnCheck && (
                    <div
                      className={`p-3 rounded-xl border text-xs ${
                        desktopConnCheck.ok
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                      }`}
                    >
                      {desktopConnCheck.message}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={() => requestDesktopStorageSetupOpen()}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium hover:opacity-90 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>
                        {desktopStorageStatus?.configured ? 'Update Credentials' : 'Configure Storage'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={testingDesktopConn}
                      onClick={async () => {
                        setTestingDesktopConn(true);
                        setDesktopConnCheck(null);
                        try {
                          const res = await testDesktopStorageConnection();
                          setDesktopConnCheck(res);
                          const refreshed = await getDesktopStorageStatus();
                          setDesktopStorageStatus(refreshed);
                        } catch (err) {
                          setDesktopConnCheck({
                            ok: false,
                            httpStatus: 0,
                            code: 'desktop/test-failed',
                            message: err instanceof Error ? err.message : 'Unable to test connection.',
                          });
                        } finally {
                          setTestingDesktopConn(false);
                        }
                      }}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] disabled:opacity-50 cursor-pointer"
                    >
                      {testingDesktopConn ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Test Connection</span>
                    </button>

                    {desktopStorageStatus?.source === 'safeStorage' && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const next = await clearDesktopStorageCredentials();
                            setDesktopStorageStatus(next);
                            setDesktopConnCheck(null);
                            setNotice('Saved Altare U3 credentials removed from this Windows device.');
                          } catch (err) {
                            setDesktopConnCheck({
                              ok: false,
                              httpStatus: 0,
                              code: 'desktop/clear-failed',
                              message: err instanceof Error ? err.message : 'Unable to remove saved keys.',
                            });
                          }
                        }}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-rose-500/30 text-rose-400 text-xs hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Local Keys</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'accessibility' && (
            <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 divide-y divide-[var(--bc-border)]">
              <Toggle
                label="Startup animation"
                desc="Display the animated BetterChat geometric B logo when opening."
                checked={settings.startupAnimation}
                onChange={(v) => void updateUserSettings({ startupAnimation: v })}
              />
              <Toggle
                label="Startup sound"
                desc="Play the synthesized welcome chord during launch."
                checked={settings.startupSound}
                onChange={(v) => void updateUserSettings({ startupSound: v })}
              />
              <Toggle
                label="Reduced motion"
                desc="Minimize transitions and UI animations throughout the workspace."
                checked={settings.reducedMotion}
                onChange={(v) => void updateUserSettings({ reducedMotion: v })}
              />
            </div>
          )}

          {tab === 'updates' && (
            <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-semibold">Updates</h2>
                  <p className="text-xs text-[var(--bc-text-muted)] mt-0.5">
                    {updater.mode === 'installed'
                      ? 'Automatic updates via official GitHub Releases.'
                      : updater.mode === 'portable'
                        ? 'Portable build — check for new releases and download manually.'
                        : 'Automatic installation runs in the installed Windows desktop app.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={
                    updater.status === 'checking' ||
                    updater.status === 'downloading' ||
                    updater.status === 'verifying' ||
                    updater.status === 'installing'
                  }
                  onClick={() => void checkForUpdates()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
                >
                  {updater.status === 'checking' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {updater.status === 'checking' ? 'Checking...' : 'Check for Updates'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                  <p className="text-[11px] text-[var(--bc-text-muted)]">Current version</p>
                  <p className="font-mono text-sm font-semibold mt-0.5">
                    v{updater.currentVersion}
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                  <p className="text-[11px] text-[var(--bc-text-muted)]">Latest available</p>
                  <p className="font-mono text-sm font-semibold mt-0.5">
                    {updater.latestVersion ? `v${updater.latestVersion}` : '—'}
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                  <p className="text-[11px] text-[var(--bc-text-muted)]">Status</p>
                  <p className="text-xs font-medium mt-1">{updater.statusMessage}</p>
                </div>
                <div className="p-4 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                  <p className="text-[11px] text-[var(--bc-text-muted)]">Last checked</p>
                  <p className="text-xs font-mono mt-1">
                    {updater.lastCheckedAt
                      ? new Date(updater.lastCheckedAt).toLocaleString()
                      : 'Never'}
                  </p>
                </div>
              </div>

              {(updater.status === 'downloading' ||
                updater.status === 'verifying' ||
                updater.status === 'installing') && (
                <div className="p-4 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{updater.statusMessage}</span>
                    </span>
                    <span className="font-mono">{updater.percent.toFixed(1)}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[var(--bc-border)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--bc-accent)] rounded-full transition-[width] duration-200 ease-out"
                      style={{ width: `${Math.max(0, Math.min(100, updater.percent))}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-[var(--bc-text-muted)]">
                    <span>
                      {formatBytes(updater.downloadedBytes)}
                      {updater.downloadSize ? ` / ${formatBytes(updater.downloadSize)}` : ''}
                    </span>
                    <span>{formatSpeed(updater.bytesPerSecond)}</span>
                  </div>
                </div>
              )}

              {updater.error && updater.status === 'error' && (
                <div className="p-3.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs text-[var(--bc-text-secondary)]">
                  {updater.error}
                </div>
              )}

              <div className="flex flex-wrap gap-2.5">
                {updater.status === 'available' && updater.canAutoUpdate && (
                  <button
                    type="button"
                    onClick={() => void downloadUpdate()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    <span>
                      Update Now
                      {updater.downloadSize ? ` (${formatBytes(updater.downloadSize)})` : ''}
                    </span>
                  </button>
                )}

                {updater.status === 'downloading' && (
                  <button
                    type="button"
                    onClick={() => void cancelDownload()}
                    className="px-4 py-2 rounded-xl text-xs font-medium border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                  >
                    Cancel Download
                  </button>
                )}

                {updater.status === 'downloaded' && (
                  <button
                    type="button"
                    onClick={() => void quitAndInstall()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restart &amp; Install</span>
                  </button>
                )}

                {(updater.status === 'available' || updater.status === 'downloaded') && (
                  <button
                    type="button"
                    onClick={openUpdateModal}
                    className="px-4 py-2 rounded-xl text-xs font-medium border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                  >
                    View Update Details
                  </button>
                )}

                {updater.isPackaged ? (
                  <button
                    type="button"
                    onClick={() => void openReleasesPage(updater.releaseUrl)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>GitHub Releases</span>
                  </button>
                ) : (
                  <a
                    href={updater.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>GitHub Releases</span>
                  </a>
                )}
              </div>

              {updater.releaseNotes && (
                <div className="space-y-2 pt-2 border-t border-[var(--bc-border)]">
                  <p className="text-xs font-medium text-[var(--bc-text-secondary)]">
                    Release notes
                  </p>
                  <div className="max-h-48 overflow-y-auto rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] p-4 text-xs text-[var(--bc-text-secondary)] whitespace-pre-wrap leading-relaxed">
                    {updater.releaseNotes}
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-[var(--bc-border)]">
                <Toggle
                  label="Check for updates automatically"
                  desc="Check GitHub Releases once each time BetterChat starts."
                  checked={updater.autoCheckEnabled}
                  onChange={(next) => void setAutoCheckEnabled(next)}
                />
              </div>
            </div>
          )}

          {tab === 'about' && (
            <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-6">
              <div className="flex items-center gap-4">
                <BetterChatLogo size={52} variant="tile" />
                <div>
                  <h2 className="font-display text-2xl font-semibold tracking-tight">
                    {BETTERCHAT_BRAND.name}
                  </h2>
                  <p className="text-sm text-[var(--bc-text-secondary)]">
                    Version {BETTERCHAT_BRAND.version} · {BETTERCHAT_BRAND.tagline}
                  </p>
                  <p className="text-xs text-[var(--bc-text-muted)] mt-0.5">
                    {BETTERCHAT_BRAND.creatorCredit}
                  </p>
                </div>
              </div>
              <div className="space-y-3 pt-4 border-t border-[var(--bc-border)] text-xs text-[var(--bc-text-secondary)] leading-relaxed">
                <p>
                  BetterChat is an original communication ecosystem designed for Windows desktop,
                  Android, and Web using shared Firebase backend infrastructure, client-side Web
                  Crypto end-to-end encryption, and WebRTC signaling.
                </p>
                <p>
                  <strong>Privacy:</strong> Personal email addresses and blocklists are stored in
                  owner-only Firestore documents isolated from public profiles. Private encryption
                  keys are never transmitted to or readable by the database.
                </p>
                <p>
                  <strong>Firebase Auth note:</strong> Google Sign-In is active out of the box. To
                  enable Gmail/Password signup and real email verification links, turn on
                  Email/Password inside Firebase Console → Authentication → Sign-in method.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
