import { useState } from 'react';
import { CheckCircle2, Flag, Loader2, X } from 'lucide-react';
import { submitUserReport } from '../../lib/adminService';

const REPORT_REASONS = [
  'Harassment or bullying',
  'Spam or unwanted solicitation',
  'Impersonation or scam',
  'Threats or harmful content',
  'Inappropriate content',
  'Other',
];

export interface ReportTarget {
  reportedUid: string;
  reportedLabel: string;
  targetType: 'user' | 'message';
  conversationId?: string;
  groupId?: string;
  serverId?: string;
  channelId?: string;
  messageId?: string;
  messageExcerpt?: string;
}

interface ReportModalProps {
  target: ReportTarget | null;
  onClose: () => void;
}

export function ReportModal({ target, onClose }: ReportModalProps) {
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  if (!target) return null;

  const handleClose = () => {
    setReason(REPORT_REASONS[0]);
    setDetails('');
    setError(null);
    setSubmitted(false);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await submitUserReport({
        reportedUid: target.reportedUid,
        targetType: target.targetType,
        reason,
        details,
        conversationId: target.conversationId,
        groupId: target.groupId,
        serverId: target.serverId,
        channelId: target.channelId,
        messageId: target.messageId,
        messageExcerpt: target.messageExcerpt,
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bc-report-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-[var(--bc-text)] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--bc-border)]">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-[var(--bc-text-muted)]" />
            <h2 id="bc-report-title" className="text-sm font-semibold">
              Report {target.targetType === 'message' ? 'Message' : 'User'}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close report dialog"
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submitted ? (
          <div className="p-6 text-center space-y-4">
            <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-semibold">Report submitted</p>
              <p className="text-xs text-[var(--bc-text-secondary)]">
                Administrators will review only the details explicitly included in this report.
              </p>
            </div>
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <p className="text-xs text-[var(--bc-text-secondary)] leading-relaxed">
              Reporting <strong className="text-[var(--bc-text)]">{target.reportedLabel}</strong>.
              Your private conversations stay end-to-end encrypted — administrators only see the
              content explicitly submitted below.
            </p>

            {target.messageExcerpt && (
              <div className="rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface-muted)] p-3 text-xs space-y-1">
                <span className="text-[10px] uppercase tracking-wider text-[var(--bc-text-muted)]">
                  Submitted message excerpt
                </span>
                <p className="text-[var(--bc-text)] break-words whitespace-pre-wrap max-h-24 overflow-y-auto">
                  {target.messageExcerpt}
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--bc-text-secondary)]">Reason</label>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm text-[var(--bc-text)] focus:outline-none focus:border-[var(--bc-accent)]"
              >
                {REPORT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
                Additional context (optional)
              </label>
              <textarea
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Describe what happened..."
                className="w-full px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm text-[var(--bc-text)] focus:outline-none focus:border-[var(--bc-accent)] resize-none"
              />
            </div>

            {error && (
              <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Submit report
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
