import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Info, Megaphone, Sparkles, Wrench, X } from 'lucide-react';
import type { AdminAnnouncement, AnnouncementType } from '../../types/admin';
import { playWelcomeAnnouncementSound } from '../../lib/audio';
import { BetterChatLogo } from './BetterChatLogo';

interface AnnouncementModalProps {
  announcement: AdminAnnouncement | null;
  soundEnabled: boolean;
  onDismissSeen: (announcementId: string) => void;
}

const TYPE_META: Record<
  AnnouncementType,
  { label: string; icon: typeof Info; accentClass: string }
> = {
  info: {
    label: 'Announcement',
    icon: Megaphone,
    accentClass: 'border-[var(--bc-border)] text-[var(--bc-text-secondary)]',
  },
  important: {
    label: 'Important',
    icon: AlertTriangle,
    accentClass: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
  },
  maintenance: {
    label: 'Maintenance',
    icon: Wrench,
    accentClass: 'border-rose-500/40 bg-rose-500/10 text-rose-400',
  },
  update: {
    label: 'Update',
    icon: Sparkles,
    accentClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
  },
};

const playedIds = new Set<string>();

export function AnnouncementModal({
  announcement,
  soundEnabled,
  onDismissSeen,
}: AnnouncementModalProps) {
  const [bannerError, setBannerError] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const dismissingRef = useRef<string | null>(null);

  useEffect(() => {
    setBannerError(false);
    if (!announcement) return;
    dismissingRef.current = null;
    closeBtnRef.current?.focus({ preventScroll: true });

    if (soundEnabled && announcement.playSound && !playedIds.has(announcement.id)) {
      playedIds.add(announcement.id);
      void playWelcomeAnnouncementSound(true);
    }
  }, [announcement, soundEnabled]);

  const handleClose = useCallback(() => {
    if (!announcement) return;
    if (dismissingRef.current === announcement.id) return;
    dismissingRef.current = announcement.id;
    onDismissSeen(announcement.id);
  }, [announcement, onDismissSeen]);

  useEffect(() => {
    if (!announcement) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [announcement, handleClose]);

  if (!announcement) return null;

  const meta = TYPE_META[announcement.type] || TYPE_META.info;
  const Icon = meta.icon;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bc-ann-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/75 backdrop-blur-md"
    >
      <div className="relative w-full max-w-[480px] max-h-[90dvh] overflow-y-auto rounded-2xl border border-white/12 bg-[#0A0A0C] text-white shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
        {announcement.bannerUrl && !bannerError && (
          <div className="relative h-40 w-full overflow-hidden border-b border-white/10 bg-zinc-900">
            <img
              src={announcement.bannerUrl}
              alt={announcement.title}
              referrerPolicy="no-referrer"
              onError={() => setBannerError(true)}
              className="w-full h-full object-cover"
            />
          </div>
        )}

        <button
          ref={closeBtnRef}
          type="button"
          onClick={handleClose}
          aria-label="Close announcement"
          className="absolute top-4 right-4 w-9 h-9 rounded-full inline-flex items-center justify-center bg-black/60 text-neutral-300 hover:text-white hover:bg-black/80 border border-white/10 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="p-7 sm:p-8 space-y-5">
          <div className="flex items-center justify-between gap-3 pr-10">
            <div className="flex items-center gap-2 text-neutral-400">
              <BetterChatLogo size={18} />
              <span className="text-[11px] font-medium uppercase tracking-[0.16em]">
                BetterChat
              </span>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium ${meta.accentClass}`}
            >
              <Icon className="w-3 h-3" />
              {meta.label}
            </span>
          </div>

          <div className="space-y-3">
            <h2
              id="bc-ann-title"
              className="font-display text-xl sm:text-2xl font-semibold tracking-tight leading-snug"
            >
              {announcement.title}
            </h2>
            <p className="text-sm leading-relaxed text-neutral-300 whitespace-pre-wrap break-words">
              {announcement.body}
            </p>
          </div>

          <div className="pt-4 border-t border-white/10 flex items-center justify-between gap-4">
            <span className="text-[11px] text-neutral-500">
              Closing marks this announcement as read across all devices.
            </span>
            <button
              type="button"
              onClick={handleClose}
              className="shrink-0 inline-flex items-center justify-center px-5 py-2 rounded-xl text-sm font-medium bg-white text-black hover:opacity-85 transition-opacity cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
