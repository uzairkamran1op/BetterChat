import { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fullNameSchema, usernameSchema } from '../../lib/validation';
import { BETTERCHAT_BRAND } from '../../types';
import { BetterChatLogo } from '../common/BetterChatLogo';

export function OnboardingScreen() {
  const { user, completeOnboarding, checkUsernameAvailable, logout } = useAuth();
  const [fullName, setFullName] = useState(user?.displayName || '');
  const [username, setUsername] = useState(() => {
    const base = (user?.email?.split('@')[0] || 'member').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 18);
    return base.length >= 3 ? base : `${base}_bc`;
  });
  const [status, setStatus] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const clean = username.trim();
    if (!usernameSchema.safeParse(clean).success) {
      setStatus('idle');
      return;
    }
    setStatus('checking');
    const timer = window.setTimeout(async () => {
      const ok = await checkUsernameAvailable(clean);
      setStatus(ok ? 'available' : 'taken');
    }, 300);
    return () => window.clearTimeout(timer);
  }, [username, checkUsernameAvailable]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const nRes = fullNameSchema.safeParse(fullName);
    if (!nRes.success) return setError(nRes.error.issues[0].message);
    const uRes = usernameSchema.safeParse(username);
    if (!uRes.success) return setError(uRes.error.issues[0].message);
    if (status === 'taken') return setError('That username is already taken.');

    setSubmitting(true);
    try {
      await completeOnboarding(nRes.data, uRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bc-canvas)] text-[var(--bc-text)] p-6">
      <div className="max-w-md w-full rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-8 space-y-6">
        <div className="flex items-center gap-2.5">
          <BetterChatLogo size={28} />
          <span className="font-display font-semibold text-lg tracking-tight">
            {BETTERCHAT_BRAND.name}
          </span>
        </div>

        <div className="space-y-1.5">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Claim your identity
          </h1>
          <p className="text-sm text-[var(--bc-text-secondary)]">
            Choose how friends find you across BetterChat. Your username is globally unique.
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
              Display name
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              maxLength={80}
              required
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
                Unique username
              </label>
              {status === 'checking' && <span className="text-[11px] text-[var(--bc-text-muted)]">Checking…</span>}
              {status === 'available' && <span className="text-[11px] text-emerald-500">Available</span>}
              {status === 'taken' && <span className="text-[11px] text-rose-500">Taken</span>}
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[var(--bc-text-muted)] font-mono">
                @
              </span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
                maxLength={24}
                required
                className="w-full pl-8 pr-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm font-mono focus:outline-none focus:border-[var(--bc-accent)]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || status === 'taken'}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Continue</span>}
            {!submitting && <ArrowRight className="w-4 h-4" />}
          </button>
        </form>

        <div className="pt-3 border-t border-[var(--bc-border)] flex items-center justify-between text-xs text-[var(--bc-text-muted)]">
          <span>{BETTERCHAT_BRAND.tagline}</span>
          <button
            type="button"
            onClick={() => void logout()}
            className="hover:text-[var(--bc-text)] cursor-pointer"
          >
            Switch account
          </button>
        </div>
      </div>
    </div>
  );
}
