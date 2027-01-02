import { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Pause, Play, Send, Square, Trash2 } from 'lucide-react';
import { formatAudioClock } from './VoiceMessagePlayer';

export interface RecordedVoiceMessage {
  file: File;
  durationSec: number;
  mimeType: string;
}

interface VoiceMessageRecorderProps {
  disabled?: boolean;
  onSend: (recording: RecordedVoiceMessage) => Promise<void>;
  onError?: (message: string) => void;
  onRecordingStateChange?: (active: boolean) => void;
}

const MAX_RECORD_SECONDS = 180;

const PREFERRED_MIME_TYPES: Array<{ mime: string; ext: string }> = [
  { mime: 'audio/webm;codecs=opus', ext: '.webm' },
  { mime: 'audio/webm', ext: '.webm' },
  { mime: 'audio/ogg;codecs=opus', ext: '.ogg' },
  { mime: 'audio/ogg', ext: '.ogg' },
  { mime: 'audio/mp4', ext: '.m4a' },
  { mime: 'audio/aac', ext: '.aac' },
];

function detectSupportedAudioMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'audio/webm', ext: '.webm' };
  }
  for (const candidate of PREFERRED_MIME_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mime)) {
        return { mimeType: candidate.mime, ext: candidate.ext };
      }
    } catch {
      // ignore unsupported check errors
    }
  }
  return { mimeType: '', ext: '.webm' };
}

export function VoiceMessageRecorder({
  disabled = false,
  onSend,
  onError,
  onRecordingStateChange,
}: VoiceMessageRecorderProps) {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'preview' | 'sending'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const recordedRef = useRef<RecordedVoiceMessage | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const sendLockRef = useRef(false);
  const cancelledRef = useRef(false);

  const stopTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
  };

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const revokePreview = () => {
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
      } catch {
        // ignore
      }
    }
    setPreviewPlaying(false);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
  };

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      clearTimer();
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      stopTracks();
      revokePreview();
    };
  }, []);

  const startRecording = async () => {
    if (disabled || phase !== 'idle') return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      onError?.('Voice recording is not supported in this browser or device.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const { mimeType, ext } = detectSupportedAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      cancelledRef.current = false;
      startTimeRef.current = Date.now();
      setElapsedSec(0);

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          chunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = () => {
        clearTimer();
        stopTracks();
        onRecordingStateChange?.(false);

        if (cancelledRef.current) {
          chunksRef.current = [];
          recordedRef.current = null;
          setPhase('idle');
          return;
        }

        const durationSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
        const finalMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(chunksRef.current, { type: finalMime });
        chunksRef.current = [];

        if (blob.size <= 0) {
          onError?.('Recorded voice message was empty. Please try again.');
          setPhase('idle');
          return;
        }

        const resolvedExt = finalMime.includes('ogg')
          ? '.ogg'
          : finalMime.includes('mp4') || finalMime.includes('m4a')
            ? '.m4a'
            : finalMime.includes('aac')
              ? '.aac'
              : ext;
        const fileName = `voice_${Date.now()}${resolvedExt}`;
        const file = new File([blob], fileName, { type: finalMime });

        revokePreview();
        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        recordedRef.current = { file, durationSec, mimeType: finalMime };
        setElapsedSec(durationSec);
        setPreviewUrl(url);
        setPhase('preview');
      };

      recorder.onerror = () => {
        clearTimer();
        stopTracks();
        onRecordingStateChange?.(false);
        onError?.('Microphone recording encountered an error.');
        setPhase('idle');
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setPhase('recording');
      onRecordingStateChange?.(true);

      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startTimeRef.current) / 1000);
        setElapsedSec(secs);
        if (secs >= MAX_RECORD_SECONDS && recorderRef.current?.state === 'recording') {
          recorderRef.current.stop();
        }
      }, 250);
    } catch (err) {
      stopTracks();
      onRecordingStateChange?.(false);
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow microphone access to record voice messages.'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? 'No microphone detected on this device.'
            : err instanceof Error
              ? err.message
              : 'Unable to start voice recording.';
      onError?.(msg);
      setPhase('idle');
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    clearTimer();
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        stopTracks();
      }
    } else {
      stopTracks();
    }
    revokePreview();
    recordedRef.current = null;
    setElapsedSec(0);
    onRecordingStateChange?.(false);
    setPhase('idle');
  };

  const togglePreviewPlay = () => {
    const el = previewAudioRef.current;
    if (!el || !previewUrl) return;
    if (previewPlaying) {
      el.pause();
      setPreviewPlaying(false);
    } else {
      void el.play().then(() => setPreviewPlaying(true)).catch(() => setPreviewPlaying(false));
    }
  };

  const handleSend = async () => {
    if (sendLockRef.current || !recordedRef.current) return;
    sendLockRef.current = true;
    const payload = recordedRef.current;
    setPhase('sending');
    try {
      await onSend(payload);
      revokePreview();
      recordedRef.current = null;
      setElapsedSec(0);
      setPhase('idle');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Failed to send voice message.');
      setPhase('preview');
    } finally {
      sendLockRef.current = false;
    }
  };

  if (phase === 'idle') {
    return (
      <button
        type="button"
        onClick={() => void startRecording()}
        disabled={disabled}
        title="Record encrypted voice message"
        aria-label="Record voice message"
        className="p-2.5 rounded-xl border border-[var(--bc-border)] text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer disabled:opacity-50 shrink-0"
      >
        <Mic className="w-4 h-4" />
      </button>
    );
  }

  if (phase === 'recording') {
    return (
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs shrink-0">
        <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
        <span className="font-mono tabular-nums text-[var(--bc-text)]">
          {formatAudioClock(elapsedSec)}
        </span>
        <button
          type="button"
          onClick={stopRecording}
          title="Stop recording"
          aria-label="Stop recording"
          className="p-1.5 rounded-lg bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer"
        >
          <Square className="w-3 h-3 fill-current" />
        </button>
        <button
          type="button"
          onClick={cancelRecording}
          title="Cancel recording"
          aria-label="Cancel recording"
          className="p-1.5 rounded-lg text-[var(--bc-text-secondary)] hover:text-rose-400 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs shrink-0">
      {previewUrl && (
        <audio
          ref={previewAudioRef}
          src={previewUrl}
          preload="metadata"
          onEnded={() => setPreviewPlaying(false)}
          onPause={() => setPreviewPlaying(false)}
        />
      )}
      <button
        type="button"
        onClick={togglePreviewPlay}
        disabled={phase === 'sending'}
        aria-label={previewPlaying ? 'Pause preview' : 'Play preview'}
        className="p-1.5 rounded-lg border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer disabled:opacity-40"
      >
        {previewPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
      </button>
      <span className="font-mono tabular-nums text-[var(--bc-text-secondary)]">
        {formatAudioClock(elapsedSec)}
      </span>
      <button
        type="button"
        onClick={cancelRecording}
        disabled={phase === 'sending'}
        title="Discard voice message"
        aria-label="Discard voice message"
        className="p-1.5 rounded-lg text-[var(--bc-text-muted)] hover:text-rose-400 cursor-pointer disabled:opacity-40"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => void handleSend()}
        disabled={phase === 'sending'}
        title="Send encrypted voice message"
        aria-label="Send voice message"
        className="p-1.5 rounded-lg bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer disabled:opacity-50"
      >
        {phase === 'sending' ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Send className="w-3.5 h-3.5" />
        )}
      </button>
    </div>
  );
}
