import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { playWelcomeAnnouncementSound } from '../../lib/audio';
import { BetterChatLogo } from '../common/BetterChatLogo';

interface WelcomeModalProps {
  isOpen: boolean;
  userId: string;
  soundEnabled: boolean;
  onClose: () => void;
}

const EXIT_DURATION_MS = 220;
const playedAnnouncementUids = new Set<string>();

export function WelcomeModal({ isOpen, userId, soundEnabled, onClose }: WelcomeModalProps) {
  const [rendered, setRendered] = useState(isOpen);
  const [visible, setVisible] = useState(false);
  const closingRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const finishClose = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
    }
    setVisible(false);
    exitTimerRef.current = window.setTimeout(() => {
      setRendered(false);
      closingRef.current = false;
      exitTimerRef.current = null;
    }, EXIT_DURATION_MS);
  }, []);

  const handleClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    onClose();
    finishClose();
  }, [onClose, finishClose]);

  useEffect(() => {
    if (isOpen) {
      closingRef.current = false;
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      setRendered(true);
      const raf = window.requestAnimationFrame(() => {
        setVisible(true);
        closeBtnRef.current?.focus({ preventScroll: true });
      });

      if (userId && !playedAnnouncementUids.has(userId)) {
        playedAnnouncementUids.add(userId);
        void playWelcomeAnnouncementSound(soundEnabled);
      }

      return () => {
        window.cancelAnimationFrame(raf);
      };
    }

    if (rendered && !closingRef.current) {
      finishClose();
    }
  }, [isOpen, userId, soundEnabled, rendered, finishClose]);

  useEffect(() => {
    if (!rendered) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rendered, handleClose]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  if (!rendered) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bc-welcome-title"
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/75 backdrop-blur-md transition-opacity duration-[220ms] ease-out ${
        visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
    >
      <div
        className={`relative w-full max-w-[460px] max-h-[90dvh] overflow-y-auto rounded-2xl border border-black/10 dark:border-white/12 bg-white dark:bg-[#0A0A0C] text-black dark:text-white shadow-[0_24px_80px_rgba(0,0,0,0.45)] p-7 sm:p-10 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          visible
            ? 'opacity-100 scale-100 translate-y-0'
            : 'opacity-0 scale-[0.96] translate-y-2'
        }`}
      >
        <button
          ref={closeBtnRef}
          type="button"
          onClick={handleClose}
          aria-label="Close welcome announcement"
          className="absolute top-4 right-4 sm:top-5 sm:right-5 w-9 h-9 rounded-full inline-flex items-center justify-center text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black dark:focus-visible:ring-white cursor-pointer"
        >
          <X className="w-4 h-4 stroke-[2]" />
        </button>

        <div className="flex flex-col items-start gap-6">
          <div className="flex items-center gap-2.5 text-neutral-600 dark:text-neutral-400">
            <BetterChatLogo size={20} />
            <span className="text-[11px] font-medium uppercase tracking-[0.16em]">
              BetterChat
            </span>
          </div>

          <div className="space-y-4">
            <h1
              id="bc-welcome-title"
              className="font-display text-2xl sm:text-[28px] font-semibold tracking-tight leading-tight text-black dark:text-white pr-8"
            >
              Welcome to BetterChat!
            </h1>

            <div className="space-y-3.5 text-[14.5px] sm:text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300">
              <p>
                A new way to connect, communicate, and stay close to the people who matter.
              </p>
              <p>
                We&apos;re glad you&apos;re here. Make yourself at home, connect with friends, and enjoy everything BetterChat has to offer.
              </p>
              <p className="font-medium text-black dark:text-white">
                Your conversations. Your community. Your BetterChat.
              </p>
            </div>
          </div>

          <div className="w-full pt-5 border-t border-black/10 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <p className="text-xs sm:text-[13px] text-neutral-500 dark:text-neutral-400 tracking-wide">
              — The BetterChat Team
            </p>
            <button
              type="button"
              onClick={handleClose}
              className="w-full sm:w-auto inline-flex items-center justify-center px-5 py-2.5 rounded-xl text-sm font-medium bg-black text-white dark:bg-white dark:text-black hover:opacity-85 active:scale-[0.98] transition-all cursor-pointer"
            >
              Continue
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
