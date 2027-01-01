import { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, LogOut, Mail, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { BETTERCHAT_BRAND } from '../../types';
import { BetterChatLogo } from '../common/BetterChatLogo';

export function VerifyEmailScreen() {
  const { user, resendVerificationEmail, refreshVerificationStatus, logout } = useAuth();
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleCheck = async () => {
    setChecking(true);
    setFeedback(null);
    try {
      const verified = await refreshVerificationStatus();
      if (!verified) {
        setFeedback({
          type: 'err',
          text: 'Your email is not verified yet. Open the verification link sent by Firebase to your Gmail inbox, then refresh again.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to check verification status.',
      });
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    setResending(true);
    setFeedback(null);
    try {
      await resendVerificationEmail();
      setFeedback({
        type: 'ok',
        text: 'Verification email sent. Check your inbox and spam folder.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not resend verification email.',
      });
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--bc-canvas)] text-[var(--bc-text)] p-6">
      <div className="max-w-md w-full rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-8 space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <BetterChatLogo size={26} />
            <span className="font-display font-semibold text-base tracking-tight">
              {BETTERCHAT_BRAND.name}
            </span>
          </div>
          <span className="text-xs text-[var(--bc-text-muted)]">Email verification</span>
        </div>

        <div className="w-12 h-12 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface-muted)] flex items-center justify-center">
          <Mail className="w-5 h-5" />
        </div>

        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Verify your Gmail address
          </h1>
          <p className="text-sm text-[var(--bc-text-secondary)] leading-relaxed">
            Firebase sent a real verification link to{' '}
            <span className="font-medium text-[var(--bc-text)]">{user?.email}</span>. Click the
            link inside that message to activate your BetterChat account.
          </p>
        </div>

        {feedback && (
          <div
            className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-xs leading-relaxed ${
              feedback.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <div className="space-y-3">
          <button
            type="button"
            onClick={handleCheck}
            disabled={checking}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
          >
            {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            <span>I have verified — refresh status</span>
          </button>

          <button
            type="button"
            onClick={handleResend}
            disabled={resending}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-medium border border-[var(--bc-border)] bg-transparent text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer disabled:opacity-50"
          >
            {resending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
            <span>Resend verification link</span>
          </button>
        </div>

        <div className="pt-4 border-t border-[var(--bc-border)] flex items-center justify-between text-xs">
          <span className="text-[var(--bc-text-muted)]">{BETTERCHAT_BRAND.tagline}</span>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1.5 text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
