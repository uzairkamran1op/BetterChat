import { LogOut, Wrench } from 'lucide-react';
import type { AppGlobalConfig } from '../../types/admin';
import { BETTERCHAT_BRAND } from '../../types';
import { BetterChatLogo } from './BetterChatLogo';

interface MaintenanceScreenProps {
  config: AppGlobalConfig;
  onSignOut: () => void;
}

function formatWindowTime(ts?: { toDate?: () => Date } | null): string | null {
  if (!ts || typeof ts.toDate !== 'function') return null;
  try {
    return ts.toDate().toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return null;
  }
}

export function MaintenanceScreen({ config, onSignOut }: MaintenanceScreenProps) {
  const startLabel = formatWindowTime(config.maintenanceStartAt);
  const endLabel = formatWindowTime(config.maintenanceEndAt);

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-6 bg-[var(--bc-canvas)] text-[var(--bc-text)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-8 text-center space-y-6 shadow-2xl">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface-muted)] flex items-center justify-center">
            <Wrench className="w-5 h-5 text-[var(--bc-text)]" />
          </div>
          <div className="flex items-center gap-2 text-[var(--bc-text-muted)]">
            <BetterChatLogo size={18} />
            <span className="text-[11px] font-medium uppercase tracking-[0.16em]">
              {BETTERCHAT_BRAND.name} · v{BETTERCHAT_BRAND.version}
            </span>
          </div>
        </div>

        <div className="space-y-2.5">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--bc-text)]">
            Scheduled Maintenance
          </h1>
          <p className="text-sm leading-relaxed text-[var(--bc-text-secondary)]">
            {config.maintenanceMessage ||
              'BetterChat is undergoing scheduled maintenance. Please check back shortly.'}
          </p>
        </div>

        {(startLabel || endLabel) && (
          <div className="rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface-muted)] px-4 py-3 text-xs text-[var(--bc-text-secondary)] space-y-1">
            {startLabel && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--bc-text-muted)]">Started</span>
                <span className="font-mono">{startLabel}</span>
              </div>
            )}
            {endLabel && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--bc-text-muted)]">Expected back</span>
                <span className="font-mono">{endLabel}</span>
              </div>
            )}
          </div>
        )}

        <div className="pt-2 border-t border-[var(--bc-border)] flex items-center justify-between">
          <span className="text-[11px] text-[var(--bc-text-muted)]">
            Your conversations remain encrypted &amp; safe.
          </span>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--bc-border)] text-xs font-medium text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
