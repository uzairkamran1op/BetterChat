import { useState } from 'react';
import {
  Ban,
  Check,
  Loader2,
  MessageSquare,
  Phone,
  Search,
  UserMinus,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import {
  acceptFriendRequest,
  ensureDirectConversation,
  removeFriend,
  searchUsersByUsername,
  sendFriendRequest,
  updateFriendRequestStatus,
} from '../../lib/firestoreService';
import {
  createTestFriend,
  getTestFriendUid,
  removeTestFriend,
} from '../../lib/testFriend';
import { type EffectivePresenceState } from '../../lib/presenceService';
import type { FriendRequest, Friendship, UserProfile } from '../../types';
import { Avatar } from '../common/Avatar';

interface FriendsViewProps {
  currentProfile: UserProfile;
  friendships: Friendship[];
  incomingRequests: FriendRequest[];
  outgoingRequests: FriendRequest[];
  blockedUserIds: string[];
  profilesMap: Record<string, UserProfile>;
  presenceMap?: Record<string, EffectivePresenceState>;
  onOpenConversation: (conversationId: string) => void;
  onStartCall: (peerUid: string, mode: 'audio' | 'video') => void;
  onUpdateBlocked: (nextBlocked: string[]) => Promise<void>;
  friendsError?: string | null;
}

export function FriendsView({
  currentProfile,
  friendships,
  incomingRequests,
  outgoingRequests,
  blockedUserIds,
  profilesMap,
  presenceMap,
  onOpenConversation,
  onStartCall,
  onUpdateBlocked,
  friendsError,
}: FriendsViewProps) {
  const [tab, setTab] = useState<'all' | 'incoming' | 'outgoing' | 'add' | 'blocked'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const friendUids = friendships.map((f) => f.participants.find((u) => u !== currentProfile.uid) || '');

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (searchTerm.trim().length < 2) {
      setFeedback({ type: 'err', text: 'Enter at least 2 characters of a username.' });
      return;
    }
    setSearching(true);
    try {
      const results = await searchUsersByUsername(searchTerm, currentProfile.uid);
      setSearchResults(results);
      if (results.length === 0) {
        setFeedback({ type: 'err', text: 'No users found matching that username.' });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Search failed.' });
    } finally {
      setSearching(false);
    }
  };

  const handleSendRequest = async (toUid: string) => {
    setBusyId(toUid);
    setFeedback(null);
    try {
      await sendFriendRequest(currentProfile, toUid);
      setFeedback({ type: 'ok', text: 'Friend request sent.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not send request.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAccept = async (req: FriendRequest) => {
    setBusyId(req.id);
    setFeedback(null);
    try {
      await acceptFriendRequest(req.id, req.fromUid, currentProfile);
      setFeedback({ type: 'ok', text: 'Friend request accepted.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to accept request.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (req: FriendRequest) => {
    setBusyId(req.id);
    setFeedback(null);
    try {
      await updateFriendRequestStatus(req.id, 'declined');
      setFeedback({ type: 'ok', text: 'Friend request declined.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to decline request.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (req: FriendRequest) => {
    setBusyId(req.id);
    setFeedback(null);
    try {
      await updateFriendRequestStatus(req.id, 'cancelled');
      setFeedback({ type: 'ok', text: 'Friend request cancelled.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to cancel request.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveFriend = async (uid: string) => {
    setBusyId(uid);
    setFeedback(null);
    try {
      await removeFriend(currentProfile.uid, uid);
      setFeedback({ type: 'ok', text: 'Friend removed.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to remove friend.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleMessage = async (uid: string) => {
    setBusyId(uid);
    setFeedback(null);
    try {
      const convId = await ensureDirectConversation(currentProfile.uid, uid);
      onOpenConversation(convId);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to open conversation.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleBlock = async (uid: string) => {
    setBusyId(uid);
    setFeedback(null);
    try {
      const next = Array.from(new Set([...blockedUserIds, uid]));
      await onUpdateBlocked(next);
      await removeFriend(currentProfile.uid, uid).catch(() => {});
      const pendingIncoming = incomingRequests.find((r) => r.fromUid === uid);
      if (pendingIncoming) {
        await updateFriendRequestStatus(pendingIncoming.id, 'declined').catch(() => {});
      }
      const pendingOutgoing = outgoingRequests.find((r) => r.toUid === uid);
      if (pendingOutgoing) {
        await updateFriendRequestStatus(pendingOutgoing.id, 'cancelled').catch(() => {});
      }
      setFeedback({ type: 'ok', text: 'User blocked.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to block user.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleUnblock = async (uid: string) => {
    setBusyId(uid);
    setFeedback(null);
    try {
      await onUpdateBlocked(blockedUserIds.filter((id) => id !== uid));
      setFeedback({ type: 'ok', text: 'User unblocked.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to unblock user.' });
    } finally {
      setBusyId(null);
    }
  };

  const testFriendUid = getTestFriendUid(currentProfile.uid);
  const hasTestFriend = friendUids.includes(testFriendUid);

  const handleCreateTestFriend = async () => {
    setBusyId('test-friend');
    setFeedback(null);
    try {
      const { conversationId } = await createTestFriend(currentProfile);
      setFeedback({
        type: 'ok',
        text: 'Test friend "Alex Rivera (Test)" added with real Web Crypto E2EE keys! Opening chat…',
      });
      onOpenConversation(conversationId);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to create test friend.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveTestFriend = async () => {
    setBusyId('test-friend');
    setFeedback(null);
    try {
      await removeTestFriend(currentProfile.uid);
      setFeedback({ type: 'ok', text: 'Test friend removed.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to remove test friend.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-4xl mx-auto p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Friends</h1>
            <p className="text-sm text-[var(--bc-text-secondary)]">
              Manage your trusted contacts and friend requests.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasTestFriend ? (
              <button
                type="button"
                onClick={() => void handleRemoveTestFriend()}
                disabled={busyId === 'test-friend'}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium text-[var(--bc-text-secondary)] hover:text-rose-400 hover:border-rose-500/40 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <span>Remove Test Friend</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleCreateTestFriend()}
                disabled={busyId === 'test-friend'}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)] cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                {busyId === 'test-friend' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Create Test Friend</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('add')}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add Friend</span>
            </button>
          </div>
        </div>

        {/* Segmented filter tabs */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--bc-surface-muted)] border border-[var(--bc-border)] overflow-x-auto">
          {[
            { id: 'all', label: `All (${friendUids.length})` },
            { id: 'incoming', label: `Incoming (${incomingRequests.length})` },
            { id: 'outgoing', label: `Sent (${outgoingRequests.length})` },
            { id: 'add', label: 'Find Users' },
            { id: 'blocked', label: `Blocked (${blockedUserIds.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id as typeof tab);
                setFeedback(null);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                tab === t.id
                  ? 'bg-[var(--bc-surface)] text-[var(--bc-text)] shadow-sm'
                  : 'text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {friendsError && (
          <div className="px-4 py-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs">
            {friendsError}
          </div>
        )}

        {feedback && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs ${
              feedback.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* All Friends */}
        {tab === 'all' && (
          <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
            {friendUids.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm text-[var(--bc-text-secondary)]">
                  Your friends list is empty. Search by username or create a sandbox test friend to test messaging and E2EE.
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCreateTestFriend()}
                    disabled={busyId === 'test-friend'}
                    className="px-4 py-2 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium hover:opacity-90 cursor-pointer disabled:opacity-50"
                  >
                    {busyId === 'test-friend' ? 'Creating…' : 'Create Test Friend'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('add')}
                    className="px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                  >
                    Search usernames
                  </button>
                </div>
              </div>
            ) : (
              friendUids.map((uid) => {
                const p = profilesMap[uid];
                return (
                  <div key={uid} className="p-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        name={p?.fullName || 'User'}
                        src={p?.avatarUrl}
                        size="md"
                        presence={presenceMap?.[uid] || 'offline'}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{p?.fullName || 'BetterChat User'}</p>
                        <p className="text-xs font-mono text-[var(--bc-text-muted)] truncate">
                          @{p?.username || uid.slice(0, 8)} · {presenceMap?.[uid] || 'offline'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleMessage(uid)}
                        disabled={busyId === uid}
                        title="Message"
                        className="p-2 rounded-lg border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                      >
                        <MessageSquare className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartCall(uid, 'audio')}
                        title="Voice call"
                        className="p-2 rounded-lg border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                      >
                        <Phone className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartCall(uid, 'video')}
                        title="Video call"
                        className="p-2 rounded-lg border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                      >
                        <Video className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveFriend(uid)}
                        disabled={busyId === uid}
                        title="Remove friend"
                        className="p-2 rounded-lg border border-[var(--bc-border)] text-[var(--bc-text-muted)] hover:text-rose-400 hover:border-rose-500/40 cursor-pointer disabled:opacity-50"
                      >
                        <UserMinus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleBlock(uid)}
                        title="Block user"
                        className="p-2 rounded-lg border border-[var(--bc-border)] text-[var(--bc-text-muted)] hover:text-rose-400 hover:border-rose-500/40 cursor-pointer"
                      >
                        <Ban className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Incoming Requests */}
        {tab === 'incoming' && (
          <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
            {incomingRequests.length === 0 ? (
              <p className="p-10 text-center text-sm text-[var(--bc-text-secondary)]">
                No incoming friend requests right now.
              </p>
            ) : (
              incomingRequests.map((req) => {
                const sender = profilesMap[req.fromUid];
                return (
                  <div key={req.id} className="p-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={sender?.fullName || 'User'} src={sender?.avatarUrl} size="md" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{sender?.fullName || 'Loading…'}</p>
                        <p className="text-xs font-mono text-[var(--bc-text-muted)] truncate">
                          @{sender?.username || req.fromUid.slice(0, 8)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleAccept(req)}
                        disabled={busyId === req.id}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Accept</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDecline(req)}
                        disabled={busyId === req.id}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Decline</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Outgoing Requests */}
        {tab === 'outgoing' && (
          <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
            {outgoingRequests.length === 0 ? (
              <p className="p-10 text-center text-sm text-[var(--bc-text-secondary)]">
                No pending sent requests.
              </p>
            ) : (
              outgoingRequests.map((req) => {
                const target = profilesMap[req.toUid];
                return (
                  <div key={req.id} className="p-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={target?.fullName || 'User'} src={target?.avatarUrl} size="md" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{target?.fullName || 'Loading…'}</p>
                        <p className="text-xs font-mono text-[var(--bc-text-muted)] truncate">
                          @{target?.username || req.toUid.slice(0, 8)} · Pending
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCancel(req)}
                      disabled={busyId === req.id}
                      className="px-3.5 py-2 rounded-xl text-xs border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Search Users */}
        {tab === 'add' && (
          <div className="space-y-4">
            <form onSubmit={handleSearch} className="flex gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--bc-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search exact or prefix username (e.g. uzair)…"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="px-5 py-2.5 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Search'}
              </button>
            </form>

            {searchResults.length > 0 && (
              <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
                {searchResults.map((u) => {
                  const isFriend = friendUids.includes(u.uid);
                  const isSent = outgoingRequests.some((r) => r.toUid === u.uid);
                  const incomingReq = incomingRequests.find((r) => r.fromUid === u.uid);
                  const isBlocked = blockedUserIds.includes(u.uid);
                  return (
                    <div key={u.uid} className="p-4 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar name={u.fullName} src={u.avatarUrl} size="md" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{u.fullName}</p>
                          <p className="text-xs font-mono text-[var(--bc-text-muted)] truncate">
                            @{u.username}
                          </p>
                        </div>
                      </div>
                      {isFriend ? (
                        <button
                          type="button"
                          onClick={() => void handleMessage(u.uid)}
                          className="px-3.5 py-2 rounded-xl text-xs border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                        >
                          Message
                        </button>
                      ) : isBlocked ? (
                        <span className="text-xs text-[var(--bc-text-muted)]">Blocked</span>
                      ) : incomingReq ? (
                        <button
                          type="button"
                          onClick={() => void handleAccept(incomingReq)}
                          disabled={busyId === incomingReq.id}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                      ) : isSent ? (
                        <span className="text-xs text-[var(--bc-text-muted)]">Request sent</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSendRequest(u.uid)}
                          disabled={busyId === u.uid}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 cursor-pointer disabled:opacity-50"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Send Request</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Blocked Users */}
        {tab === 'blocked' && (
          <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
            {blockedUserIds.length === 0 ? (
              <p className="p-10 text-center text-sm text-[var(--bc-text-secondary)]">
                No blocked users.
              </p>
            ) : (
              blockedUserIds.map((uid) => {
                const p = profilesMap[uid];
                return (
                  <div key={uid} className="p-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={p?.fullName || 'Blocked User'} src={p?.avatarUrl} size="sm" />
                      <div>
                        <p className="text-sm font-medium">{p?.fullName || 'BetterChat User'}</p>
                        <p className="text-xs font-mono text-[var(--bc-text-muted)]">@{p?.username || uid.slice(0, 8)}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleUnblock(uid)}
                      className="px-3.5 py-1.5 rounded-xl text-xs border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                    >
                      Unblock
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
