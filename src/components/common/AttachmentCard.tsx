import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Lock,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { StoredDeviceKeyBundle } from '../../lib/e2ee';
import {
  fetchAndDecryptAttachment,
  resolveAttachmentPresignedUrl,
  unwrapAttachmentMetadata,
} from '../../lib/firestoreService';
import {
  classifyAttachmentCategory,
  formatFileSize,
  isSafeHttpUrl,
  type AttachmentCategory,
} from '../../lib/validation';
import type { MessageAttachment } from '../../types';
import { VoiceMessagePlayer } from './VoiceMessagePlayer';

interface AttachmentCardProps {
  attachment: MessageAttachment;
  senderId: string;
  currentUid: string;
  deviceKeys: StoredDeviceKeyBundle | null;
  senderSigningKey?: string;
  compact?: boolean;
}

export function AttachmentCard({
  attachment,
  senderId,
  currentUid,
  deviceKeys,
  senderSigningKey,
  compact = false,
}: AttachmentCardProps) {
  const [resolvedName, setResolvedName] = useState(attachment.name);
  const [resolvedMime, setResolvedMime] = useState(
    attachment.mimeType || 'application/octet-stream',
  );
  const [resolvedSize, setResolvedSize] = useState(attachment.size);
  const [resolvedCategory, setResolvedCategory] = useState<AttachmentCategory>(
    attachment.category || classifyAttachmentCategory(attachment.mimeType || '', attachment.name),
  );
  const [locked, setLocked] = useState(false);
  const [decrypting, setDecrypting] = useState(false);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [presignedUrl, setPresignedUrl] = useState<string | null>(
    !attachment.encrypted && attachment.url && isSafeHttpUrl(attachment.url) ? attachment.url : null,
  );
  const [decryptErr, setDecryptErr] = useState<string | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const revokeCurrentObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setObjectUrl(null);
  }, []);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  const runFetchOrDecrypt = useCallback(
    async (triggerDownload = false) => {
      setDecryptErr(null);
      setDecrypting(true);
      try {
        const res = await fetchAndDecryptAttachment(
          attachment,
          senderId,
          currentUid,
          deviceKeys,
          senderSigningKey,
        );
        setResolvedName(res.name);
        setResolvedMime(res.mimeType);
        setResolvedSize(res.size);
        setResolvedCategory(res.category);

        revokeCurrentObjectUrl();
        const url = URL.createObjectURL(res.blob);
        objectUrlRef.current = url;
        setObjectUrl(url);

        if (triggerDownload) {
          const a = document.createElement('a');
          a.href = url;
          a.download = res.name || 'attachment';
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
      } catch (err) {
        setDecryptErr(
          err instanceof Error ? err.message : 'Unable to fetch or decrypt attachment.',
        );
      } finally {
        setDecrypting(false);
      }
    },
    [attachment, senderId, currentUid, deviceKeys, senderSigningKey, revokeCurrentObjectUrl],
  );

  // Resolve metadata immediately on device (without network download) and load media preview / presigned URL
  useEffect(() => {
    let active = true;
    revokeCurrentObjectUrl();
    setDecryptErr(null);

    if (!attachment.encrypted) {
      const cat =
        attachment.category || classifyAttachmentCategory(attachment.mimeType || '', attachment.name);
      setResolvedName(attachment.name);
      setResolvedMime(attachment.mimeType || 'application/octet-stream');
      setResolvedSize(attachment.size);
      setResolvedCategory(cat);
      setLocked(false);

      if (attachment.storageKey) {
        setPresignedUrl(null);
        void resolveAttachmentPresignedUrl(attachment)
          .then((signed) => {
            if (!active) return;
            setPresignedUrl(signed && isSafeHttpUrl(signed) ? signed : null);
          })
          .catch((err) => {
            if (!active) return;
            setDecryptErr(err instanceof Error ? err.message : 'Unable to authorize attachment URL.');
          });
      } else {
        setPresignedUrl(attachment.url && isSafeHttpUrl(attachment.url) ? attachment.url : null);
      }
      return () => {
        active = false;
      };
    }

    setPresignedUrl(null);
    void (async () => {
      const meta = await unwrapAttachmentMetadata(
        attachment,
        senderId,
        currentUid,
        deviceKeys,
        senderSigningKey,
      );
      if (!active) return;
      setResolvedName(meta.name);
      setResolvedMime(meta.mimeType);
      setResolvedSize(meta.size);
      setResolvedCategory(meta.category);
      setLocked(meta.locked);

      if (!meta.locked && meta.category === 'image' && meta.size <= 10 * 1024 * 1024) {
        await runFetchOrDecrypt(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [attachment, senderId, currentUid, deviceKeys, senderSigningKey, revokeCurrentObjectUrl, runFetchOrDecrypt]);

  const mediaSrc = attachment.encrypted ? objectUrl : objectUrl || presignedUrl;

  if (resolvedCategory === 'audio') {
    return (
      <div className="mt-2 max-w-xs sm:max-w-sm">
        <VoiceMessagePlayer
          src={mediaSrc}
          durationHintSec={attachment.durationSec}
          encrypted={Boolean(attachment.encrypted)}
          locked={locked}
          loading={decrypting}
          error={decryptErr}
          fileName={resolvedName}
          onRequestLoad={() => runFetchOrDecrypt(false)}
          onRetry={() => void runFetchOrDecrypt(false)}
        />
      </div>
    );
  }

  const CategoryIcon =
    resolvedCategory === 'image'
      ? ImageIcon
      : resolvedCategory === 'video'
        ? Film
        : FileText;

  return (
    <div className="mt-2 space-y-1.5 max-w-xs sm:max-w-sm">
      {resolvedCategory === 'image' && mediaSrc && (
        <div className="rounded-xl overflow-hidden border border-current/15 bg-black/20">
          <img
            src={mediaSrc}
            alt={resolvedName}
            referrerPolicy="no-referrer"
            className="max-h-60 w-full object-cover"
          />
        </div>
      )}

      {resolvedCategory === 'video' && mediaSrc && (
        <div className="rounded-xl overflow-hidden border border-current/15 bg-black">
          <video
            src={mediaSrc}
            controls
            playsInline
            preload="metadata"
            className="max-h-64 w-full"
          >
            <track kind="captions" />
          </video>
        </div>
      )}

      <div
        className={`flex items-center gap-2.5 rounded-xl border border-current/15 px-3 py-2 text-xs ${
          compact ? 'bg-black/10' : 'bg-black/15'
        }`}
      >
        <CategoryIcon className="w-4 h-4 shrink-0 opacity-85" />
        <div className="min-w-0 flex-1">
          <p className="font-medium truncate">{resolvedName}</p>
          <p className="text-[10px] font-mono opacity-70 flex items-center gap-1.5 tabular-nums">
            <span>{formatFileSize(resolvedSize)}</span>
            {resolvedMime !== 'application/octet-stream' && (
              <span className="truncate opacity-80">
                · {resolvedMime.split('/')[1]?.toUpperCase() || resolvedMime}
              </span>
            )}
            {attachment.encrypted && (
              <span className="inline-flex items-center gap-0.5" title="Encrypted client-side with AES-256-GCM">
                <Lock className="w-2.5 h-2.5" />
                <span>E2EE</span>
              </span>
            )}
          </p>
        </div>

        {attachment.encrypted ? (
          locked ? (
            <span className="text-[10px] opacity-70 shrink-0">Key locked</span>
          ) : decrypting ? (
            <Loader2 className="w-4 h-4 animate-spin shrink-0 opacity-80" />
          ) : resolvedCategory === 'video' && !objectUrl ? (
            <button
              type="button"
              onClick={() => void runFetchOrDecrypt(false)}
              title="Decrypt and play video"
              className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
            </button>
          ) : objectUrl ? (
            <a
              href={objectUrl}
              download={resolvedName}
              title={`Download ${resolvedName}`}
              className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
            </a>
          ) : (
            <button
              type="button"
              onClick={() => void runFetchOrDecrypt(true)}
              title={`Decrypt and download ${resolvedName}`}
              className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )
        ) : decrypting ? (
          <Loader2 className="w-4 h-4 animate-spin shrink-0 opacity-80" />
        ) : attachment.storageKey ? (
          <button
            type="button"
            onClick={() => void runFetchOrDecrypt(true)}
            title={`Download ${resolvedName}`}
            className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        ) : presignedUrl ? (
          <a
            href={presignedUrl}
            target="_blank"
            rel="noopener noreferrer"
            download={resolvedName}
            title={`Download ${resolvedName}`}
            className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
          </a>
        ) : null}
      </div>

      {decryptErr && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-amber-300">
          <span className="truncate">{decryptErr}</span>
          <button
            type="button"
            onClick={() => void runFetchOrDecrypt(false)}
            className="inline-flex items-center gap-1 underline shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        </div>
      )}
    </div>
  );
}
