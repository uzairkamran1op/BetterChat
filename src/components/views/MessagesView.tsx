import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Check,
  CheckCheck,
  FileText,
  Lock,
  Paperclip,
  Pencil,
  Phone,
  Pin,
  Reply,
  Search,
  Send,
  ShieldCheck,
  SmilePlus,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { decryptDirectMessage, type StoredDeviceKeyBundle } from '../../lib/e2ee';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { sendDirectMessageEncrypted, uploadAttachment } from '../../lib/firestoreService';
import { isTestFriendUid, sendTestFriendEncryptedReply } from '../../lib/testFriend';
import { formatRelativeDate, formatShortTime } from '../../lib/validation';
import type { Conversation, DirectMessage, UserProfile } from '../../types';
import { Avatar } from '../common/Avatar';

interface MessagesViewProps {
  currentProfile: UserProfile;
  deviceKeys: StoredDeviceKeyBundle | null;
  conversations: Conversation[];
  selectedConversationId: string | null;
  profilesMap: Record<string, UserProfile>;
  readReceiptsEnabled: boolean;
  onSelectConversation: (id: string) => void;
  onStartCall: (peerUid: string, mode: 'audio' | 'video') => void;
  onGoToFriends: () => void;
}

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂', '👏'];

export function MessagesView({
  currentProfile,
  deviceKeys,
  conversations,
  selectedConversationId,
  profilesMap,
  readReceiptsEnabled,
  onSelectConversation,
  onStartCall,
  onGoToFriends,
}: MessagesViewProps) {
  const [rawMessages, setRawMessages] = useState<DirectMessage[]>([]);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, { text: string; sigValid: boolean }>>({});
  const [composer, setComposer] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<DirectMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<DirectMessage | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState('');
  const [showKeyInfo, setShowKeyInfo] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  const typingTimeoutRef = useRef<number | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === selectedConversationId) || conversations[0] || null,
    [conversations, selectedConversationId],
  );

  const peerUid = activeConv?.participants.find((id) => id !== currentProfile.uid) || '';
  const peerProfile = peerUid ? profilesMap[peerUid] : undefined;

  // Listen to messages in active conversation (paginated limit)
  useEffect(() => {
    if (!activeConv) {
      setRawMessages([]);
      return;
    }
    const path = `conversations/${activeConv.id}/messages`;
    const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(120));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DirectMessage, 'id'>),
        }));
        setRawMessages(docs);

        // Mark latest incoming message as read when read receipts enabled
        if (readReceiptsEnabled) {
          const unread = docs.filter(
            (m) => m.senderId !== currentProfile.uid && !(m.readBy || []).includes(currentProfile.uid),
          );
          unread.slice(-5).forEach((m) => {
            void updateDoc(doc(db, path, m.id), {
              readBy: Array.from(new Set([...(m.readBy || []), currentProfile.uid])).slice(0, 2),
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          });
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
      },
    );
    return unsub;
  }, [activeConv?.id, currentProfile.uid, readReceiptsEnabled]);

  // Listen to peer typing indicator
  useEffect(() => {
    if (!activeConv || !peerUid) return;
    const unsub = onSnapshot(
      doc(db, 'conversations', activeConv.id, 'typing', peerUid),
      (snap) => {
        if (!snap.exists()) {
          setPeerTyping(false);
          return;
        }
        const data = snap.data();
        const updatedAt = data.updatedAt?.toDate?.() as Date | undefined;
        const fresh = updatedAt ? Date.now() - updatedAt.getTime() < 6000 : false;
        setPeerTyping(Boolean(data.isTyping && fresh));
      },
      () => setPeerTyping(false),
    );
    return unsub;
  }, [activeConv?.id, peerUid]);

  // Decrypt E2EE messages client-side
  useEffect(() => {
    if (!deviceKeys || rawMessages.length === 0) return;
    let cancelled = false;
    const run = async () => {
      const next: Record<string, { text: string; sigValid: boolean }> = {};
      await Promise.all(
        rawMessages.map(async (msg) => {
          if (msg.deleted) {
            next[msg.id] = { text: 'Message deleted', sigValid: true };
            return;
          }
          if (!msg.isEncrypted) {
            next[msg.id] = { text: msg.plaintext || '', sigValid: false };
            return;
          }
          const senderSigKey =
            msg.senderId === currentProfile.uid
              ? deviceKeys.publicSigningKeyB64
              : peerProfile?.publicSigningKey;
          const res = await decryptDirectMessage(msg, currentProfile.uid, deviceKeys, senderSigKey);
          next[msg.id] = { text: res.text, sigValid: res.signatureValid };
        }),
      );
      if (!cancelled) setDecryptedMap(next);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [rawMessages, deviceKeys, currentProfile.uid, peerProfile?.publicSigningKey]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [rawMessages.length, activeConv?.id]);

  const emitTyping = (isTyping: boolean) => {
    if (!activeConv) return;
    void setDoc(doc(db, 'conversations', activeConv.id, 'typing', currentProfile.uid), {
      uid: currentProfile.uid,
      isTyping,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  };

  const handleComposerChange = (val: string) => {
    setComposer(val);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    if (val.trim()) {
      typingTimeoutRef.current = window.setTimeout(() => emitTyping(false), 3000);
    } else {
      emitTyping(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !peerProfile) return;
    const text = composer.trim();
    if (!text) return;

    setSending(true);
    setUploadErr(null);
    emitTyping(false);

    try {
      if (editingMsg) {
        // Edit existing message (re-encrypt when E2EE is enabled)
        if (editingMsg.isEncrypted && deviceKeys && peerProfile.publicIdentityKey) {
          const { encryptDirectMessage } = await import('../../lib/e2ee');
          const env = await encryptDirectMessage(text, deviceKeys, peerProfile.publicIdentityKey);
          await updateDoc(doc(db, 'conversations', activeConv.id, 'messages', editingMsg.id), {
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
          await updateDoc(doc(db, 'conversations', activeConv.id, 'messages', editingMsg.id), {
            plaintext: text.slice(0, 4000),
            edited: true,
            updatedAt: serverTimestamp(),
          });
        }
        setEditingMsg(null);
      } else {
        await sendDirectMessageEncrypted({
          conversationId: activeConv.id,
          senderProfile: currentProfile,
          recipientProfile: peerProfile,
          text,
          senderKeys: deviceKeys,
          e2eeEnabled: activeConv.e2eeEnabled,
          replyToId: replyTo?.id,
        });
        setReplyTo(null);
      }
      setComposer('');
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleFileSelected = async (file: File) => {
    if (!activeConv || !peerProfile) return;
    setUploadErr(null);
    setSending(true);
    try {
      const attachment = await uploadAttachment(
        `encrypted_attachments/${activeConv.id}`,
        file,
        activeConv.e2eeEnabled,
      );
      await sendDirectMessageEncrypted({
        conversationId: activeConv.id,
        senderProfile: currentProfile,
        recipientProfile: peerProfile,
        text: composer.trim() || `Shared ${file.name}`,
        senderKeys: deviceKeys,
        e2eeEnabled: activeConv.e2eeEnabled,
        attachment,
      });
      setComposer('');
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setSending(false);
    }
  };

  const handleDelete = async (msg: DirectMessage) => {
    if (!activeConv) return;
    await updateDoc(doc(db, 'conversations', activeConv.id, 'messages', msg.id), {
      deleted: true,
      updatedAt: serverTimestamp(),
    });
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
                    presence={other?.statusVisibility || 'online'}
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
                  presence={peerProfile.statusVisibility || 'online'}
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
                    {canEncryptActive ? (
                      <>
                        <ShieldCheck className="w-3 h-3 text-emerald-500 shrink-0" />
                        <span>End-to-end encrypted</span>
                      </>
                    ) : (
                      <span>Standard transport · awaiting peer device key</span>
                    )}
                    {peerTyping && <span className="text-[var(--bc-text)]">· Typing…</span>}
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
              {visibleMessages.length === 0 ? (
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
                visibleMessages.map((msg) => {
                  const isMine = msg.senderId === currentProfile.uid;
                  const decrypted = decryptedMap[msg.id];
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
                          } ${msg.deleted ? 'italic opacity-60' : ''}`}
                        >
                          {replyTarget && (
                            <p className="text-[11px] opacity-70 pb-1.5 mb-1.5 border-b border-current/20 truncate max-w-xs">
                              Replying to: {decryptedMap[replyTarget.id]?.text || 'Message'}
                            </p>
                          )}
                          <p className="whitespace-pre-wrap break-words">{bodyText}</p>
                          {msg.attachment && !msg.deleted && (
                            <a
                              href={msg.attachment.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-2 flex items-center gap-2 text-xs underline underline-offset-2 opacity-90"
                            >
                              <FileText className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{msg.attachment.name}</span>
                              {msg.attachment.encrypted && <Lock className="w-3 h-3 shrink-0" />}
                            </a>
                          )}
                          <div
                            className={`mt-1 flex items-center gap-1.5 text-[10px] font-mono tabular-nums ${
                              isMine ? 'opacity-70 justify-end' : 'text-[var(--bc-text-muted)]'
                            }`}
                          >
                            {msg.isEncrypted && !msg.deleted && (
                              <span title={decrypted?.sigValid ? 'Signature verified' : 'Encrypted'}>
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
                })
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
                      ? `Editing message`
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

            {uploadErr && (
              <p className="px-5 py-2 text-xs text-rose-400 border-t border-[var(--bc-border)] bg-[var(--bc-surface)]">
                {uploadErr}
              </p>
            )}

            {/* Composer */}
            <form
              onSubmit={handleSend}
              className="p-4 border-t border-[var(--bc-border)] bg-[var(--bc-surface)] flex items-center gap-2.5 shrink-0"
            >
              <input
                ref={fileInputRef}
                type="file"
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
                disabled={sending}
                title="Share file (encrypted before upload when E2EE active)"
                className="p-2.5 rounded-xl border border-[var(--bc-border)] text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer disabled:opacity-50"
              >
                <Paperclip className="w-4 h-4" />
              </button>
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
                className="flex-1 px-4 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
              />
              <button
                type="submit"
                disabled={sending || !composer.trim()}
                aria-label="Send message"
                className="p-2.5 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-40"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
