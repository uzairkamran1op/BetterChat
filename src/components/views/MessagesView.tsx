import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  Flag,
  Lock,
  Paperclip,
  Pencil,
  Phone,
  Pin,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  SmilePlus,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  buildEnvelopeFingerprint,
  decryptDirectMessage,
  encryptDirectMessage,
  evictCachedDecryptedMessage,
  getCachedDecryptedMessage,
  setCachedDecryptedMessage,
  type DecryptResult,
  type StoredDeviceKeyBundle,
} from '../../lib/e2ee';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  createDirectMessageId,
  deleteMessageAttachmentObject,
  sendDirectMessageEncrypted,
  uploadAttachment,
  type UploadProgressState,
} from '../../lib/firestoreService';
import { type EffectivePresenceState } from '../../lib/presenceService';
import {
  filterFreshTypingUids,
  formatTypingLabel,
  TypingEmitter,
  type TypingRecord,
} from '../../lib/typingService';
import { isTestFriendUid, sendTestFriendEncryptedReply } from '../../lib/testFriend';
import { formatRelativeDate, formatShortTime } from '../../lib/validation';
import type { Conversation, DirectMessage, UserProfile } from '../../types';
import { AttachmentCard } from '../common/AttachmentCard';
import { Avatar } from '../common/Avatar';
import { ReportModal, type ReportTarget } from '../common/ReportModal';
import { UploadStatusBar } from '../common/UploadStatusBar';
import {
  VoiceMessageRecorder,
  type RecordedVoiceMessage,
} from '../common/VoiceMessageRecorder';

interface MessagesViewProps {
  currentProfile: UserProfile;
  deviceKeys: StoredDeviceKeyBundle | null;
  conversations: Conversation[];
  selectedConversationId: string | null;
  profilesMap: Record<string, UserProfile>;
  presenceMap?: Record<string, EffectivePresenceState>;
  readReceiptsEnabled: boolean;
  messagingRestricted?: boolean;
  onSelectConversation: (id: string) => void;
  onStartCall: (peerUid: string, mode: 'audio' | 'video') => void;
  onGoToFriends: () => void;
}

interface OptimisticMessage {
  id: string;
  conversationId: string;
  text: string;
  replyToId?: string;
  createdAt: Date;
  isEncrypted: boolean;
  status: 'sending' | 'failed';
  errorText?: string;
}

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂', '👏'];

export function MessagesView({
  currentProfile,
  deviceKeys,
  conversations,
  selectedConversationId,
  profilesMap,
  presenceMap,
  readReceiptsEnabled,
  messagingRestricted = false,
  onSelectConversation,
  onStartCall,
  onGoToFriends,
}: MessagesViewProps) {
  const [rawMessages, setRawMessages] = useState<DirectMessage[]>([]);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, DecryptResult>>({});
  const [optimisticMessages, setOptimisticMessages] = useState<OptimisticMessage[]>([]);
  const [composer, setComposer] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [uploadingFileName, setUploadingFileName] = useState<string | undefined>(undefined);
  const [pendingRetryUpload, setPendingRetryUpload] = useState<{
    file: File;
    caption: string;
    conversationId: string;
  } | null>(null);
  const [replyTo, setReplyTo] = useState<DirectMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<DirectMessage | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState('');
  const [showKeyInfo, setShowKeyInfo] = useState(false);
  const [peerTypingRecord, setPeerTypingRecord] = useState<TypingRecord | null>(null);
  const [typingTick, setTypingTick] = useState(() => Date.now());
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  const typingEmitterRef = useRef<TypingEmitter | null>(null);
  const sendingVoiceRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadCancelRef = useRef<(() => void) | null>(null);
  const markedReadIdsRef = useRef<Set<string>>(new Set());
  const inflightDecryptRef = useRef<Set<string>>(new Set());
  const activeConvIdRef = useRef<string | null>(null);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === selectedConversationId) || conversations[0] || null,
    [conversations, selectedConversationId],
  );
  activeConvIdRef.current = activeConv?.id || null;

  const peerUid = activeConv?.participants.find((id) => id !== currentProfile.uid) || '';
  const peerProfile = peerUid ? profilesMap[peerUid] : undefined;

  // Reset per-thread tracking when switching conversations
  useEffect(() => {
    markedReadIdsRef.current.clear();
    inflightDecryptRef.current.clear();
  }, [activeConv?.id]);

  // Listen to messages in active conversation (paginated limit, deduped read receipts)
  useEffect(() => {
    if (!activeConv) {
      setRawMessages([]);
      return;
    }
    const convId = activeConv.id;
    const path = `conversations/${convId}/messages`;
    const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(120));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DirectMessage, 'id'>),
        }));

        // Synchronously hydrate any already-cached decryptions so new/updated
        // snapshots never flash "Decrypting…" for cached or sender-echoed messages.
        const syncHits: Record<string, DecryptResult> = {};
        let hasSyncHit = false;
        for (const m of docs) {
          if (m.deleted) {
            syncHits[m.id] = { text: 'Message deleted', signatureValid: true, failed: false };
            hasSyncHit = true;
            continue;
          }
          if (!m.isEncrypted) {
            syncHits[m.id] = { text: m.plaintext || '', signatureValid: false, failed: false };
            hasSyncHit = true;
            continue;
          }
          const fp = buildEnvelopeFingerprint(m);
          const cached = getCachedDecryptedMessage(m.id, fp);
          if (cached) {
            syncHits[m.id] = cached;
            hasSyncHit = true;
          }
        }
        if (hasSyncHit) {
          setDecryptedMap((prev) => ({ ...prev, ...syncHits }));
        }

        setRawMessages(docs);

        // Drop optimistic bubbles whose real Firestore doc has arrived
        const serverIds = new Set(docs.map((d) => d.id));
        setOptimisticMessages((prev) =>
          prev.filter((opt) => opt.conversationId !== convId || !serverIds.has(opt.id)),
        );

        // Mark latest incoming unread messages as read ONCE per session (no feedback loop)
        if (readReceiptsEnabled) {
          const unread = docs.filter(
            (m) =>
              m.senderId !== currentProfile.uid &&
              !(m.readBy || []).includes(currentProfile.uid) &&
              !markedReadIdsRef.current.has(m.id),
          );
          unread.slice(-5).forEach((m) => {
            markedReadIdsRef.current.add(m.id);
            void updateDoc(doc(db, path, m.id), {
              readBy: Array.from(new Set([...(m.readBy || []), currentProfile.uid])).slice(0, 2),
              updatedAt: serverTimestamp(),
            }).catch(() => {
              markedReadIdsRef.current.delete(m.id);
            });
          });
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
      },
    );
    return unsub;
  }, [activeConv?.id, currentProfile.uid, readReceiptsEnabled]);

  // Manage TypingEmitter lifecycle per active conversation & unmount/unload
  useEffect(() => {
    const emitter = new TypingEmitter(currentProfile.uid);
    typingEmitterRef.current = emitter;
    const onUnload = () => emitter.stop();
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      emitter.dispose();
      typingEmitterRef.current = null;
    };
  }, [currentProfile.uid]);

  useEffect(() => {
    typingEmitterRef.current?.setTarget(
      activeConv ? `conversations/${activeConv.id}/typing` : null,
    );
  }, [activeConv?.id]);

  // Listen to peer typing indicator with automatic stale expiry tick
  useEffect(() => {
    setPeerTypingRecord(null);
    if (!activeConv || !peerUid) return;
    const unsub = onSnapshot(
      doc(db, 'conversations', activeConv.id, 'typing', peerUid),
      (snap) => {
        if (!snap.exists()) {
          setPeerTypingRecord(null);
          return;
        }
        const data = snap.data();
        const updatedAt = data.updatedAt?.toDate?.() as Date | undefined;
        setPeerTypingRecord({
          uid: peerUid,
          isTyping: Boolean(data.isTyping),
          updatedAtMs: updatedAt ? updatedAt.getTime() : Date.now(),
        });
        setTypingTick(Date.now());
      },
      () => setPeerTypingRecord(null),
    );
    return unsub;
  }, [activeConv?.id, peerUid]);

  useEffect(() => {
    if (!peerTypingRecord?.isTyping) return;
    const timer = window.setInterval(() => setTypingTick(Date.now()), 2000);
    return () => window.clearInterval(timer);
  }, [peerTypingRecord?.isTyping]);

  const typingLabel = useMemo(() => {
    if (!peerTypingRecord) return '';
    const active = filterFreshTypingUids([peerTypingRecord], currentProfile.uid, typingTick);
    if (active.length === 0) return '';
    return formatTypingLabel([peerProfile?.fullName || peerProfile?.username || 'Someone']);
  }, [peerTypingRecord, currentProfile.uid, typingTick, peerProfile?.fullName, peerProfile?.username]);

  // Incremental async decryption: ONLY decrypt messages missing from session cache
  useEffect(() => {
    if (!deviceKeys || rawMessages.length === 0) return;
    let cancelled = false;

    const pending: Array<{ msg: DirectMessage; fp: string; inflightKey: string }> = [];
    const immediateUpdates: Record<string, DecryptResult> = {};

    for (const msg of rawMessages) {
      if (msg.deleted) {
        immediateUpdates[msg.id] = { text: 'Message deleted', signatureValid: true, failed: false };
        continue;
      }
      if (!msg.isEncrypted) {
        immediateUpdates[msg.id] = { text: msg.plaintext || '', signatureValid: false, failed: false };
        continue;
      }
      const fp = buildEnvelopeFingerprint(msg);
      const cached = getCachedDecryptedMessage(msg.id, fp);
      if (cached) {
        if (!decryptedMap[msg.id] || decryptedMap[msg.id].text !== cached.text || decryptedMap[msg.id].failed !== cached.failed) {
          immediateUpdates[msg.id] = cached;
        }
        continue;
      }
      const inflightKey = `${msg.id}|${fp}`;
      if (!inflightDecryptRef.current.has(inflightKey)) {
        pending.push({ msg, fp, inflightKey });
      }
    }

    if (Object.keys(immediateUpdates).length > 0) {
      setDecryptedMap((prev) => ({ ...prev, ...immediateUpdates }));
    }

    if (pending.length === 0) return;

    pending.forEach(({ inflightKey }) => inflightDecryptRef.current.add(inflightKey));

    // Decrypt newest messages first so the visible viewport resolves immediately
    const ordered = [...pending].reverse();

    void Promise.all(
      ordered.map(async ({ msg, fp, inflightKey }) => {
        try {
          const senderSigKey =
            msg.senderId === currentProfile.uid
              ? deviceKeys.publicSigningKeyB64
              : peerProfile?.publicSigningKey;
          const res = await decryptDirectMessage(msg, currentProfile.uid, deviceKeys, senderSigKey);
          setCachedDecryptedMessage(msg.id, fp, res);
          if (!cancelled) {
            setDecryptedMap((prev) => ({ ...prev, [msg.id]: res }));
          }
        } finally {
          inflightDecryptRef.current.delete(inflightKey);
        }
      }),
    );

    return () => {
      cancelled = true;
    };
  }, [rawMessages, deviceKeys, currentProfile.uid, peerProfile?.publicSigningKey]);

  const handleRetryDecrypt = useCallback(
    async (msg: DirectMessage) => {
      if (!deviceKeys || !msg.isEncrypted) return;
      const fp = buildEnvelopeFingerprint(msg);
      evictCachedDecryptedMessage(msg.id);
      setDecryptedMap((prev) => {
        const copy = { ...prev };
        delete copy[msg.id];
        return copy;
      });
      const senderSigKey =
        msg.senderId === currentProfile.uid
          ? deviceKeys.publicSigningKeyB64
          : peerProfile?.publicSigningKey;
      const res = await decryptDirectMessage(msg, currentProfile.uid, deviceKeys, senderSigKey);
      setCachedDecryptedMessage(msg.id, fp, res);
      setDecryptedMap((prev) => ({ ...prev, [msg.id]: res }));
    },
    [deviceKeys, currentProfile.uid, peerProfile?.publicSigningKey],
  );

  const threadOptimistic = useMemo(
    () =>
      activeConv
        ? optimisticMessages.filter((o) => o.conversationId === activeConv.id)
        : [],
    [optimisticMessages, activeConv],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [rawMessages.length, threadOptimistic.length, activeConv?.id]);

  const emitTyping = (isTyping: boolean) => {
    if (!isTyping) {
      typingEmitterRef.current?.stop();
    } else {
      typingEmitterRef.current?.notifyInput(true);
    }
  };

  const handleComposerChange = (val: string) => {
    setComposer(val);
    typingEmitterRef.current?.notifyInput(Boolean(val.trim()));
  };

  const dispatchEncryptedSend = useCallback(
    async (opts: {
      conversationId: string;
      peer: UserProfile;
      messageId: string;
      text: string;
      e2eeEnabled: boolean;
      replyToId?: string;
    }) => {
      try {
        await sendDirectMessageEncrypted({
          conversationId: opts.conversationId,
          senderProfile: currentProfile,
          recipientProfile: opts.peer,
          text: opts.text,
          senderKeys: deviceKeys,
          e2eeEnabled: opts.e2eeEnabled,
          replyToId: opts.replyToId,
          messageId: opts.messageId,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to send message.';
        setOptimisticMessages((prev) =>
          prev.map((o) =>
            o.id === opts.messageId ? { ...o, status: 'failed', errorText: message } : o,
          ),
        );
      }
    },
    [currentProfile, deviceKeys],
  );

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !peerProfile) return;
    const text = composer.trim();
    if (!text) return;

    setUploadErr(null);
    emitTyping(false);

    if (editingMsg) {
      const targetMsg = editingMsg;
      const convId = activeConv.id;
      const peer = peerProfile;
      const previousResult = decryptedMap[targetMsg.id];

      // Clear composer & show updated text immediately (optimistic edit)
      setEditingMsg(null);
      setComposer('');
      setDecryptedMap((prev) => ({
        ...prev,
        [targetMsg.id]: { text, signatureValid: true, failed: false },
      }));

      void (async () => {
        try {
          if (targetMsg.isEncrypted && deviceKeys && peer.publicIdentityKey) {
            const env = await encryptDirectMessage(text, deviceKeys, peer.publicIdentityKey);
            const newFp = buildEnvelopeFingerprint({
              isEncrypted: true,
              deleted: false,
              ...env,
            });
            setCachedDecryptedMessage(targetMsg.id, newFp, {
              text,
              signatureValid: true,
              failed: false,
            });
            await updateDoc(doc(db, 'conversations', convId, 'messages', targetMsg.id), {
              ciphertext: env.ciphertext,
              iv: env.iv,
              senderEphemeralPubKey: env.senderEphemeralPubKey,
              signature: env.signature,
              senderCiphertext: env.senderCiphertext,
              senderIv: env.senderIv,
              edited: true,
              updatedAt: serverTimestamp(),
            });
          } else {
            const newFp = buildEnvelopeFingerprint({
              isEncrypted: false,
              deleted: false,
              plaintext: text.slice(0, 4000),
            });
            setCachedDecryptedMessage(targetMsg.id, newFp, {
              text: text.slice(0, 4000),
              signatureValid: false,
              failed: false,
            });
            await updateDoc(doc(db, 'conversations', convId, 'messages', targetMsg.id), {
              plaintext: text.slice(0, 4000),
              edited: true,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          if (previousResult) {
            setDecryptedMap((prev) => ({ ...prev, [targetMsg.id]: previousResult }));
          }
          setUploadErr(err instanceof Error ? err.message : 'Failed to edit message.');
        }
      })();
      return;
    }

    // Optimistic send: render sender's message IMMEDIATELY (0ms) without blocking on crypto or network
    const convId = activeConv.id;
    const peer = peerProfile;
    const messageId = createDirectMessageId(convId);
    const willEncrypt = Boolean(activeConv.e2eeEnabled && deviceKeys && peer.publicIdentityKey);
    const replyToId = replyTo?.id;

    setComposer('');
    setReplyTo(null);
    setOptimisticMessages((prev) => [
      ...prev,
      {
        id: messageId,
        conversationId: convId,
        text,
        replyToId,
        createdAt: new Date(),
        isEncrypted: willEncrypt,
        status: 'sending',
      },
    ]);

    void dispatchEncryptedSend({
      conversationId: convId,
      peer,
      messageId,
      text,
      e2eeEnabled: activeConv.e2eeEnabled,
      replyToId,
    });
  };

  const handleRetrySend = (opt: OptimisticMessage) => {
    if (!activeConv || !peerProfile || activeConv.id !== opt.conversationId) return;
    setOptimisticMessages((prev) =>
      prev.map((o) => (o.id === opt.id ? { ...o, status: 'sending', errorText: undefined } : o)),
    );
    void dispatchEncryptedSend({
      conversationId: opt.conversationId,
      peer: peerProfile,
      messageId: opt.id,
      text: opt.text,
      e2eeEnabled: activeConv.e2eeEnabled,
      replyToId: opt.replyToId,
    });
  };

  const handleDismissFailed = (id: string) => {
    setOptimisticMessages((prev) => prev.filter((o) => o.id !== id));
  };

  const handleFileSelected = async (file: File, overrideCaption?: string) => {
    if (!activeConv || !peerProfile) return;
    const convId = activeConv.id;
    const caption = overrideCaption ?? (composer.trim() || `Shared ${file.name}`);
    setUploadErr(null);
    setUploadingFile(true);
    setUploadingFileName(file.name);
    setUploadProgress({
      phase: activeConv.e2eeEnabled ? 'encrypting' : 'uploading',
      bytesTransferred: 0,
      totalBytes: file.size,
      percent: 0,
    });
    setPendingRetryUpload({ file, caption, conversationId: convId });
    try {
      const attachment = await uploadAttachment({
        scope: 'dm',
        targetId: convId,
        file,
        encrypt: activeConv.e2eeEnabled,
        senderKeys: deviceKeys,
        recipientPublicIdentityKey: peerProfile.publicIdentityKey,
        onProgress: setUploadProgress,
        onTaskCreated: (cancel) => {
          uploadCancelRef.current = cancel;
        },
      });
      if (!overrideCaption) setComposer('');
      await sendDirectMessageEncrypted({
        conversationId: convId,
        senderProfile: currentProfile,
        recipientProfile: peerProfile,
        text: caption,
        senderKeys: deviceKeys,
        e2eeEnabled: activeConv.e2eeEnabled,
        attachment,
      });
      setPendingRetryUpload(null);
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      uploadCancelRef.current = null;
      setUploadingFile(false);
      setUploadProgress(null);
      setUploadingFileName(undefined);
    }
  };

  const handleSendVoiceMessage = async (recording: RecordedVoiceMessage) => {
    if (!activeConv || !peerProfile || sendingVoiceRef.current) return;
    sendingVoiceRef.current = true;
    const convId = activeConv.id;
    const canEncrypt = Boolean(
      activeConv.e2eeEnabled && deviceKeys && peerProfile.publicIdentityKey,
    );
    setUploadErr(null);
    setUploadingFile(true);
    setUploadingFileName(`Voice message (${recording.durationSec}s)`);
    setUploadProgress({
      phase: canEncrypt ? 'encrypting' : 'uploading',
      bytesTransferred: 0,
      totalBytes: recording.file.size,
      percent: 0,
    });
    try {
      const attachment = await uploadAttachment({
        scope: 'dm',
        targetId: convId,
        file: recording.file,
        encrypt: canEncrypt,
        durationSec: recording.durationSec,
        senderKeys: deviceKeys,
        recipientPublicIdentityKey: peerProfile.publicIdentityKey,
        onProgress: setUploadProgress,
        onTaskCreated: (cancel) => {
          uploadCancelRef.current = cancel;
        },
      });
      await sendDirectMessageEncrypted({
        conversationId: convId,
        senderProfile: currentProfile,
        recipientProfile: peerProfile,
        text: 'Voice message',
        senderKeys: deviceKeys,
        e2eeEnabled: activeConv.e2eeEnabled,
        attachment,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send voice message.';
      setUploadErr(msg);
      throw err;
    } finally {
      sendingVoiceRef.current = false;
      uploadCancelRef.current = null;
      setUploadingFile(false);
      setUploadProgress(null);
      setUploadingFileName(undefined);
    }
  };

  const handleDelete = async (msg: DirectMessage) => {
    if (!activeConv) return;
    evictCachedDecryptedMessage(msg.id);
    setDecryptedMap((prev) => ({
      ...prev,
      [msg.id]: { text: 'Message deleted', signatureValid: true, failed: false },
    }));
    await updateDoc(doc(db, 'conversations', activeConv.id, 'messages', msg.id), {
      deleted: true,
      updatedAt: serverTimestamp(),
    });
    if (msg.attachment?.storageKey) {
      void deleteMessageAttachmentObject(msg.attachment);
    }
  };

  const handleTogglePin = async (msg: DirectMessage) => {
    if (!activeConv) return;
    const nextPinned = !msg.pinned;
    await updateDoc(doc(db, 'conversations', activeConv.id, 'messages', msg.id), {
      pinned: nextPinned,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'conversations', activeConv.id), {
      pinnedMessageId: nextPinned ? msg.id : '',
      updatedAt: serverTimestamp(),
    });
  };

  const handleReaction = async (msg: DirectMessage, emoji: string) => {
    if (!activeConv) return;
    const current = msg.reactions || {};
    const users = new Set(current[emoji] || []);
    if (users.has(currentProfile.uid)) users.delete(currentProfile.uid);
    else users.add(currentProfile.uid);
    const updated = { ...current };
    if (users.size === 0) delete updated[emoji];
    else updated[emoji] = Array.from(users);
    await updateDoc(doc(db, 'conversations', activeConv.id, 'messages', msg.id), {
      reactions: updated,
      updatedAt: serverTimestamp(),
    });
  };

  const visibleMessages = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return rawMessages;
    return rawMessages.filter((m) => (decryptedMap[m.id]?.text || '').toLowerCase().includes(q));
  }, [rawMessages, threadSearch, decryptedMap]);

  const visibleOptimistic = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return threadOptimistic;
    return threadOptimistic.filter((m) => m.text.toLowerCase().includes(q));
  }, [threadOptimistic, threadSearch]);

  const pinnedMessage = rawMessages.find((m) => m.pinned && !m.deleted);
  const canEncryptActive = Boolean(
    activeConv?.e2eeEnabled && deviceKeys && peerProfile?.publicIdentityKey,
  );

  return (
    <div className="h-full flex min-h-0">
      {/* Conversation list */}
      <div className="w-64 lg:w-76 shrink-0 border-r border-[var(--bc-border)] bg-[var(--bc-surface)] flex flex-col min-h-0">
        <div className="p-4 border-b border-[var(--bc-border)] flex items-center justify-between">
          <h1 className="font-display text-base font-semibold">Messages</h1>
          <button
            type="button"
            onClick={onGoToFriends}
            className="text-xs text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] cursor-pointer"
          >
            New chat
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--bc-border)]/60">
          {conversations.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <p className="text-xs text-[var(--bc-text-secondary)] leading-relaxed">
                No direct conversations yet. Add a friend to begin messaging.
              </p>
              <button
                type="button"
                onClick={onGoToFriends}
                className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer"
              >
                Go to Friends
              </button>
            </div>
          ) : (
            conversations.map((conv) => {
              const otherId = conv.participants.find((id) => id !== currentProfile.uid) || '';
              const other = profilesMap[otherId];
              const isSelected = activeConv?.id === conv.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className={`w-full flex items-center gap-3 p-3.5 text-left transition-colors cursor-pointer ${
                    isSelected ? 'bg-[var(--bc-surface-muted)]' : 'hover:bg-[var(--bc-surface-muted)]/50'
                  }`}
                >
                  <Avatar
                    name={other?.fullName || 'User'}
                    src={other?.avatarUrl}
                    size="sm"
                    presence={presenceMap?.[otherId] || 'offline'}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium truncate">
                        {other?.fullName || 'User'}
                      </span>
                      <span className="text-[11px] font-mono text-[var(--bc-text-muted)] tabular-nums shrink-0">
                        {conv.lastMessageAt ? formatRelativeDate(conv.lastMessageAt.toDate()) : ''}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--bc-text-muted)] truncate flex items-center gap-1 mt-0.5">
                      {conv.e2eeEnabled && <Lock className="w-3 h-3 shrink-0" />}
                      <span className="truncate">{conv.lastMessagePreview || 'No messages yet'}</span>
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Active chat stage */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--bc-canvas)]">
        {!activeConv || !peerProfile ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <Lock className="w-8 h-8 text-[var(--bc-text-muted)]" />
            <h2 className="font-display text-lg font-semibold">Private Messaging</h2>
            <p className="text-sm text-[var(--bc-text-secondary)] max-w-sm">
              Select a conversation or message a friend. Direct messages are encrypted client-side
              with Web Crypto ECDH P-256 + AES-256-GCM when both devices have published keys.
            </p>
          </div>
        ) : (
          <>
            {/* Thread header */}
            <div className="h-16 px-5 border-b border-[var(--bc-border)] bg-[var(--bc-surface)] flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  name={peerProfile.fullName}
                  src={peerProfile.avatarUrl}
                  size="sm"
                  presence={presenceMap?.[peerProfile.uid] || 'offline'}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-sm font-semibold truncate">
                      {peerProfile.fullName}
                    </h2>
                    <span className="text-xs font-mono text-[var(--bc-text-muted)] truncate hidden sm:inline">
                      @{peerProfile.username}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--bc-text-secondary)] flex items-center gap-1.5">
                    {typingLabel ? (
                      <span className="text-[var(--bc-text)] font-medium">{typingLabel}</span>
                    ) : canEncryptActive ? (
                      <>
                        <ShieldCheck className="w-3 h-3 text-emerald-500 shrink-0" />
                        <span>End-to-end encrypted · {presenceMap?.[peerProfile.uid] || 'offline'}</span>
                      </>
                    ) : (
                      <span>Standard transport · {presenceMap?.[peerProfile.uid] || 'offline'}</span>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isTestFriendUid(peerProfile.uid, currentProfile.uid) && (
                  <button
                    type="button"
                    onClick={() => void sendTestFriendEncryptedReply(currentProfile)}
                    className="mr-1 px-2.5 py-1.5 rounded-lg border border-[var(--bc-border)] text-[11px] font-medium text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer whitespace-nowrap"
                  >
                    Test Reply
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowKeyInfo((v) => !v)}
                  title="Encryption details"
                  className="p-2 rounded-lg text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSearchOpen((v) => !v)}
                  title="Search this conversation locally"
                  className="p-2 rounded-lg text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onStartCall(peerProfile.uid, 'audio')}
                  title="Start voice call"
                  className="p-2 rounded-lg text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                >
                  <Phone className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onStartCall(peerProfile.uid, 'video')}
                  title="Start video call"
                  className="p-2 rounded-lg text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                >
                  <Video className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setReportTarget({
                      reportedUid: peerProfile.uid,
                      reportedLabel: `${peerProfile.fullName} (@${peerProfile.username})`,
                      targetType: 'user',
                      conversationId: activeConv?.id,
                    })
                  }
                  title="Report user"
                  className="p-2 rounded-lg text-[var(--bc-text-secondary)] hover:text-rose-400 hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                >
                  <Flag className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Local thread search */}
            {searchOpen && (
              <div className="px-5 py-2.5 border-b border-[var(--bc-border)] bg-[var(--bc-surface)] flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-[var(--bc-text-muted)]" />
                <input
                  type="text"
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                  placeholder="Search decrypted messages locally…"
                  className="flex-1 bg-transparent text-xs focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setThreadSearch('');
                    setSearchOpen(false);
                  }}
                  className="text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Key fingerprint inspector */}
            {showKeyInfo && (
              <div className="px-5 py-3 border-b border-[var(--bc-border)] bg-[var(--bc-surface-muted)]/60 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-emerald-500" />
                    <span>E2EE Safety Fingerprints (Web Crypto ECDH P-256 + AES-256-GCM)</span>
                  </span>
                  <button type="button" onClick={() => setShowKeyInfo(false)} className="cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="font-mono text-[11px] text-[var(--bc-text-secondary)]">
                  You: {deviceKeys?.fingerprint || 'Unavailable'}
                </p>
                <p className="font-mono text-[11px] text-[var(--bc-text-secondary)]">
                  @{peerProfile.username}: {peerProfile.keyFingerprint || 'Peer has not registered a device key yet'}
                </p>
              </div>
            )}

            {/* Pinned message bar */}
            {pinnedMessage && (
              <div className="px-5 py-2 border-b border-[var(--bc-border)] bg-[var(--bc-surface)]/80 flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-2 truncate text-[var(--bc-text-secondary)]">
                  <Pin className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Pinned: {decryptedMap[pinnedMessage.id]?.text || 'Encrypted message'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleTogglePin(pinnedMessage)}
                  className="text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] cursor-pointer"
                >
                  Unpin
                </button>
              </div>
            )}

            {/* Message list */}
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-3">
              {visibleMessages.length === 0 && visibleOptimistic.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-xs text-[var(--bc-text-muted)] space-y-2 py-16">
                  <Lock className="w-5 h-5" />
                  <p>
                    {threadSearch
                      ? 'No messages match your local search.'
                      : canEncryptActive
                        ? 'Messages here are encrypted on your device before reaching Firestore.'
                        : 'Say hello to start this conversation.'}
                  </p>
                </div>
              ) : (
                <>
                  {visibleMessages.map((msg) => {
                    const isMine = msg.senderId === currentProfile.uid;
                    const decrypted = decryptedMap[msg.id];
                    const isPendingDecrypt = !msg.deleted && msg.isEncrypted && !decrypted;
                    const isDecryptFailed = Boolean(!msg.deleted && msg.isEncrypted && decrypted?.failed);
                    const bodyText = msg.deleted
                      ? 'Message deleted'
                      : decrypted?.text ?? (msg.isEncrypted ? 'Decrypting…' : msg.plaintext || '');
                    const replyTarget = msg.replyToId
                      ? rawMessages.find((m) => m.id === msg.replyToId)
                      : undefined;
                    const readByOther =
                      isMine && (msg.readBy || []).some((u) => u !== currentProfile.uid);

                    return (
                      <div
                        key={msg.id}
                        className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <div className="flex items-end gap-2 max-w-[82%] sm:max-w-[70%]">
                          <div
                            className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed border ${
                              isMine
                                ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] border-transparent'
                                : 'bg-[var(--bc-surface)] text-[var(--bc-text)] border-[var(--bc-border)]'
                            } ${msg.deleted ? 'italic opacity-60' : ''} ${
                              isDecryptFailed ? 'border-amber-500/40' : ''
                            }`}
                          >
                            {replyTarget && (
                              <p className="text-[11px] opacity-70 pb-1.5 mb-1.5 border-b border-current/20 truncate max-w-xs">
                                Replying to: {decryptedMap[replyTarget.id]?.text || 'Message'}
                              </p>
                            )}
                            <p
                              className={`whitespace-pre-wrap break-words ${
                                isPendingDecrypt ? 'opacity-65 italic text-xs' : ''
                              }`}
                            >
                              {bodyText}
                            </p>
                            {isDecryptFailed && (
                              <button
                                type="button"
                                onClick={() => void handleRetryDecrypt(msg)}
                                className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium underline underline-offset-2 opacity-90 hover:opacity-100 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Retry decryption</span>
                              </button>
                            )}
                            {msg.attachment && !msg.deleted && (
                              <AttachmentCard
                                attachment={msg.attachment}
                                senderId={msg.senderId}
                                currentUid={currentProfile.uid}
                                deviceKeys={deviceKeys}
                                senderSigningKey={
                                  msg.senderId === currentProfile.uid
                                    ? currentProfile.publicSigningKey
                                    : peerProfile.publicSigningKey
                                }
                              />
                            )}
                            <div
                              className={`mt-1 flex items-center gap-1.5 text-[10px] font-mono tabular-nums ${
                                isMine ? 'opacity-70 justify-end' : 'text-[var(--bc-text-muted)]'
                              }`}
                            >
                              {msg.isEncrypted && !msg.deleted && (
                                <span title={decrypted?.signatureValid ? 'Signature verified' : 'Encrypted'}>
                                  <Lock className="w-2.5 h-2.5 inline" />
                                </span>
                              )}
                              {msg.edited && !msg.deleted && <span>edited</span>}
                              <span>{msg.createdAt ? formatShortTime(msg.createdAt.toDate()) : ''}</span>
                              {isMine &&
                                (readByOther ? (
                                  <CheckCheck className="w-3 h-3" />
                                ) : (
                                  <Check className="w-3 h-3" />
                                ))}
                            </div>
                          </div>
                        </div>

                        {/* Reactions */}
                        {msg.reactions && Object.keys(msg.reactions).length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {Object.entries(msg.reactions).map(([emoji, users]) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => void handleReaction(msg, emoji)}
                                className="text-[11px] px-1.5 py-0.5 rounded-md border border-[var(--bc-border)] bg-[var(--bc-surface)] cursor-pointer tabular-nums"
                              >
                                {emoji} {users.length}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Hover action toolbar */}
                        {!msg.deleted && (
                          <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1 mt-1 text-[var(--bc-text-muted)]">
                            {QUICK_REACTIONS.slice(0, 3).map((em) => (
                              <button
                                key={em}
                                type="button"
                                onClick={() => void handleReaction(msg, em)}
                                className="p-1 rounded hover:bg-[var(--bc-surface-muted)] text-xs cursor-pointer"
                                aria-label={`React with ${em}`}
                              >
                                {em}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => setReplyTo(msg)}
                              title="Reply"
                              className="p-1 rounded hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                            >
                              <Reply className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleTogglePin(msg)}
                              title="Pin"
                              className="p-1 rounded hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                            >
                              <Pin className="w-3.5 h-3.5" />
                            </button>
                            {isMine && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMsg(msg);
                                    setComposer(decrypted?.text || '');
                                  }}
                                  title="Edit"
                                  className="p-1 rounded hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(msg)}
                                  title="Delete"
                                  className="p-1 rounded hover:bg-[var(--bc-surface-muted)] hover:text-rose-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Optimistic outgoing messages (shown instantaneously at 0ms) */}
                  {visibleOptimistic.map((opt) => (
                    <div key={opt.id} className="flex flex-col items-end">
                      <div className="flex items-end gap-2 max-w-[82%] sm:max-w-[70%]">
                        <div
                          className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed border bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] ${
                            opt.status === 'failed'
                              ? 'border-rose-500/60 opacity-95'
                              : 'border-transparent opacity-85'
                          }`}
                        >
                          <p className="whitespace-pre-wrap break-words">{opt.text}</p>
                          <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] font-mono tabular-nums opacity-75">
                            {opt.isEncrypted && <Lock className="w-2.5 h-2.5 inline" />}
                            <span>{formatShortTime(opt.createdAt)}</span>
                            {opt.status === 'sending' ? (
                              <Clock className="w-3 h-3" aria-label="Sending" />
                            ) : (
                              <AlertCircle className="w-3 h-3 text-rose-300" aria-label="Failed to send" />
                            )}
                          </div>
                        </div>
                      </div>
                      {opt.status === 'failed' && (
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-rose-400">
                          <span>{opt.errorText || 'Send failed.'}</span>
                          <button
                            type="button"
                            onClick={() => handleRetrySend(opt)}
                            className="underline underline-offset-2 hover:text-rose-300 cursor-pointer"
                          >
                            Retry
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDismissFailed(opt.id)}
                            className="text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )}
              <div ref={bottomRef} />
            </div>

            {/* Reply/Edit context strip */}
            {(replyTo || editingMsg) && (
              <div className="px-5 py-2 border-t border-[var(--bc-border)] bg-[var(--bc-surface)] flex items-center justify-between text-xs text-[var(--bc-text-secondary)]">
                <span className="truncate flex items-center gap-2">
                  <SmilePlus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {editingMsg
                      ? 'Editing message'
                      : `Replying to: ${decryptedMap[replyTo!.id]?.text || 'Message'}`}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    setComposer('');
                  }}
                  className="cursor-pointer hover:text-[var(--bc-text)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <UploadStatusBar
              uploading={uploadingFile}
              fileName={uploadingFileName}
              progress={uploadProgress}
              error={uploadErr}
              encrypted={canEncryptActive}
              canRetry={Boolean(
                pendingRetryUpload && pendingRetryUpload.conversationId === activeConv.id,
              )}
              onCancel={() => uploadCancelRef.current?.()}
              onRetry={() => {
                if (pendingRetryUpload && pendingRetryUpload.conversationId === activeConv.id) {
                  void handleFileSelected(pendingRetryUpload.file, pendingRetryUpload.caption);
                }
              }}
              onDismissError={() => {
                setUploadErr(null);
                setPendingRetryUpload(null);
              }}
            />

            {/* Live typing indicator bar above composer */}
            {typingLabel && (
              <div className="px-5 py-1.5 bg-[var(--bc-surface)]/70 border-t border-[var(--bc-border)]/50 text-[11px] text-[var(--bc-text-secondary)]">
                {typingLabel}
              </div>
            )}

            {/* Composer */}
            {messagingRestricted ? (
              <div className="p-4 border-t border-[var(--bc-border)] bg-[var(--bc-surface)] text-center text-xs text-amber-400">
                Your messaging permissions have been restricted by an administrator.
              </div>
            ) : (
            <form
              onSubmit={handleSend}
              className="p-4 border-t border-[var(--bc-border)] bg-[var(--bc-surface)] flex items-center gap-2.5 shrink-0"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*,audio/*,.pdf,.txt,.md,.csv,.json,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.rtf,.zip,.7z,.tar,.gz,.mp3,.wav,.m4a,.ogg,.opus,.aac,.flac,.weba"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFileSelected(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingFile || recordingVoice}
                title="Share file (encrypted before upload when E2EE active)"
                className="p-2.5 rounded-xl border border-[var(--bc-border)] text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer disabled:opacity-50"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <VoiceMessageRecorder
                disabled={uploadingFile}
                onSend={handleSendVoiceMessage}
                onError={(msg) => setUploadErr(msg)}
                onRecordingStateChange={setRecordingVoice}
              />
              <input
                type="text"
                value={composer}
                onChange={(e) => handleComposerChange(e.target.value)}
                onBlur={() => emitTyping(false)}
                placeholder={
                  canEncryptActive
                    ? `Message @${peerProfile.username} (encrypted)…`
                    : `Message @${peerProfile.username}…`
                }
                maxLength={4000}
                className="flex-1 min-w-0 px-4 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
              />
              <button
                type="submit"
                disabled={uploadingFile || recordingVoice || !composer.trim()}
                aria-label="Send message"
                className="p-2.5 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-40"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
            )}
          </>
        )}
      </div>
      <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
    </div>
  );
}
