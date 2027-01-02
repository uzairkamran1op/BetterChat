import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import {
  ALTARE_MEDIA_PREFIX,
  invalidatePresignCache,
  isAltareMediaPointer,
  resolveMediaUrl,
} from '../../lib/storageApi';
import { isSafeHttpUrl } from '../../lib/validation';

interface BannerImageProps {
  src?: string;
  fallbackSrc: string;
  alt: string;
  className?: string;
  /** Optional ephemeral local blob URL used strictly while an upload is in progress */
  previewUrl?: string | null;
  showRetryOnError?: boolean;
}

export function BannerImage({
  src,
  fallbackSrc,
  alt,
  className = 'w-full h-full object-cover',
  previewUrl,
  showRetryOnError = true,
}: BannerImageProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string>(fallbackSrc);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const refreshedKeyRef = useRef<string | null>(null);

  const loadSource = useCallback(
    async (raw: string | undefined, forceRefresh: boolean) => {
      if (!raw) {
        setResolvedUrl(fallbackSrc);
        setLoading(false);
        setLoadError(null);
        return;
      }

      // Never accept persisted blob: URLs from storage/Firestore
      if (raw.startsWith('blob:')) {
        setResolvedUrl(fallbackSrc);
        setLoading(false);
        setLoadError('Stored banner URL was invalid. Please upload a new banner image.');
        return;
      }

      if (!isAltareMediaPointer(raw)) {
        if (isSafeHttpUrl(raw)) {
          setResolvedUrl(raw);
          setLoadError(null);
        } else {
          setResolvedUrl(fallbackSrc);
          setLoadError('Stored banner URL is not supported.');
        }
        setLoading(false);
        return;
      }

      setLoading(true);
      setLoadError(null);
      const storageKey = raw.slice(ALTARE_MEDIA_PREFIX.length);

      try {
        if (forceRefresh) {
          invalidatePresignCache(storageKey);
        }
        const signed = await resolveMediaUrl(raw, { forceRefresh });
        if (signed && isSafeHttpUrl(signed)) {
          setResolvedUrl(signed);
        } else {
          setResolvedUrl(fallbackSrc);
          setLoadError('Could not load banner image from storage.');
        }
      } catch {
        setResolvedUrl(fallbackSrc);
        setLoadError('Banner image failed to authorize.');
      } finally {
        setLoading(false);
      }
    },
    [fallbackSrc],
  );

  useEffect(() => {
    refreshedKeyRef.current = null;
    void loadSource(src, false);
  }, [src, attempt, loadSource]);

  const handleImgError = () => {
    if (previewUrl) return;
    if (src && isAltareMediaPointer(src)) {
      const storageKey = src.slice(ALTARE_MEDIA_PREFIX.length);
      if (refreshedKeyRef.current !== storageKey) {
        refreshedKeyRef.current = storageKey;
        invalidatePresignCache(storageKey);
        void loadSource(src, true);
        return;
      }
    }
    if (resolvedUrl !== fallbackSrc) {
      setResolvedUrl(fallbackSrc);
      setLoadError('Banner image could not be loaded.');
    }
  };

  const displaySrc = previewUrl || resolvedUrl || fallbackSrc;

  return (
    <div className="relative w-full h-full bg-[var(--bc-surface-muted)] overflow-hidden">
      <img
        key={displaySrc}
        src={displaySrc}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={handleImgError}
        onLoad={() => {
          if (displaySrc !== fallbackSrc) {
            setLoadError(null);
          }
        }}
        className={`${className} transition-opacity duration-200 ${loading ? 'opacity-60' : ''}`}
      />

      {loading && (
        <div
          aria-label="Loading banner image"
          className="absolute inset-0 flex items-center justify-center bg-black/20 backdrop-blur-[1px]"
        >
          <Loader2 className="w-5 h-5 text-white animate-spin" />
        </div>
      )}

      {showRetryOnError && loadError && !loading && !previewUrl && (
        <div className="absolute bottom-3 left-3 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#08080A]/80 border border-white/15 text-[11px] text-zinc-200 backdrop-blur-sm">
          <span className="truncate max-w-[200px]">{loadError}</span>
          <button
            type="button"
            onClick={() => {
              refreshedKeyRef.current = null;
              setAttempt((n) => n + 1);
            }}
            className="inline-flex items-center gap-1 font-medium text-white hover:underline cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        </div>
      )}
    </div>
  );
}
