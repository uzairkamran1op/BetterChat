import { useEffect, useRef, useState } from 'react';
import {
  ALTARE_MEDIA_PREFIX,
  invalidatePresignCache,
  isAltareMediaPointer,
  resolveMediaUrl,
} from '../../lib/storageApi';
import { isSafeHttpUrl } from '../../lib/validation';

interface AvatarProps {
  name: string;
  src?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  presence?: 'online' | 'idle' | 'dnd' | 'offline' | 'invisible';
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-14 h-14 text-lg',
  xl: 'w-20 h-20 text-2xl',
};

const PRESENCE_COLOR = {
  online: 'bg-emerald-500',
  idle: 'bg-amber-500',
  dnd: 'bg-rose-500',
  offline: 'bg-zinc-500',
  invisible: 'bg-zinc-500',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'B';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({ name, src, size = 'md', presence, className = '' }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const retriedKeyRef = useRef<string | null>(null);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() =>
    src && !isAltareMediaPointer(src) && !src.startsWith('blob:') && isSafeHttpUrl(src) ? src : null,
  );

  useEffect(() => {
    let active = true;
    setFailed(false);
    retriedKeyRef.current = null;

    if (!src || src.startsWith('blob:')) {
      setResolvedSrc(null);
      return;
    }

    if (!isAltareMediaPointer(src)) {
      setResolvedSrc(isSafeHttpUrl(src) ? src : null);
      return;
    }

    void resolveMediaUrl(src).then((url) => {
      if (!active) return;
      setResolvedSrc(url && isSafeHttpUrl(url) ? url : null);
    });

    return () => {
      active = false;
    };
  }, [src]);

  const handleError = () => {
    if (src && isAltareMediaPointer(src)) {
      const storageKey = src.slice(ALTARE_MEDIA_PREFIX.length);
      if (retriedKeyRef.current !== storageKey) {
        retriedKeyRef.current = storageKey;
        invalidatePresignCache(storageKey);
        void resolveMediaUrl(src, { forceRefresh: true }).then((url) => {
          if (url && isSafeHttpUrl(url)) {
            setResolvedSrc(url);
          } else {
            setFailed(true);
          }
        });
        return;
      }
    }
    setFailed(true);
  };

  const validSrc = resolvedSrc && !failed ? resolvedSrc : null;

  return (
    <div className={`relative inline-flex shrink-0 ${SIZE_MAP[size]} ${className}`}>
      {validSrc ? (
        <img
          src={validSrc}
          alt={`${name} avatar`}
          referrerPolicy="no-referrer"
          onError={handleError}
          className="w-full h-full object-cover rounded-full border border-[var(--bc-border)] bg-[var(--bc-surface-muted)]"
        />
      ) : (
        <div
          aria-label={`${name} avatar`}
          className="w-full h-full rounded-full border border-[var(--bc-border)] bg-[var(--bc-surface-muted)] text-[var(--bc-text)] font-display font-semibold flex items-center justify-center select-none"
        >
          {getInitials(name)}
        </div>
      )}
      {presence && (
        <span
          aria-label={`Status: ${presence}`}
          title={presence}
          className={`absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-[var(--bc-surface)] ${
            size === 'xs' || size === 'sm' ? 'w-2.5 h-2.5' : 'w-3 h-3'
          } ${PRESENCE_COLOR[presence]}`}
        />
      )}
    </div>
  );
}
