import { useEffect, useState } from 'react';
import { Compass, Loader2, Lock, Search, User, UsersRound, X } from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { searchUsersByUsername } from '../../lib/firestoreService';
import type { Group, NavSection, Server, UserProfile } from '../../types';
import { Avatar } from '../common/Avatar';

interface GlobalSearchModalProps {
  open: boolean;
  currentUid: string;
  groups: Group[];
  servers: Server[];
  onClose: () => void;
  onNavigate: (section: NavSection, payload?: { userId?: string; groupId?: string; serverId?: string }) => void;
}

export function GlobalSearchModal({
  open,
  currentUid,
  groups,
  servers,
  onClose,
  onNavigate,
}: GlobalSearchModalProps) {
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState<'all' | 'users' | 'groups' | 'servers'>('all');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [publicServers, setPublicServers] = useState<Server[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const clean = term.trim().toLowerCase();
    if (clean.length < 2) {
      setUsers([]);
      setPublicServers([]);
      return;
    }

    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const [foundUsers, pubSnap] = await Promise.all([
          searchUsersByUsername(clean, currentUid),
          getDocs(query(collection(db, 'servers'), where('isPublic', '==', true), limit(20))),
        ]);
        setUsers(foundUsers);
        setPublicServers(
          pubSnap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Server, 'id'>) }))
            .filter((s) => s.name.toLowerCase().includes(clean)),
        );
      } catch {
        setUsers([]);
      } finally {
        setLoading(false);
      }
    }, 280);

    return () => window.clearTimeout(timer);
  }, [term, open, currentUid]);

  if (!open) return null;

  const clean = term.trim().toLowerCase();
  const matchedGroups = clean
    ? groups.filter((g) => g.name.toLowerCase().includes(clean))
    : groups.slice(0, 4);
  const mergedServers = Array.from(
    new Map(
      [...servers.filter((s) => !clean || s.name.toLowerCase().includes(clean)), ...publicServers].map(
        (s) => [s.id, s],
      ),
    ).values(),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4 bg-[#08080A]/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--bc-border)]">
          <Search className="w-4 h-4 text-[var(--bc-text-muted)] shrink-0" />
          <input
            type="text"
            autoFocus
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Search @usernames, groups, or servers…"
            className="flex-1 bg-transparent text-sm text-[var(--bc-text)] placeholder:text-[var(--bc-text-muted)] focus:outline-none"
          />
          {loading && <Loader2 className="w-4 h-4 animate-spin text-[var(--bc-text-muted)]" />}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="p-1 rounded-lg text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 px-3 py-2 border-b border-[var(--bc-border)] bg-[var(--bc-canvas)]">
          {(['all', 'users', 'groups', 'servers'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1 rounded-lg text-xs capitalize transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                filter === tab
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] font-medium'
                  : 'text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)]'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-3 space-y-4">
          {(filter === 'all' || filter === 'users') && (
            <div className="space-y-1">
              <p className="px-2 text-xs text-[var(--bc-text-muted)] flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                <span>Users</span>
              </p>
              {users.length === 0 ? (
                <p className="px-2 py-2 text-xs text-[var(--bc-text-muted)]">
                  {clean.length < 2
                    ? 'Type at least 2 characters to search users by username.'
                    : 'No matching users found.'}
                </p>
              ) : (
                users.map((u) => (
                  <button
                    key={u.uid}
                    type="button"
                    onClick={() => {
                      onNavigate('friends', { userId: u.uid });
                      onClose();
                    }}
                    className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer text-left"
                  >
                    <Avatar name={u.fullName} src={u.avatarUrl} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{u.fullName}</p>
                      <p className="text-xs font-mono text-[var(--bc-text-muted)] truncate">
                        @{u.username}
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}

          {(filter === 'all' || filter === 'groups') && matchedGroups.length > 0 && (
            <div className="space-y-1">
              <p className="px-2 text-xs text-[var(--bc-text-muted)] flex items-center gap-1.5">
                <UsersRound className="w-3.5 h-3.5" />
                <span>Groups</span>
              </p>
              {matchedGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    onNavigate('groups', { groupId: g.id });
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer text-left"
                >
                  <span className="text-sm font-medium truncate">{g.name}</span>
                  <span className="text-xs text-[var(--bc-text-muted)] tabular-nums shrink-0">
                    {g.memberCount || 1} members
                  </span>
                </button>
              ))}
            </div>
          )}

          {(filter === 'all' || filter === 'servers') && mergedServers.length > 0 && (
            <div className="space-y-1">
              <p className="px-2 text-xs text-[var(--bc-text-muted)] flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5" />
                <span>Servers</span>
              </p>
              {mergedServers.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    onNavigate('servers', { serverId: s.id });
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer text-left"
                >
                  <span className="text-sm font-medium truncate">{s.name}</span>
                  <span className="text-xs font-mono text-[var(--bc-text-muted)] shrink-0">
                    {s.isPublic ? 'Public' : 'Private'}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-[var(--bc-border)] flex items-center gap-2 px-2 text-[11px] text-[var(--bc-text-muted)]">
            <Lock className="w-3 h-3 shrink-0" />
            <span>
              End-to-end encrypted direct messages are searched locally inside each open thread only.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
