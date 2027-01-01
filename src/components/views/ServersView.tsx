import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Check,
  Compass,
  Copy,
  Hash,
  LogOut,
  Megaphone,
  Paperclip,
  Plus,
  Send,
  Shield,
  Trash2,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import {
  createServer,
  createServerChannel,
  deleteMessageAttachmentObject,
  fetchMultipleProfiles,
  joinPublicServer,
  joinServerByInvite,
  uploadAttachment,
  type UploadProgressState,
} from '../../lib/firestoreService';
import { channelNameSchema, formatShortTime, serverNameSchema } from '../../lib/validation';
import type { Channel, Server, ServerMember, SharedMessage, UserProfile } from '../../types';
import { AttachmentCard } from '../common/AttachmentCard';
import { Avatar } from '../common/Avatar';
import { UploadStatusBar } from '../common/UploadStatusBar';

interface ServersViewProps {
  currentProfile: UserProfile;
  servers: Server[];
  selectedServerId: string | null;
  profilesMap: Record<string, UserProfile>;
  onSelectServer: (id: string | null) => void;
  onRefreshServers: () => void;
}

export function ServersView({
  currentProfile,
  servers,
  selectedServerId,
  profilesMap,
  onSelectServer,
  onRefreshServers,
}: ServersViewProps) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [members, setMembers] = useState<ServerMember[]>([]);
  const [memberProfiles, setMemberProfiles] = useState<Record<string, UserProfile>>({});
  const [messages, setMessages] = useState<SharedMessage[]>([]);
  const [publicServers, setPublicServers] = useState<Server[]>([]);
  const [composer, setComposer] = useState('');

  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [sName, setSName] = useState('');
  const [sDesc, setSDesc] = useState('');
  const [sPublic, setSPublic] = useState(true);
  const [inviteInput, setInviteInput] = useState('');
  const [chName, setChName] = useState('');
  const [chType, setChType] = useState<Channel['type']>('text');
  const [chCategory, setChCategory] = useState('Text Channels');
  const [chTopic, setChTopic] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [uploadingFileName, setUploadingFileName] = useState<string | undefined>(undefined);
  const [pendingRetryFile, setPendingRetryFile] = useState<{
    file: File;
    serverId: string;
    channelId: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadCancelRef = useRef<(() => void) | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeServer = useMemo(
    () => servers.find((s) => s.id === selectedServerId) || servers[0] || null,
    [servers, selectedServerId],
  );

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || channels[0] || null,
    [channels, activeChannelId],
  );

  const myRole = members.find((m) => m.uid === currentProfile.uid)?.role;
  const isOwnerOrAdmin = myRole === 'owner' || myRole === 'admin';
  const isStaff = isOwnerOrAdmin || myRole === 'moderator';

  // Fetch discoverable public servers
  useEffect(() => {
    void getDocs(query(collection(db, 'servers'), where('isPublic', '==', true), limit(12)))
      .then((snap) => {
        setPublicServers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Server, 'id'>) })));
      })
      .catch(() => {});
  }, [servers.length]);

  // Listen to channels & members of active server
  useEffect(() => {
    if (!activeServer) {
      setChannels([]);
      setMembers([]);
      return;
    }

    const serverId = activeServer.id;
    const unsubCh = onSnapshot(
      query(collection(db, 'servers', serverId, 'channels'), orderBy('order', 'asc')),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Channel, 'id'>) }));
        setChannels(list);
      },
      (err) => {
        if (err.code === 'permission-denied') {
          setChannels([]);
          return;
        }
        setError(err.message);
      },
    );

    const unsubMem = onSnapshot(
      collection(db, 'servers', serverId, 'members'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as ServerMember);
        setMembers(list);
        void fetchMultipleProfiles(list.map((m) => m.uid)).then((map) =>
          setMemberProfiles((prev) => ({ ...prev, ...map })),
        );
      },
      (err) => {
        if (err.code === 'permission-denied') {
          setMembers([]);
          return;
        }
        setError(err.message);
      },
    );

    return () => {
      unsubCh();
      unsubMem();
    };
  }, [activeServer?.id]);

  // Listen to active channel messages
  useEffect(() => {
    if (!activeServer || !activeChannel) {
      setMessages([]);
      return;
    }
    const q = query(
      collection(db, 'servers', activeServer.id, 'channels', activeChannel.id, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(120),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setMessages(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SharedMessage, 'id'>) })),
        );
      },
      (err) => {
        if (err.code === 'permission-denied') {
          setMessages([]);
          return;
        }
        setError(err.message);
      },
    );
    return unsub;
  }, [activeServer?.id, activeChannel?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeChannel?.id]);

  const handleCreateServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = serverNameSchema.safeParse(sName);
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    try {
      const { serverId } = await createServer({
        name: parsed.data,
        description: sDesc,
        isPublic: sPublic,
        owner: currentProfile,
      });
      setSName('');
      setSDesc('');
      setShowCreate(false);
      onRefreshServers();
      onSelectServer(serverId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create server.');
    }
  };

  const handleJoinByInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const serverId = await joinServerByInvite(inviteInput, currentProfile.uid);
      setInviteInput('');
      setShowJoin(false);
      onRefreshServers();
      onSelectServer(serverId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid invite code.');
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeServer) return;
    setError(null);
    const parsed = channelNameSchema.safeParse(chName);
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    try {
      await createServerChannel(activeServer.id, {
        name: parsed.data,
        type: chType,
        category: chCategory,
        topic: chTopic,
      });
      setChName('');
      setChTopic('');
      setShowNewChannel(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create channel.');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeServer || !activeChannel || !composer.trim()) return;
    const text = composer.trim();
    setComposer('');
    await addDoc(
      collection(db, 'servers', activeServer.id, 'channels', activeChannel.id, 'messages'),
      {
        senderId: currentProfile.uid,
        text: text.slice(0, 4000),
        reactions: {},
        edited: false,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    );
  };

  const handleUploadFile = async (file: File) => {
    if (!activeServer || !activeChannel) return;
    const serverId = activeServer.id;
    const channelId = activeChannel.id;
    setError(null);
    setUploadingFile(true);
    setUploadingFileName(file.name);
    setUploadProgress({
      phase: 'uploading',
      bytesTransferred: 0,
      totalBytes: file.size,
      percent: 0,
    });
    setPendingRetryFile({ file, serverId, channelId });
    try {
      const attachment = await uploadAttachment({
        scope: 'server',
        targetId: serverId,
        file,
        encrypt: false,
        onProgress: setUploadProgress,
        onTaskCreated: (cancel) => {
          uploadCancelRef.current = cancel;
        },
      });
      await addDoc(
        collection(db, 'servers', serverId, 'channels', channelId, 'messages'),
        {
          senderId: currentProfile.uid,
          text: `Shared ${file.name}`,
          attachment,
          reactions: {},
          edited: false,
          deleted: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );
      setPendingRetryFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      uploadCancelRef.current = null;
      setUploadingFile(false);
      setUploadProgress(null);
      setUploadingFileName(undefined);
    }
  };

  const handleLeaveServer = async () => {
    if (!activeServer) return;
    const serverId = activeServer.id;
    // Detach active server view before revoking membership to avoid permission-denied race
    onSelectServer(null);
    setActiveChannelId(null);
    setChannels([]);
    setMembers([]);
    setMessages([]);
    try {
      await deleteDoc(doc(db, 'servers', serverId, 'members', currentProfile.uid));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to leave server.');
    }
    onRefreshServers();
  };

  const handleRoleChange = async (member: ServerMember, nextRole: ServerMember['role']) => {
    if (!activeServer || member.role === 'owner') return;
    await updateDoc(doc(db, 'servers', activeServer.id, 'members', member.uid), { role: nextRole });
  };

  const copyInvite = () => {
    if (!activeServer) return;
    void navigator.clipboard?.writeText(activeServer.inviteCode);
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const groupedChannels = useMemo(() => {
    const map = new Map<string, Channel[]>();
    channels.forEach((ch) => {
      const cat = ch.category || 'Channels';
      map.set(cat, [...(map.get(cat) || []), ch]);
    });
    return Array.from(map.entries());
  }, [channels]);

  return (
    <div className="h-full flex min-h-0">
      {/* Server rail */}
      <div className="w-60 shrink-0 border-r border-[var(--bc-border)] bg-[var(--bc-surface)] flex flex-col min-h-0">
        <div className="p-4 border-b border-[var(--bc-border)] flex items-center justify-between gap-2">
          <h1 className="font-display text-base font-semibold">Servers</h1>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowJoin(true)}
              title="Join via invite code"
              className="p-1.5 rounded-lg border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              title="Create server"
              className="p-1.5 rounded-lg border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {servers.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                onSelectServer(s.id);
                setActiveChannelId(null);
              }}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                activeServer?.id === s.id
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)]'
                  : 'hover:bg-[var(--bc-surface-muted)]'
              }`}
            >
              <span className="w-7 h-7 rounded-lg border border-current/20 flex items-center justify-center font-display text-xs font-semibold shrink-0">
                {s.name.slice(0, 2).toUpperCase()}
              </span>
              <span className="text-sm font-medium truncate">{s.name}</span>
            </button>
          ))}

          {publicServers.filter((p) => !servers.some((s) => s.id === p.id)).length > 0 && (
            <div className="pt-4 mt-2 border-t border-[var(--bc-border)] space-y-1">
              <p className="px-2 text-[11px] text-[var(--bc-text-muted)]">Discover public</p>
              {publicServers
                .filter((p) => !servers.some((s) => s.id === p.id))
                .map((pub) => (
                  <button
                    key={pub.id}
                    type="button"
                    onClick={async () => {
                      await joinPublicServer(pub.id, currentProfile.uid);
                      onRefreshServers();
                      onSelectServer(pub.id);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bc-surface-muted)] text-left text-xs cursor-pointer"
                  >
                    <span className="truncate">{pub.name}</span>
                    <span className="text-[var(--bc-text-muted)] shrink-0">Join</span>
                  </button>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* Main server workspace */}
      {!activeServer ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4 bg-[var(--bc-canvas)]">
          <Compass className="w-9 h-9 text-[var(--bc-text-muted)]" />
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-semibold">Communities & Servers</h2>
            <p className="text-sm text-[var(--bc-text-secondary)] max-w-md">
              Launch a structured community with channel categories, announcements, voice lounges,
              invite codes, and tiered roles.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="px-4 py-2 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer"
            >
              Create Server
            </button>
            <button
              type="button"
              onClick={() => setShowJoin(true)}
              className="px-4 py-2 rounded-xl text-sm border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
            >
              Join with Invite
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex min-w-0 min-h-0">
          {/* Channels sidebar */}
          <div className="w-52 shrink-0 border-r border-[var(--bc-border)] bg-[var(--bc-surface)] flex flex-col min-h-0">
            <div className="p-3.5 border-b border-[var(--bc-border)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-sm font-semibold truncate">{activeServer.name}</span>
                {isOwnerOrAdmin && (
                  <button
                    type="button"
                    onClick={() => setShowNewChannel(true)}
                    title="Create channel"
                    className="p-1 rounded hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={copyInvite}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bc-canvas)] border border-[var(--bc-border)] text-[11px] font-mono text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] cursor-pointer"
              >
                <span className="truncate">{activeServer.inviteCode}</span>
                {copiedCode ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-4">
              {groupedChannels.map(([cat, list]) => (
                <div key={cat} className="space-y-0.5">
                  <p className="px-2 text-[11px] text-[var(--bc-text-muted)]">{cat}</p>
                  {list.map((ch) => {
                    const Icon =
                      ch.type === 'announcement'
                        ? Megaphone
                        : ch.type === 'voice'
                          ? Volume2
                          : Hash;
                    const selected = activeChannel?.id === ch.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setActiveChannelId(ch.id)}
                        className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                          selected
                            ? 'bg-[var(--bc-surface-muted)] text-[var(--bc-text)] font-medium'
                            : 'text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)]/50'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{ch.name}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="p-2.5 border-t border-[var(--bc-border)]">
              <button
                type="button"
                onClick={() => void handleLeaveServer()}
                className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs text-[var(--bc-text-muted)] hover:text-rose-400 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Leave server</span>
              </button>
            </div>
          </div>

          {/* Channel messages */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--bc-canvas)]">
            <div className="h-14 px-5 border-b border-[var(--bc-border)] bg-[var(--bc-surface)] flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Hash className="w-4 h-4 text-[var(--bc-text-muted)] shrink-0" />
                <span className="font-display text-sm font-semibold truncate">
                  {activeChannel?.name || 'channel'}
                </span>
                {activeChannel?.topic && (
                  <span className="hidden md:inline text-xs text-[var(--bc-text-muted)] truncate">
                    · {activeChannel.topic}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowMembers((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--bc-border)] text-xs cursor-pointer shrink-0 tabular-nums"
              >
                <Users className="w-3.5 h-3.5" />
                <span>{members.length}</span>
              </button>
            </div>

            <div className="flex-1 flex min-h-0">
              <div className="flex-1 flex flex-col min-w-0">
                <div className="flex-1 overflow-y-auto px-5 py-5 space-y-3">
                  {messages.length === 0 ? (
                    <div className="py-16 text-center space-y-1.5">
                      <p className="font-display text-base font-semibold">
                        Welcome to #{activeChannel?.name}
                      </p>
                      <p className="text-xs text-[var(--bc-text-muted)]">
                        {activeChannel?.topic || 'This is the beginning of this channel.'}
                      </p>
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const sender = memberProfiles[msg.senderId] || profilesMap[msg.senderId];
                      const canDel = msg.senderId === currentProfile.uid || isStaff;
                      return (
                        <div key={msg.id} className="flex items-start gap-3 group">
                          <Avatar name={sender?.fullName || 'Member'} src={sender?.avatarUrl} size="sm" />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold">{sender?.fullName || 'Member'}</span>
                              <span className="font-mono text-[10px] text-[var(--bc-text-muted)] tabular-nums">
                                {msg.createdAt ? formatShortTime(msg.createdAt.toDate()) : ''}
                              </span>
                            </div>
                            <p className={`text-sm break-words ${msg.deleted ? 'italic text-[var(--bc-text-muted)]' : ''}`}>
                              {msg.deleted ? 'Message deleted' : msg.text}
                            </p>
                            {msg.attachment && !msg.deleted && (
                              <AttachmentCard
                                attachment={msg.attachment}
                                senderId={msg.senderId}
                                currentUid={currentProfile.uid}
                                deviceKeys={null}
                                compact
                              />
                            )}
                          </div>
                          {canDel && !msg.deleted && activeChannel && (
                            <button
                              type="button"
                              onClick={() => {
                                void updateDoc(
                                  doc(db, 'servers', activeServer.id, 'channels', activeChannel.id, 'messages', msg.id),
                                  { deleted: true, updatedAt: serverTimestamp() },
                                );
                                if (msg.attachment?.storageKey) {
                                  void deleteMessageAttachmentObject(msg.attachment);
                                }
                              }}
                              className="opacity-0 group-hover:opacity-100 p-1 text-[var(--bc-text-muted)] hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                  <div ref={bottomRef} />
                </div>

                <UploadStatusBar
                  uploading={uploadingFile}
                  fileName={uploadingFileName}
                  progress={uploadProgress}
                  error={error}
                  canRetry={Boolean(
                    pendingRetryFile &&
                      pendingRetryFile.serverId === activeServer.id &&
                      pendingRetryFile.channelId === activeChannel?.id,
                  )}
                  onCancel={() => uploadCancelRef.current?.()}
                  onRetry={() => {
                    if (
                      pendingRetryFile &&
                      pendingRetryFile.serverId === activeServer.id &&
                      pendingRetryFile.channelId === activeChannel?.id
                    ) {
                      void handleUploadFile(pendingRetryFile.file);
                    }
                  }}
                  onDismissError={() => {
                    setError(null);
                    setPendingRetryFile(null);
                  }}
                />

                <form
                  onSubmit={handleSendMessage}
                  className="p-4 border-t border-[var(--bc-border)] bg-[var(--bc-surface)] flex items-center gap-2.5 shrink-0"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*,.pdf,.txt,.md,.csv,.json,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.rtf,.zip,.7z,.tar,.gz,.mp3,.wav,.m4a,.ogg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadFile(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadingFile}
                    onClick={() => fileInputRef.current?.click()}
                    className="p-2.5 rounded-xl border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer disabled:opacity-50"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>
                  <input
                    type="text"
                    value={composer}
                    onChange={(e) => setComposer(e.target.value)}
                    placeholder={`Message #${activeChannel?.name || 'channel'}…`}
                    maxLength={4000}
                    className="flex-1 px-4 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
                  />
                  <button
                    type="submit"
                    disabled={!composer.trim()}
                    className="p-2.5 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer disabled:opacity-40"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>

              {showMembers && (
                <div className="w-60 shrink-0 border-l border-[var(--bc-border)] bg-[var(--bc-surface)] p-4 overflow-y-auto space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[var(--bc-text-secondary)]">
                      Members ({members.length})
                    </h3>
                    <button type="button" onClick={() => setShowMembers(false)} className="cursor-pointer">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {members.map((m) => {
                    const mp = memberProfiles[m.uid] || profilesMap[m.uid];
                    return (
                      <div key={m.uid} className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar name={mp?.fullName || 'Member'} src={mp?.avatarUrl} size="xs" />
                          <div className="min-w-0">
                            <p className="font-medium truncate">{mp?.fullName || 'Member'}</p>
                            <p className="text-[10px] text-[var(--bc-text-muted)] capitalize flex items-center gap-1">
                              {m.role !== 'member' && <Shield className="w-2.5 h-2.5" />}
                              <span>{m.role}</span>
                            </p>
                          </div>
                        </div>
                        {isOwnerOrAdmin && m.role !== 'owner' && m.uid !== currentProfile.uid && (
                          <select
                            value={m.role}
                            onChange={(e) => void handleRoleChange(m, e.target.value as ServerMember['role'])}
                            className="bg-[var(--bc-canvas)] border border-[var(--bc-border)] rounded px-1 py-0.5 text-[10px]"
                          >
                            <option value="member">member</option>
                            <option value="moderator">mod</option>
                            <option value="admin">admin</option>
                          </select>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create Server Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#08080A]/80 backdrop-blur-sm p-4"
          onClick={() => setShowCreate(false)}
        >
          <form
            onSubmit={handleCreateServer}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">Create Server</h2>
              <button type="button" onClick={() => setShowCreate(false)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            {error && <p className="text-xs text-rose-400">{error}</p>}
            <input
              type="text"
              value={sName}
              onChange={(e) => setSName(e.target.value)}
              placeholder="Server name"
              required
              maxLength={80}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
            />
            <textarea
              value={sDesc}
              onChange={(e) => setSDesc(e.target.value)}
              placeholder="Server description"
              rows={2}
              maxLength={400}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)] resize-none"
            />
            <label className="flex items-center gap-2 text-xs text-[var(--bc-text-secondary)] cursor-pointer">
              <input type="checkbox" checked={sPublic} onChange={(e) => setSPublic(e.target.checked)} />
              <span>List this server in public discovery</span>
            </label>
            <button type="submit" className="w-full py-2.5 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer">
              Create Server
            </button>
          </form>
        </div>
      )}

      {/* Join Server Modal */}
      {showJoin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#08080A]/80 backdrop-blur-sm p-4"
          onClick={() => setShowJoin(false)}
        >
          <form
            onSubmit={handleJoinByInvite}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">Join via Invite</h2>
              <button type="button" onClick={() => setShowJoin(false)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            {error && <p className="text-xs text-rose-400">{error}</p>}
            <input
              type="text"
              value={inviteInput}
              onChange={(e) => setInviteInput(e.target.value)}
              placeholder="BC-XXXXXXXX"
              required
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm font-mono uppercase focus:outline-none focus:border-[var(--bc-accent)]"
            />
            <button type="submit" className="w-full py-2.5 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer">
              Join Server
            </button>
          </form>
        </div>
      )}

      {/* New Channel Modal */}
      {showNewChannel && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#08080A]/80 backdrop-blur-sm p-4"
          onClick={() => setShowNewChannel(false)}
        >
          <form
            onSubmit={handleCreateChannel}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">Create Channel</h2>
              <button type="button" onClick={() => setShowNewChannel(false)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <input
              type="text"
              value={chName}
              onChange={(e) => setChName(e.target.value)}
              placeholder="channel-name"
              required
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none"
            />
            <select
              value={chType}
              onChange={(e) => setChType(e.target.value as Channel['type'])}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm"
            >
              <option value="text">Text Channel</option>
              <option value="announcement">Announcement</option>
              <option value="voice">Voice Channel</option>
            </select>
            <input
              type="text"
              value={chCategory}
              onChange={(e) => setChCategory(e.target.value)}
              placeholder="Category"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none"
            />
            <input
              type="text"
              value={chTopic}
              onChange={(e) => setChTopic(e.target.value)}
              placeholder="Topic (optional)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none"
            />
            <button type="submit" className="w-full py-2.5 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer">
              Create Channel
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
