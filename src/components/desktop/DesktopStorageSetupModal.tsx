import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  DESKTOP_STORAGE_SETUP_EVENT,
  getDesktopStorageStatus,
  isDesktopStorageSupported,
  saveDesktopStorageCredentials,
  testDesktopStorageConnection,
  type DesktopConnectionResult,
  type DesktopStorageStatus,
} from '../../lib/storageApi';

interface DesktopStorageSetupModalProps {
  enabled: boolean;
  onConfigured?: (status: DesktopStorageStatus) => void;
}

export function DesktopStorageSetupModal({
  enabled,
  onConfigured,
}: DesktopStorageSetupModalProps) {
  const isDesktop = isDesktopStorageSupported();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<DesktopStorageStatus | null>(null);
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connectionResult, setConnectionResult] = useState<DesktopConnectionResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dismissedForSession, setDismissedForSession] = useState(false);

  const refreshStatus = useCallback(async () => {
    if (!isDesktop) return null;
    try {
      const next = await getDesktopStorageStatus();
      setStatus(next);
      return next;
    } catch {
      return null;
    }
  }, [isDesktop]);

  useEffect(() => {
    if (!isDesktop || !enabled) return;
    let active = true;
    void refreshStatus().then((next) => {
      if (!active || !next) return;
      if (!next.configured && !dismissedForSession) {
        setOpen(true);
      }
    });
    return () => {
      active = false;
    };
  }, [isDesktop, enabled, dismissedForSession, refreshStatus]);

  useEffect(() => {
    if (!isDesktop) return;
    const handleOpen = () => {
      setErrorMsg(null);
      setConnectionResult(null);
      void refreshStatus();
      setOpen(true);
    };
    window.addEventListener(DESKTOP_STORAGE_SETUP_EVENT, handleOpen);
    return () => window.removeEventListener(DESKTOP_STORAGE_SETUP_EVENT, handleOpen);
  }, [isDesktop, refreshStatus]);

  if (!isDesktop || !open) return null;

  const handleClose = () => {
    setAccessKeyId('');
    setSecretAccessKey('');
    setShowSecret(false);
    setErrorMsg(null);
    setDismissedForSession(true);
    setOpen(false);
  };

  const handleTest = async () => {
    setErrorMsg(null);
    setConnectionResult(null);
    setTesting(true);
    try {
      const hasInputs = accessKeyId.trim().length > 0 || secretAccessKey.trim().length > 0;
      const result = await testDesktopStorageConnection(
        hasInputs
          ? {
              accessKeyId: accessKeyId.trim(),
              secretAccessKey: secretAccessKey.trim(),
            }
          : undefined,
      );
      setConnectionResult(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to test bucket connection.');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setConnectionResult(null);

    if (!accessKeyId.trim() || !secretAccessKey.trim()) {
      setErrorMsg('Enter both your Altare U3 Access Key ID and Secret Access Key.');
      return;
    }

    setSaving(true);
    try {
      const res = await saveDesktopStorageCredentials({
        accessKeyId: accessKeyId.trim(),
        secretAccessKey: secretAccessKey.trim(),
      });
      setStatus(res.status);
      setConnectionResult(res.connection);
      if (res.ok) {
        // Clear secrets from React memory immediately after encrypting via Electron safeStorage
        setAccessKeyId('');
        setSecretAccessKey('');
        setShowSecret(false);
        onConfigured?.(res.status);
      } else {
        setErrorMsg(res.connection.message);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to encrypt and save credentials.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="desktop-storage-setup-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-[var(--bc-text)] shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-[var(--bc-border)]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5 text-[var(--bc-text)]" />
            </div>
            <div>
              <h2 id="desktop-storage-setup-title" className="font-display text-lg font-semibold">
                Windows Attachment Storage Setup
              </h2>
              <p className="text-xs text-[var(--bc-text-muted)]">
                Connect this PC directly to your private Altare U3 bucket.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close storage setup"
            className="p-1.5 rounded-lg text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-5">
          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] col-span-2">
              <p className="text-[10px] uppercase tracking-wider text-[var(--bc-text-muted)]">
                Endpoint
              </p>
              <p className="font-mono mt-0.5 truncate">{status?.endpoint || 'https://u3.altare.global'}</p>
            </div>
            <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
              <p className="text-[10px] uppercase tracking-wider text-[var(--bc-text-muted)]">
                Region
              </p>
              <p className="font-mono mt-0.5">{status?.region || 'auto'}</p>
            </div>
            <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] col-span-3 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[var(--bc-text-muted)]">
                  Private Bucket
                </p>
                <p className="font-mono mt-0.5">{status?.bucket || 'betterchat-attachments'}</p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-400">
                <Lock className="w-3.5 h-3.5" />
                <span>Private</span>
              </span>
            </div>
          </div>

          {status?.encryptionAvailable === false && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs leading-relaxed">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                OS credential encryption (Windows DPAPI / Electron safeStorage) is unavailable on this
                system. BetterChat will not store keys in plaintext.
              </span>
            </div>
          )}

          <div className="space-y-3.5">
            <div>
              <label
                htmlFor="altare-access-key-id"
                className="block text-xs font-medium text-[var(--bc-text-secondary)] mb-1.5"
              >
                Altare U3 Access Key ID
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[var(--bc-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="altare-access-key-id"
                  type="text"
                  value={accessKeyId}
                  onChange={(e) => setAccessKeyId(e.target.value)}
                  placeholder={status?.configured ? 'Configured locally (enter new key to replace)' : 'Enter Access Key ID'}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm font-mono focus:outline-none focus:border-[var(--bc-accent)]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="altare-secret-access-key"
                className="block text-xs font-medium text-[var(--bc-text-secondary)] mb-1.5"
              >
                Altare U3 Secret Access Key
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--bc-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="altare-secret-access-key"
                  type={showSecret ? 'text' : 'password'}
                  value={secretAccessKey}
                  onChange={(e) => setSecretAccessKey(e.target.value)}
                  placeholder={status?.configured ? 'Encrypted on this PC (enter new secret to replace)' : 'Enter Secret Access Key'}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm font-mono focus:outline-none focus:border-[var(--bc-accent)]"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  aria-label={showSecret ? 'Hide secret key' : 'Show secret key'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] cursor-pointer"
                >
                  {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs text-[var(--bc-text-secondary)] leading-relaxed">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            <span>
              Saved locally via Windows DPAPI encryption (Electron <span className="font-mono">safeStorage</span>).
              Never stored in plaintext JSON, browser storage, Firestore, logs, or the BetterChat EXE.
            </span>
          </div>

          {connectionResult && (
            <div
              className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-xs leading-relaxed ${
                connectionResult.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              }`}
            >
              {connectionResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-medium">
                  {connectionResult.ok ? 'Bucket Connection Verified' : 'Bucket Connection Failed'}
                </p>
                <p className="opacity-90 mt-0.5">{connectionResult.message}</p>
              </div>
            </div>
          )}

          {errorMsg && !connectionResult && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs leading-relaxed">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2">
            <button
              type="button"
              disabled={testing || saving}
              onClick={() => void handleTest()}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] disabled:opacity-50 cursor-pointer"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>Test Connection</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] text-xs text-[var(--bc-text-secondary)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
              >
                {connectionResult?.ok || status?.configured ? 'Done' : 'Skip for Now'}
              </button>
              <button
                type="submit"
                disabled={saving || testing || status?.encryptionAvailable === false}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Verify &amp; Save Locally</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
