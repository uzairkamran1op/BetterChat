import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  increment,
} from 'firebase/firestore';
import {
  LogOut,
  Paperclip,
  Plus,
  Send,
  Settings2,
  Shield,
  Trash2,
  UserPlus,
  UsersRound,
  X,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import {
  createGroup,
  deleteMessageAttachmentObject,
  fetchMultipleProfiles,
  uploadAttachment,
  type UploadProgressState,
} from '../../lib/firestoreService';
import { formatShortTime, groupNameSchema } from '../../lib/validation';
import type { Friendship, Group, GroupMember, SharedMessage, UserProfile } from '../../types';
import { AttachmentCard } from '../common/AttachmentCard';
import { Avatar } from '../common/Avatar';
import { UploadStatusBar } from '../common/UploadStatusBar';

interface GroupsViewProps {
  currentProfile: UserProfile;
  groups: Group[];
  selectedGroupId: string | null;
  friendships: Friendship[];
  profilesMap: Record<string, UserProfile>;
  onSelectGroup: (id: string | null) => void;
  onRefreshGroups: () => void;
}

export function GroupsView({
  currentProfile,
  groups,
  selectedGroupId,
  friendships,
  profilesMap,
  onSelectGroup,
  onRefreshGroups,
}: GroupsViewProps) {
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [memberProfiles, setMemberProfiles] = useState<Record<string, UserProfile>>({});
  const [messages, setMessages] = useState<SharedMessage[]>([]);
  const [composer, setComposer] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [uploadingFileName, setUploadingFileName] = useState<string | undefined>(undefined);
  const [pendingRetryFile, setPendingRetryFile] = useState<{ file: File; groupId: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadCancelRef = useRef<(() => void) | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || groups[0] || null,
    [groups, selectedGroupId],
  );

  const friendUids = friendships.map((f) => f.participants.find((id) => id !== currentProfile.uid) || '');
  const myMembership = members.find((m) => m.uid === currentProfile.uid);
  const isAdmin = myMembership?.role === 'owner' || myMembership?.role === 'admin';

  // Listen to active group's members
  useEffect(() => {
    if (!activeGroup) {
      setMembers([]);
      return;
    }
    const unsub = onSnapshot(
      collection(db, 'groups', activeGroup.id, 'members'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as GroupMember);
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
    return unsub;
  }, [activeGroup?.id]);

  // Listen to active group's messages
  useEffect(() => {
    if (!activeGroup) {
      setMessages([]);
      return;
    }
    const q = query(
      collection(db, 'groups', activeGroup.id, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(120),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setMessages(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SharedMessage, 'id'>),
          })),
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
  }, [activeGroup?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeGroup?.id]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = groupNameSchema.safeParse(groupName);
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setBusy(true);
    try {
      const id = await createGroup({
        name: parsed.data,
        description: groupDesc,
        owner: currentProfile,
        memberUids: selectedFriends,
      });
      setGroupName('');
      setGroupDesc('');
      setSelectedFriends([]);
      setShowCreate(false);
      onRefreshGroups();
      onSelectGroup(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create group.');
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGroup || !composer.trim()) return;
    const text = composer.trim();
    setComposer('');
    const mentions = Array.from(text.matchAll(/@([a-zA-Z0-9_]+)/g)).map((m) => m[1]).slice(0, 20);
    await addDoc(collection(db, 'groups', activeGroup.id, 'messages'), {
      senderId: currentProfile.uid,
      text: text.slice(0, 4000),
      mentions,
      reactions: {},
      edited: false,
      deleted: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'groups', activeGroup.id), {
      lastMessagePreview: text.slice(0, 120),
      lastSenderId: currentProfile.uid,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  };

  const handleUploadFile = async (file: File) => {
    if (!activeGroup) return;
    const groupId = activeGroup.id;
    setError(null);
    setUploadingFile(true);
    setUploadingFileName(file.name);
    setUploadProgress({
      phase: 'uploading',
      bytesTransferred: 0,
      totalBytes: file.size,
      percent: 0,
    });
    setPendingRetryFile({ file, groupId });
    try {
      const attachment = await uploadAttachment({
        scope: 'group',
        targetId: groupId,
        file,
        encrypt: false,
        onProgress: setUploadProgress,
        onTaskCreated: (cancel) => {
          uploadCancelRef.current = cancel;
        },
      });
      await addDoc(collection(db, 'groups', groupId, 'messages'), {
        senderId: currentProfile.uid,
        text: `Shared ${file.name}`,
        attachment,
        reactions: {},
        edited: false,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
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

  const handleAddMember = async (uid: string) => {
    if (!activeGroup) return;
    await setDoc(doc(db, 'groups', activeGroup.id, 'members', uid), {
      uid,
      role: 'member',
      joinedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'groups', activeGroup.id), {
      memberCount: increment(1),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  };

  const handleToggleAdmin = async (member: GroupMember) => {
    if (!activeGroup || member.role === 'owner') return;
    await updateDoc(doc(db, 'groups', activeGroup.id, 'members', member.uid), {
      role: member.role === 'admin' ? 'member' : 'admin',
    });
  };

  const handleRemoveMember = async (uid: string) => {
    if (!activeGroup) return;
    const groupId = activeGroup.id;
    const isSelf = uid === currentProfile.uid;
    if (isSelf) {
      // Detach active group listeners before revoking own membership
      onSelectGroup(null);
      setMembers([]);
      setMessages([]);
    }
    try {
      await deleteDoc(doc(db, 'groups', groupId, 'members', uid));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update membership.');
    }
    if (isSelf) {
      onRefreshGroups();
    }
  };

  const handleReact = async (msg: SharedMessage, emoji: string) => {
    if (!activeGroup) return;
    const current = msg.reactions || {};
    const set = new Set(current[emoji] || []);
    if (set.has(currentProfile.uid)) set.delete(currentProfile.uid);
    else set.add(currentProfile.uid);
    const updated = { ...current };
    if (set.size === 0) delete updated[emoji];
    else updated[emoji] = Array.from(set);
    await updateDoc(doc(db, 'groups', activeGroup.id, 'messages', msg.id), {
      reactions: updated,
      updatedAt: serverTimestamp(),
    });
  };

  return (
    <div className="h-full flex min-h-0">
      {/* Groups sidebar */}
      <div className="w-64 lg:w-72 shrink-0 border-r border-[var(--bc-border)] bg-[var(--bc-surface)] flex flex-col min-h-0">
        <div className="p-4 border-b border-[var(--bc-border)] flex items-center justify-between">
          <h1 className="font-display text-base font-semibold">Groups</h1>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            title="Create group"
            className="p-1.5 rounded-lg border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--bc-border)]/60">
          {groups.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <p className="text-xs text-[var(--bc-text-secondary)]">
                No group chats yet. Create one with your friends.
              </p>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer"
              >
                Create Group
              </button>
            </div>
          ) : (
            groups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => onSelectGroup(g.id)}
                className={`w-full flex items-center gap-3 p-3.5 text-left transition-colors cursor-pointer ${
                  activeGroup?.id === g.id ? 'bg-[var(--bc-surface-muted)]' : 'hover:bg-[var(--bc-surface-muted)]/50'
                }`}
              >
                <div className="w-9 h-9 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] flex items-center justify-center shrink-0">
                  <UsersRound className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium truncate">{g.name}</p>
                  <p className="text-xs text-[var(--bc-text-muted)] truncate tabular-nums">
                    {g.memberCount || 1} members · {g.lastMessagePreview || 'Active'}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Group stage */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--bc-canvas)]">
        {!activeGroup ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <UsersRound className="w-8 h-8 text-[var(--bc-text-muted)]" />
            <h2 className="font-display text-lg font-semibold">Group Conversations</h2>
            <p className="text-sm text-[var(--bc-text-secondary)] max-w-sm">
              Create private multi-member rooms with admins, mentions, reactions, and media sharing.
            </p>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer"
            >
              Create your first group
            </button>
          </div>
        ) : (
          <>
            <div className="h-16 px-5 border-b border-[var(--bc-border)] bg-[var(--bc-surface)] flex items-center justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold truncate">{activeGroup.name}</h2>
                <p className="text-xs text-[var(--bc-text-muted)] truncate">
                  {members.length} members {activeGroup.description ? `· ${activeGroup.description}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInfo((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--bc-border)] text-xs hover:bg-[var(--bc-surface-muted)] cursor-pointer shrink-0"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>Members</span>
              </button>
            </div>

            <div className="flex-1 flex min-h-0">
              <div className="flex-1 flex flex-col min-w-0">
                <div className="flex-1 overflow-y-auto px-5 py-5 space-y-3">
                  {messages.length === 0 ? (
                    <p className="text-center text-xs text-[var(--bc-text-muted)] py-12">
                      No messages in {activeGroup.name} yet.
                    </p>
                  ) : (
                    messages.map((msg) => {
                      const sender = memberProfiles[msg.senderId] || profilesMap[msg.senderId];
                      const isMine = msg.senderId === currentProfile.uid;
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
                            <div className="flex items-center gap-1.5 pt-0.5">
                              {Object.entries(msg.reactions || {}).map(([em, list]) => (
                                <button
                                  key={em}
                                  type="button"
                                  onClick={() => void handleReact(msg, em)}
                                  className="text-[11px] px-1.5 py-0.5 rounded border border-[var(--bc-border)] bg-[var(--bc-surface)] cursor-pointer"
                                >
                                  {em} {list.length}
                                </button>
                              ))}
                              {!msg.deleted && (
                                <span className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
                                  <button type="button" onClick={() => void handleReact(msg, '👍')} className="text-xs px-1 cursor-pointer">👍</button>
                                  <button type="button" onClick={() => void handleReact(msg, '❤️')} className="text-xs px-1 cursor-pointer">❤️</button>
                                  {(isMine || isAdmin) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void updateDoc(doc(db, 'groups', activeGroup.id, 'messages', msg.id), {
                                          deleted: true,
                                          updatedAt: serverTimestamp(),
                                        });
                                        if (msg.attachment?.storageKey) {
                                          void deleteMessageAttachmentObject(msg.attachment);
                                        }
                                      }}
                                      className="p-1 text-[var(--bc-text-muted)] hover:text-rose-400 cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </span>
                              )}
                            </div>
                          </div>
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
                  canRetry={Boolean(pendingRetryFile && pendingRetryFile.groupId === activeGroup.id)}
                  onCancel={() => uploadCancelRef.current?.()}
                  onRetry={() => {
                    if (pendingRetryFile && pendingRetryFile.groupId === activeGroup.id) {
                      void handleUploadFile(pendingRetryFile.file);
                    }
                  }}
                  onDismissError={() => {
                    setError(null);
                    setPendingRetryFile(null);
                  }}
                />

                <form
                  onSubmit={handleSend}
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
                    placeholder={`Message ${activeGroup.name} (use @username to mention)…`}
                    maxLength={4000}
                    className="flex-1 px-4 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
                  />
                  <button
                    type="submit"
                    disabled={!composer.trim()}
                    className="p-2.5 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer disabled:opacity-40"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>

              {/* Member management panel */}
              {showInfo && (
                <div className="w-64 shrink-0 border-l border-[var(--bc-border)] bg-[var(--bc-surface)] p-4 overflow-y-auto space-y-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[var(--bc-text-secondary)]">Members</h3>
                    <button type="button" onClick={() => setShowInfo(false)} className="cursor-pointer">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {members.map((m) => {
                      const mp = memberProfiles[m.uid] || profilesMap[m.uid];
                      return (
                        <div key={m.uid} className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <Avatar name={mp?.fullName || 'Member'} src={mp?.avatarUrl} size="xs" />
                            <div className="min-w-0">
                              <p className="font-medium truncate">{mp?.fullName || 'Member'}</p>
                              <p className="text-[10px] text-[var(--bc-text-muted)] capitalize">{m.role}</p>
                            </div>
                          </div>
                          {isAdmin && m.role !== 'owner' && m.uid !== currentProfile.uid && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleToggleAdmin(m)}
                                title={m.role === 'admin' ? 'Remove admin' : 'Make admin'}
                                className="p-1 rounded hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                              >
                                <Shield className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRemoveMember(m.uid)}
                                title="Remove member"
                                className="p-1 rounded hover:text-rose-400 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {isAdmin && friendUids.filter((u) => !members.some((m) => m.uid === u)).length > 0 && (
                    <div className="space-y-2 pt-3 border-t border-[var(--bc-border)]">
                      <p className="text-xs font-medium text-[var(--bc-text-secondary)]">Add friends</p>
                      {friendUids
                        .filter((u) => !members.some((m) => m.uid === u))
                        .map((uid) => {
                          const fp = profilesMap[uid];
                          return (
                            <button
                              key={uid}
                              type="button"
                              onClick={() => void handleAddMember(uid)}
                              className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--bc-surface-muted)] text-xs cursor-pointer"
                            >
                              <span className="truncate">{fp?.fullName || uid.slice(0, 8)}</span>
                              <UserPlus className="w-3.5 h-3.5 shrink-0" />
                            </button>
                          );
                        })}
                    </div>
                  )}

                  <div className="pt-3 border-t border-[var(--bc-border)]">
                    <button
                      type="button"
                      onClick={() => void handleRemoveMember(currentProfile.uid)}
                      className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-xl border border-rose-500/30 text-rose-400 text-xs hover:bg-rose-500/10 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Leave group</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Create group modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#08080A]/80 backdrop-blur-sm p-4"
          onClick={() => setShowCreate(false)}
        >
          <form
            onSubmit={handleCreateGroup}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">Create Group Chat</h2>
              <button type="button" onClick={() => setShowCreate(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {error && <p className="text-xs text-rose-400">{error}</p>}
            <div className="space-y-3">
              <input
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Group name"
                maxLength={80}
                required
                className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
              />
              <textarea
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="Short description (optional)"
                maxLength={300}
                rows={2}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)] resize-none"
              />
              {friendUids.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-[var(--bc-text-secondary)]">Add friends</p>
                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {friendUids.map((uid) => {
                      const fp = profilesMap[uid];
                      const checked = selectedFriends.includes(uid);
                      return (
                        <label
                          key={uid}
                          className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[var(--bc-surface-muted)] cursor-pointer text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedFriends((prev) =>
                                checked ? prev.filter((id) => id !== uid) : [...prev, uid],
                              )
                            }
                          />
                          <span>{fp?.fullName || uid}</span>
                          <span className="font-mono text-[var(--bc-text-muted)]">@{fp?.username}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Creating…' : 'Create Group'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
