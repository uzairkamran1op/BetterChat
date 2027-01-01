import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import {
  Accessibility,
  Bell,
  Info,
  LogOut,
  Palette,
  RefreshCw,
  Shield,
  Trash2,
  User,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { db } from '../../lib/firebase';
import {
  BETTERCHAT_BRAND,
  type AccentOption,
  type DeviceRecord,
  type FontSizeOption,
} from '../../types';
import { BetterChatLogo } from '../common/BetterChatLogo';

type SettingsTab =
  | 'account'
  | 'appearance'
  | 'notifications'
  | 'privacy'
  | 'security'
  | 'accessibility'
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

  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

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
