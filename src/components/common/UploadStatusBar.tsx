import { AlertCircle, Loader2, Lock, RotateCcw, X } from 'lucide-react';
import type { UploadProgressState } from '../../lib/firestoreService';
import { formatFileSize } from '../../lib/validation';

interface UploadStatusBarProps {
  uploading: boolean;
  fileName?: string;
  progress: UploadProgressState | null;
  error: string | null;
  canRetry?: boolean;
  encrypted?: boolean;
  onCancel?: () => void;
  onRetry?: () => void;
  onDismissError?: () => void;
}

export function UploadStatusBar({
  uploading,
  fileName,
  progress,
  error,
  canRetry,
  encrypted,
  onCancel,
  onRetry,
  onDismissError,
}: UploadStatusBarProps) {
  if (!uploading && !error) return null;

  return (
    <div className="px-5 py-2.5 border-t border-[var(--bc-border)] bg-[var(--bc-surface)] space-y-2 text-xs">
      {uploading && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[var(--bc-text-secondary)]" />
              {encrypted && <Lock className="w-3 h-3 shrink-0 text-emerald-500" />}
              <span className="truncate font-medium">
                {progress?.phase === 'encrypting'
                  ? `Encrypting ${fileName || 'file'} on device…`
                  : progress?.phase === 'finalizing'
                    ? `Finalizing ${fileName || 'file'}…`
                    : `Uploading ${fileName || 'file'}…`}
              </span>
            </div>
            <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11px] text-[var(--bc-text-secondary)] tabular-nums">
              {progress && progress.totalBytes > 0 && (
                <span>
                  {progress.percent}% ({formatFileSize(progress.bytesTransferred)} /{' '}
                  {formatFileSize(progress.totalBytes)})
                </span>
              )}
              {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  className="text-[var(--bc-text-muted)] hover:text-rose-400 cursor-pointer font-sans"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[var(--bc-surface-muted)] overflow-hidden">
            <div
              className="h-full bg-[var(--bc-accent)] transition-all duration-150"
              style={{ width: `${Math.max(4, progress?.percent ?? 0)}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start justify-between gap-3 text-rose-400">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="break-words leading-relaxed">{error}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canRetry && onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-rose-400/40 text-rose-300 hover:bg-rose-500/10 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            )}
            {onDismissError && (
              <button
                type="button"
                onClick={onDismissError}
                aria-label="Dismiss upload error"
                className="p-1 text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
