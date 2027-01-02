import { Minus, Search, Square, X } from 'lucide-react';
import { isAndroidNative } from '../../lib/platform';
import { BETTERCHAT_BRAND } from '../../types';
import { BetterChatLogo } from '../common/BetterChatLogo';

interface TitleBarProps {
  onOpenSearch: () => void;
  onToggleMobileNav?: () => void;
}

interface ElectronBridge {
  minimize?: () => void;
  maximize?: () => void;
  close?: () => void;
}

export function TitleBar({ onOpenSearch }: TitleBarProps) {
  const bridge = (window as unknown as { betterchatDesktop?: ElectronBridge }).betterchatDesktop;
  const androidNative = isAndroidNative();

  const handleMinimize = () => {
    if (bridge?.minimize) {
      bridge.minimize();
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleMaximize = () => {
    if (bridge?.maximize) {
      bridge.maximize();
    } else if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const handleClose = () => {
    if (bridge?.close) {
      bridge.close();
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  };

  return (
    <header className="h-11 shrink-0 flex items-center justify-between gap-4 px-3.5 border-b border-[var(--bc-border)] bg-[var(--bc-surface)] bc-titlebar-drag select-none">
      {/* Zone 1: Single-line brand mark */}
      <div className="flex items-center gap-2 bc-titlebar-nodrag shrink-0">
        <BetterChatLogo size={18} />
        <span className="font-display font-semibold text-xs tracking-tight text-[var(--bc-text)] whitespace-nowrap">
          {BETTERCHAT_BRAND.name}
        </span>
      </div>

      {/* Zone 2: Global Search trigger */}
      <button
        type="button"
        onClick={onOpenSearch}
        className="bc-titlebar-nodrag hidden sm:flex items-center justify-between gap-4 w-full max-w-sm px-3 py-1.5 rounded-lg border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] hover:border-zinc-500/40 transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-2 truncate">
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Search users, friends, groups, servers…</span>
        </span>
        <kbd className="font-mono text-[10px] text-[var(--bc-text-muted)] shrink-0">Ctrl K</kbd>
      </button>

      {/* Zone 3: Desktop window controls (hidden on Android native) */}
      <div className="flex items-center gap-1 bc-titlebar-nodrag shrink-0">
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Search BetterChat"
          className="sm:hidden p-1.5 rounded-md text-[var(--bc-text-secondary)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" />
        </button>
        {!androidNative && (
          <>
            <button
              type="button"
              onClick={handleMinimize}
              aria-label="Minimize window"
              title="Minimize"
              className="p-1.5 rounded-md text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleMaximize}
              aria-label="Toggle fullscreen or maximize"
              title="Maximize"
              className="p-1.5 rounded-md text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer"
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close window"
              title="Close"
              className="p-1.5 rounded-md text-[var(--bc-text-secondary)] hover:text-white hover:bg-rose-600 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </header>
  );
}
