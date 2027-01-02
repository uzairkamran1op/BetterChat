import { LogOut, ShieldAlert } from 'lucide-react';
import type { UserModeration } from '../../types/admin';
import { BETTERCHAT_BRAND } from '../../types';
import { BetterChatLogo } from './BetterChatLogo';

interface BannedScreenProps {
  moderation: UserModeration;
  onSignOut: () => void;
}

export function BannedScreen({ moderation, onSignOut }: BannedScreenProps) {
  const isBanned = moderation.status === 'banned';
  const endsLabel =
    !isBanned && moderation.suspensionEndsAt && typeof moderation.suspensionEndsAt.toDate === 'function'
      ? moderation.suspensionEndsAt.toDate().toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : null;

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-6 bg-[var(--bc-canvas)] text-[var(--bc-text)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-8 text-center space-y-6 shadow-2xl">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-2xl border border-rose-500/30 bg-rose-500/10 flex items-center justify-center">
            <ShieldAlert className="w-5 h-5 text-rose-400" />
          </div>
          <div className="flex items-center gap-2 text-[var(--bc-text-muted)]">
            <BetterChatLogo size={18} />
            <span className="text-[11px] font-medium uppercase tracking-[0.16em]">
              {BETTERCHAT_BRAND.name} Moderation
            </span>
          </div>
        </div>

        <div className="space-y-2.5">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--bc-text)]">
            {isBanned ? 'Account Permanently Banned' : 'Account Temporarily Suspended'}
          </h1>
          <p className="text-sm leading-relaxed text-[var(--bc-text-secondary)]">
            {isBanned
              ? 'Your access to BetterChat has been permanently revoked by an administrator.'
              : 'Your access to BetterChat has been temporarily suspended by an administrator.'}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface-muted)] p-4 text-left space-y-2 text-xs">
          <div>
            <span className="text-[var(--bc-text-muted)] uppercase tracking-wider text-[10px]">
              Reason
            </span>
            <p className="mt-0.5 text-[var(--bc-text)] leading-relaxed">
              {moderation.reason || 'Violation of BetterChat community standards.'}
            </p>
          </div>
          {endsLabel && (
            <div className="pt-2 border-t border-[var(--bc-border)] flex items-center justify-between">
              <span className="text-[var(--bc-text-muted)]">Suspension expires</span>
              <span className="font-mono text-[var(--bc-text)]">{endsLabel}</span>
            </div>
          )}
        </div>

        <p className="text-[11px] text-[var(--bc-text-muted)] leading-relaxed">
          Your account records have been preserved and not deleted. If you believe this action was
          taken in error, contact a BetterChat administrator.
        </p>

        <button
          type="button"
          onClick={onSignOut}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface-muted)] text-sm font-medium text-[var(--bc-text)] hover:bg-[var(--bc-border)]/40 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </div>
    </div>
  );
}
