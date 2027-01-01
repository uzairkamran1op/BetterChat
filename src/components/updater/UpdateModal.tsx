import { useEffect } from 'react';
import { ArrowDownToLine, ExternalLink, Loader2, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useUpdater } from '../../context/UpdaterContext';
import { formatBytes, formatSpeed } from '../../types/updater';
import { BetterChatLogo } from '../common/BetterChatLogo';

export function UpdateModal() {
  const {
    state,
    modalOpen,
    dismissModal,
    downloadUpdate,
    cancelDownload,
    quitAndInstall,
    checkForUpdates,
    openReleasesPage,
  } = useUpdater();

  const isBusy =
    state.status === 'downloading' ||
    state.status === 'verifying' ||
    state.status === 'installing';

  useEffect(() => {
    if (!modalOpen || isBusy) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismissModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, isBusy, dismissModal]);

  if (!modalOpen) return null;

  const pct = Math.max(0, Math.min(100, Math.round(state.percent * 10) / 10));
  const speed = formatSpeed(state.bytesPerSecond);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bc-update-title"
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-md transition-opacity duration-200"
    >
      <div className="relative w-full max-w-[480px] max-h-[90dvh] overflow-y-auto rounded-2xl border border-white/12 bg-[#08080A] text-white shadow-[0_28px_90px_rgba(0,0,0,0.65)] p-7 sm:p-9 bc-animate-rise">
        {!isBusy && (
          <button
            type="button"
            onClick={dismissModal}
            aria-label="Close update dialog"
            className="absolute top-4 right-4 w-9 h-9 rounded-full inline-flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="flex flex-col gap-6">
          {/* Header */}
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl border border-white/12 bg-[#101013] flex items-center justify-center shrink-0">
              <BetterChatLogo size={24} className="text-white" />
            </div>
            <div className="min-w-0 pr-8">
              <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-500 font-medium">
                BetterChat Update
              </p>
              <h2 id="bc-update-title" className="font-display text-xl font-semibold tracking-tight text-white">
                {state.status === 'downloaded'
                  ? 'Update Ready to Install'
                  : state.status === 'downloading'
                    ? 'Downloading Update...'
                    : state.status === 'verifying'
                      ? state.statusMessage
                      : state.status === 'installing'
                        ? 'Restarting BetterChat...'
                        : state.status === 'error'
                          ? 'Update Could Not Complete'
                          : 'A New Version Is Available'}
              </h2>
            </div>
          </div>

          {/* Version Summary */}
          <div className="grid grid-cols-2 gap-3 p-4 rounded-xl border border-white/10 bg-[#101013]">
            <div>
              <p className="text-[11px] text-zinc-500">Current version</p>
              <p className="font-mono text-sm font-medium text-zinc-200 mt-0.5">
                v{state.currentVersion}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-zinc-500">
                {state.latestVersion ? 'New version' : 'Status'}
              </p>
              <p className="font-mono text-sm font-semibold text-white mt-0.5">
                {state.latestVersion ? `v${state.latestVersion}` : 'Checking...'}
              </p>
            </div>
            {state.downloadSize ? (
              <div className="col-span-2 pt-3 border-t border-white/10 flex items-center justify-between text-xs text-zinc-400">
                <span>Package size</span>
                <span className="font-mono text-zinc-200">{formatBytes(state.downloadSize)}</span>
              </div>
            ) : null}
          </div>

          {/* Live Download / Verification Progress */}
          {(state.status === 'downloading' ||
            state.status === 'verifying' ||
            state.status === 'installing') && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-300 inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                  <span>{state.statusMessage}</span>
                </span>
                <span className="font-mono font-medium text-white">{pct.toFixed(1)}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-white rounded-full transition-[width] duration-200 ease-out"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
                <span>
                  {formatBytes(state.downloadedBytes)}
                  {state.downloadSize ? ` / ${formatBytes(state.downloadSize)}` : ''}
                </span>
                <span>{speed}</span>
              </div>
            </div>
          )}

          {/* Error state */}
          {state.status === 'error' && state.error && (
            <div className="p-3.5 rounded-xl border border-white/12 bg-[#101013] text-xs text-zinc-300 leading-relaxed">
              {state.error}
            </div>
          )}

          {/* Release notes */}
          {state.releaseNotes && state.status !== 'downloading' && state.status !== 'installing' && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-zinc-400">Release notes</p>
              <div className="max-h-40 overflow-y-auto rounded-xl border border-white/10 bg-[#101013] p-4 text-xs text-zinc-300 whitespace-pre-wrap leading-relaxed">
                {state.releaseNotes}
              </div>
            </div>
          )}

          {/* Portable Mode Notice */}
          {state.isPortable && state.status === 'available' && (
            <p className="text-xs text-zinc-400 leading-relaxed">
              You are running the BetterChat Portable build. Automatic in-place updates are only supported on the installed Windows version—download the latest release manually from GitHub.
            </p>
          )}

          {/* Actions */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-2">
            {state.status === 'downloading' && (
              <button
                type="button"
                onClick={() => void cancelDownload()}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-sm font-medium border border-white/15 text-zinc-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
              >
                Cancel Download
              </button>
            )}

            {!isBusy && (
              <button
                type="button"
                onClick={dismissModal}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-sm font-medium border border-white/15 text-zinc-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
              >
                Later
              </button>
            )}

            {state.status === 'available' && state.canAutoUpdate && (
              <button
                type="button"
                onClick={() => void downloadUpdate()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-white text-black hover:bg-zinc-200 transition-colors cursor-pointer"
              >
                <ArrowDownToLine className="w-4 h-4" />
                <span>Update Now</span>
              </button>
            )}

            {state.status === 'available' && !state.canAutoUpdate && (
              state.isPackaged ? (
                <button
                  type="button"
                  onClick={() => void openReleasesPage(state.releaseUrl)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-white text-black hover:bg-zinc-200 transition-colors cursor-pointer"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Download Release</span>
                </button>
              ) : (
                <a
                  href={state.releaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-white text-black hover:bg-zinc-200 transition-colors"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Download Release</span>
                </a>
              )
            )}

            {state.status === 'downloaded' && (
              <button
                type="button"
                onClick={() => void quitAndInstall()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-white text-black hover:bg-zinc-200 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Restart &amp; Install</span>
              </button>
            )}

            {state.status === 'error' && (
              <>
                {state.isPackaged ? (
                  <button
                    type="button"
                    onClick={() => void openReleasesPage(state.releaseUrl)}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border border-white/15 text-zinc-200 hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Open Releases</span>
                  </button>
                ) : (
                  <a
                    href={state.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border border-white/15 text-zinc-200 hover:bg-white/5 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Open Releases</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => void checkForUpdates()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-white text-black hover:bg-zinc-200 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Retry</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
