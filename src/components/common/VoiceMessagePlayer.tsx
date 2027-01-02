import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, Lock, Pause, Play, RotateCcw } from 'lucide-react';

interface VoiceMessagePlayerProps {
  src: string | null;
  durationHintSec?: number;
  encrypted?: boolean;
  locked?: boolean;
  loading?: boolean;
  error?: string | null;
  fileName?: string;
  onRequestLoad?: () => Promise<void>;
  onRetry?: () => void;
}

// Module-level coordinator so only ONE voice message plays at a time across BetterChat
let activeAudioEl: HTMLAudioElement | null = null;
let activePauseCb: (() => void) | null = null;

function registerActiveAudio(el: HTMLAudioElement, onForcedPause: () => void) {
  if (activeAudioEl && activeAudioEl !== el) {
    try {
      activeAudioEl.pause();
    } catch {
      // ignore
    }
    activePauseCb?.();
  }
  activeAudioEl = el;
  activePauseCb = onForcedPause;
}

function clearActiveAudio(el: HTMLAudioElement | null) {
  if (el && activeAudioEl === el) {
    activeAudioEl = null;
    activePauseCb = null;
  }
}

export function formatAudioClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function VoiceMessagePlayer({
  src,
  durationHintSec,
  encrypted = false,
  locked = false,
  loading = false,
  error = null,
  fileName = 'voice-message.webm',
  onRequestLoad,
  onRetry,
}: VoiceMessagePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(durationHintSec || 0);
  const [playErr, setPlayErr] = useState<string | null>(null);
  const pendingAutoPlayRef = useRef(false);

  useEffect(() => {
    if (durationHintSec && (!duration || !Number.isFinite(duration))) {
      setDuration(durationHintSec);
    }
  }, [durationHintSec, duration]);

  useEffect(() => {
    const el = audioRef.current;
    return () => {
      if (el) {
        try {
          el.pause();
        } catch {
          // ignore
        }
        clearActiveAudio(el);
      }
    };
  }, []);

  // Once src arrives after user tapped Play on an unloaded/encrypted voice message, begin playback
  useEffect(() => {
    if (!src || !pendingAutoPlayRef.current || !audioRef.current) return;
    pendingAutoPlayRef.current = false;
    const el = audioRef.current;
    registerActiveAudio(el, () => setPlaying(false));
    el.play()
      .then(() => {
        setPlaying(true);
        setPlayErr(null);
      })
      .catch(() => {
        setPlaying(false);
        setPlayErr('Tap play again to start audio.');
      });
  }, [src]);

  const handleTogglePlay = async () => {
    setPlayErr(null);
    if (locked || loading) return;

    if (!src) {
      if (onRequestLoad) {
        pendingAutoPlayRef.current = true;
        await onRequestLoad();
      }
      return;
    }

    const el = audioRef.current;
    if (!el) return;

    if (playing) {
      el.pause();
      setPlaying(false);
      clearActiveAudio(el);
      return;
    }

    registerActiveAudio(el, () => setPlaying(false));
    try {
      await el.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
      setPlayErr('Unable to play this audio format.');
    }
  };

  const handleSeek = (nextSec: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(nextSec)) return;
    el.currentTime = Math.max(0, Math.min(nextSec, effectiveDuration || 0));
    setCurrentTime(el.currentTime);
  };

  const effectiveDuration =
    Number.isFinite(duration) && duration > 0 ? duration : durationHintSec || 0;
  const pct =
    effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return (
    <div className="rounded-xl border border-current/15 bg-black/15 px-3 py-2.5 space-y-1.5 min-w-[220px] max-w-[300px]">
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
            clearActiveAudio(audioRef.current);
          }}
          onPause={() => setPlaying(false)}
          onError={() => {
            setPlaying(false);
            setPlayErr('Audio playback failed.');
          }}
        />
      )}

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void handleTogglePlay()}
          disabled={locked || loading}
          aria-label={playing ? 'Pause voice message' : 'Play voice message'}
          className="w-8 h-8 rounded-full border border-current/25 bg-current/10 flex items-center justify-center shrink-0 hover:bg-current/20 transition-colors cursor-pointer disabled:opacity-45"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : playing ? (
            <Pause className="w-3.5 h-3.5" />
          ) : (
            <Play className="w-3.5 h-3.5 ml-0.5" />
          )}
        </button>

        <div className="flex-1 min-w-0 space-y-1">
          <div className="relative h-2 flex items-center">
            <div className="w-full h-1 rounded-full bg-current/20 overflow-hidden">
              <div
                className="h-full bg-current transition-all duration-100"
                style={{ width: `${pct}%` }}
              />
            </div>
            <input
              type="range"
              aria-label="Seek voice message"
              min={0}
              max={effectiveDuration || 1}
              step={0.1}
              value={Math.min(currentTime, effectiveDuration || 1)}
              disabled={!src || effectiveDuration <= 0}
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="absolute inset-0 w-full opacity-0 cursor-pointer disabled:cursor-default"
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums opacity-75">
            <span>
              {locked
                ? 'Key locked'
                : loading
                  ? encrypted
                    ? 'Decrypting…'
                    : 'Loading…'
                  : `${formatAudioClock(currentTime)} / ${formatAudioClock(effectiveDuration)}`}
            </span>
            {encrypted && (
              <span className="inline-flex items-center gap-0.5" title="End-to-end encrypted voice message">
                <Lock className="w-2.5 h-2.5" />
                <span>E2EE</span>
              </span>
            )}
          </div>
        </div>

        {src && (
          <a
            href={src}
            download={fileName}
            title={`Download ${fileName}`}
            className="p-1.5 rounded-lg hover:bg-white/10 shrink-0 opacity-75 hover:opacity-100"
          >
            <Download className="w-3.5 h-3.5" />
          </a>
        )}
      </div>

      {(error || playErr) && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-amber-300">
          <span className="truncate">{error || playErr}</span>
          {(onRetry || onRequestLoad) && (
            <button
              type="button"
              onClick={() => (onRetry ? onRetry() : void onRequestLoad?.())}
              className="inline-flex items-center gap-1 underline shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
