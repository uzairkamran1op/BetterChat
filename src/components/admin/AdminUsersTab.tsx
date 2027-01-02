import { useMemo, useState } from 'react';
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  LogOut,
  MessageSquareOff,
  PhoneOff,
  Search,
  Shield,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import {
  addInternalModerationNote,
  applyModerationAction,
  fetchUserModerationDetails,
  type AdminUserRow,
} from '../../lib/adminService';
import {
  isBootstrapOwnerEmail,
  isModerationBlockingAccess,
  type ModerationHistoryEntry,
  type ModerationNote,
  type ModerationReport,
} from '../../types/admin';
import type { Group } from '../../types';
import { Avatar } from '../common/Avatar';

interface AdminUsersTabProps {
  users: AdminUserRow[];
  groups: Group[];
  reports: ModerationReport[];
  currentAdminUid: string;
  onRefresh: () => Promise<void>;
}

type StatusFilter = 'all' | 'online' | 'offline' | 'banned' | 'suspended' | 'restricted';
type ModerationActionType =
  | 'suspend'
  | 'ban'
  | 'unban'
  | 'revoke_sessions'
  | 'restrict_messaging'
  | 'restore_messaging'
  | 'restrict_calls'
  | 'restore_calls';

const PAGE_SIZE = 25;

function isOnline(row: AdminUserRow): boolean {
  if (!row.presence) return false;
  if (row.presence.state === 'offline') return false;
  const lastMs = row.presence.lastHeartbeatMs || 0;
  return Date.now() - lastMs < 90_000;
}

function fmtTime(ts?: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '—';
  try {
    return ts.toDate().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

function statusLabel(row: AdminUserRow): { text: string; cls: string } {
  const mod = row.moderation;
  if (mod?.status === 'banned') {
    return { text: 'Banned', cls: 'border-rose-500/40 bg-rose-500/10 text-rose-400' };
  }
  if (mod?.status === 'suspended' && isModerationBlockingAccess(mod)) {
    return { text: 'Suspended', cls: 'border-amber-500/40 bg-amber-500/10 text-amber-400' };
  }
  if (mod?.messagingRestricted || mod?.callsRestricted) {
    return { text: 'Restricted', cls: 'border-sky-500/40 bg-sky-500/10 text-sky-400' };
  }
  return { text: 'Active', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' };
}

export function AdminUsersTab({
  users,
  groups,
  reports,
  currentAdminUid,
  onRefresh,
}: AdminUsersTabProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(0);

  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [history, setHistory] = useState<ModerationHistoryEntry[]>([]);
  const [notes, setNotes] = useState<ModerationNote[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [noteInput, setNoteInput] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);

  const [confirmAction, setConfirmAction] = useState<ModerationActionType | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [suspendUntil, setSuspendUntil] = useState(() => {
    const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 16);
  });
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((row) => {
      if (q) {
        const hay = [
          row.profile.fullName,
          row.profile.username,
          row.email,
          row.profile.uid,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === 'online') return isOnline(row);
      if (filter === 'offline') return !isOnline(row);
      if (filter === 'banned') return row.moderation?.status === 'banned';
      if (filter === 'suspended') {
        return row.moderation?.status === 'suspended' && isModerationBlockingAccess(row.moderation);
      }
      if (filter === 'restricted') {
        return Boolean(row.moderation?.messagingRestricted || row.moderation?.callsRestricted);
      }
      return true;
    });
  }, [users, search, filter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const selectedUser = selectedUid ? users.find((u) => u.profile.uid === selectedUid) || null : null;

  const openUser = async (row: AdminUserRow) => {
    setSelectedUid(row.profile.uid);
    setConfirmAction(null);
    setActionReason('');
    setFeedback(null);
    setDetailsLoading(true);
    try {
      const det = await fetchUserModerationDetails(row.profile.uid);
      setHistory(det.history);
      setNotes(det.notes);
      setGroupIds(det.groupIds);
    } catch {
      setHistory([]);
      setNotes([]);
      setGroupIds([]);
    } finally {
      setDetailsLoading(false);
    }
  };

  const runModeration = async () => {
    if (!selectedUser || !confirmAction) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      await applyModerationAction({
        target: selectedUser,
        action: confirmAction,
        reason: actionReason,
        suspensionEndsAt: confirmAction === 'suspend' ? new Date(suspendUntil) : null,
      });
      setConfirmAction(null);
      setActionReason('');
      await onRefresh();
      const det = await fetchUserModerationDetails(selectedUser.profile.uid);
      setHistory(det.history);
      setNotes(det.notes);
      setFeedback({ type: 'ok', text: `Action "${confirmAction.replace(/_/g, ' ')}" applied and audited.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Action failed.' });
    } finally {
      setActionBusy(false);
    }
  };

  const saveNote = async () => {
    if (!selectedUser || !noteInput.trim()) return;
    setNoteSaving(true);
    setFeedback(null);
    try {
      await addInternalModerationNote({ target: selectedUser, note: noteInput });
      setNoteInput('');
      const det = await fetchUserModerationDetails(selectedUser.profile.uid);
      setNotes(det.notes);
      setFeedback({ type: 'ok', text: 'Internal note saved.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not save note.' });
    } finally {
      setNoteSaving(false);
    }
  };

  const userReports = selectedUser
    ? reports.filter((r) => r.reportedUid === selectedUser.profile.uid)
    : [];

  const isProtected = (row: AdminUserRow) =>
    row.profile.uid === currentAdminUid || isBootstrapOwnerEmail(row.email);

  const FILTERS: Array<{ id: StatusFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'online', label: 'Online' },
    { id: 'offline', label: 'Offline' },
    { id: 'banned', label: 'Banned' },
    { id: 'suspended', label: 'Suspended' },
    { id: 'restricted', label: 'Restricted' },
  ];

  return (
    <div className="space-y-4">
      {/* Search + filter toolbar */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[var(--bc-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Search by name, @username, email, or UID..."
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-sm text-[var(--bc-text)] focus:outline-none focus:border-[var(--bc-accent)]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setFilter(f.id);
                setPage(0);
              }}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                filter === f.id
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] border-transparent'
                  : 'border-[var(--bc-border)] text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Users table */}
      <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--bc-border)] bg-[var(--bc-surface-muted)]/60 text-[var(--bc-text-muted)] uppercase tracking-wider text-[10px]">
              <tr>
                <th className="py-3 px-4">User</th>
                <th className="py-3 px-4">Email</th>
                <th className="py-3 px-4">UID</th>
                <th className="py-3 px-4">Presence</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Joined</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--bc-border)]">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[var(--bc-text-muted)]">
                    No users match the current search or filter.
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => {
                  const online = isOnline(row);
                  const badge = statusLabel(row);
                  return (
                    <tr
                      key={row.profile.uid}
                      className="hover:bg-[var(--bc-surface-muted)]/40 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5 min-w-[160px]">
                          <Avatar
                            name={row.profile.fullName}
                            src={row.profile.avatarUrl}
                            size="sm"
                            presence={online ? 'online' : 'offline'}
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--bc-text)] truncate flex items-center gap-1.5">
                              {row.profile.fullName}
                              {isBootstrapOwnerEmail(row.email) && (
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-[var(--bc-text-muted)] truncate">
                              @{row.profile.username}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[var(--bc-text-secondary)]">
                        {row.email || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-[var(--bc-text-muted)]">
                        {row.profile.uid.slice(0, 10)}…
                      </td>
                      <td className="py-3 px-4">
                        <span className={online ? 'text-emerald-400 font-medium' : 'text-[var(--bc-text-muted)]'}>
                          {online ? 'Online' : 'Offline'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-medium ${badge.cls}`}>
                          {badge.text}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[var(--bc-text-muted)] whitespace-nowrap">
                        {fmtTime(row.profile.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void openUser(row)}
                          className="px-3 py-1.5 rounded-lg border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-[var(--bc-border)] flex items-center justify-between text-xs text-[var(--bc-text-muted)]">
          <span>
            Showing {filtered.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–
            {Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of {filtered.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="p-1.5 rounded-lg border border-[var(--bc-border)] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono px-2">
              {safePage + 1}/{totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="p-1.5 rounded-lg border border-[var(--bc-border)] disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* User detail & moderation modal */}
      {selectedUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-[var(--bc-text)] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--bc-border)]">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  name={selectedUser.profile.fullName}
                  src={selectedUser.profile.avatarUrl}
                  size="md"
                  presence={isOnline(selectedUser) ? 'online' : 'offline'}
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate flex items-center gap-2">
                    {selectedUser.profile.fullName}
                    {isProtected(selectedUser) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-[10px]">
                        <Shield className="w-3 h-3" /> Protected
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono text-[var(--bc-text-muted)] truncate">
                    @{selectedUser.profile.username} · {selectedUser.email || 'no email on record'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUid(null)}
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[var(--bc-text-muted)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {feedback && (
                <div
                  className={`px-3.5 py-2.5 rounded-xl border text-xs ${
                    feedback.type === 'ok'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {/* Account metadata */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                  <div className="text-[10px] uppercase text-[var(--bc-text-muted)]">Status</div>
                  <div className="mt-1 font-medium">{statusLabel(selectedUser).text}</div>
                </div>
                <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                  <div className="text-[10px] uppercase text-[var(--bc-text-muted)]">Presence</div>
                  <div className="mt-1 font-medium">{isOnline(selectedUser) ? 'Online' : 'Offline'}</div>
                </div>
                <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                  <div className="text-[10px] uppercase text-[var(--bc-text-muted)]">Groups</div>
                  <div className="mt-1 font-mono">{groupIds.length}</div>
                </div>
                <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                  <div className="text-[10px] uppercase text-[var(--bc-text-muted)]">Reports</div>
                  <div className="mt-1 font-mono">{userReports.length}</div>
                </div>
              </div>

              <div className="text-xs font-mono text-[var(--bc-text-muted)] break-all">
                UID: {selectedUser.profile.uid} · Joined: {fmtTime(selectedUser.profile.createdAt)} · Last Active:{' '}
                {selectedUser.presence?.lastHeartbeatMs
                  ? new Date(selectedUser.presence.lastHeartbeatMs).toLocaleString()
                  : '—'}
              </div>

              {/* Moderation Controls */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--bc-text-muted)]">
                  Moderation Actions
                </h3>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isProtected(selectedUser)}
                    onClick={() => setConfirmAction('suspend')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-400 text-xs font-medium disabled:opacity-40 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" /> Suspend
                  </button>
                  <button
                    type="button"
                    disabled={isProtected(selectedUser)}
                    onClick={() => setConfirmAction('ban')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs font-medium disabled:opacity-40 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" /> Ban
                  </button>
                  {(selectedUser.moderation?.status === 'banned' ||
                    selectedUser.moderation?.status === 'suspended') && (
                    <button
                      type="button"
                      onClick={() => setConfirmAction('unban')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-xs font-medium cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" /> Unban / Restore
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isProtected(selectedUser)}
                    onClick={() => setConfirmAction('revoke_sessions')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] disabled:opacity-40 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" /> Revoke Sessions
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction(
                        selectedUser.moderation?.messagingRestricted
                          ? 'restore_messaging'
                          : 'restrict_messaging',
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                  >
                    <MessageSquareOff className="w-3.5 h-3.5" />
                    {selectedUser.moderation?.messagingRestricted ? 'Restore Messaging' : 'Restrict Messaging'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction(
                        selectedUser.moderation?.callsRestricted ? 'restore_calls' : 'restrict_calls',
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    {selectedUser.moderation?.callsRestricted ? 'Restore Calls' : 'Restrict Calls'}
                  </button>
                </div>

                {confirmAction && (
                  <div className="mt-3 p-4 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] space-y-3">
                    <div className="text-xs font-semibold">
                      Confirm action: <span className="uppercase">{confirmAction.replace(/_/g, ' ')}</span>
                    </div>
                    {confirmAction === 'suspend' && (
                      <div className="space-y-1">
                        <label className="text-[11px] text-[var(--bc-text-muted)]">Suspend until</label>
                        <input
                          type="datetime-local"
                          value={suspendUntil}
                          onChange={(e) => setSuspendUntil(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[var(--bc-border)] bg-[var(--bc-surface)] text-xs text-[var(--bc-text)]"
                        />
                      </div>
                    )}
                    <textarea
                      value={actionReason}
                      onChange={(e) => setActionReason(e.target.value)}
                      rows={2}
                      placeholder="Required reason (saved in moderation history & audit log)..."
                      className="w-full px-3 py-2 rounded-lg border border-[var(--bc-border)] bg-[var(--bc-surface)] text-xs text-[var(--bc-text)] resize-none"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmAction(null);
                          setActionReason('');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-[var(--bc-border)] text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy || !actionReason.trim()}
                        onClick={() => void runModeration()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium disabled:opacity-40 cursor-pointer"
                      >
                        {actionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Confirm
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Group memberships */}
              {groupIds.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--bc-text-muted)]">
                    Group Memberships
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {groupIds.map((gid) => {
                      const g = groups.find((x) => x.id === gid);
                      return (
                        <span
                          key={gid}
                          className="px-2.5 py-1 rounded-lg border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs"
                        >
                          {g?.name || gid}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Internal Notes */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--bc-text-muted)]">
                  Internal Admin Notes
                </h3>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Add internal note (not visible to user)..."
                    className="flex-1 px-3 py-2 rounded-lg border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs"
                  />
                  <button
                    type="button"
                    disabled={noteSaving || !noteInput.trim()}
                    onClick={() => void saveNote()}
                    className="px-3 py-2 rounded-lg bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium disabled:opacity-40 cursor-pointer"
                  >
                    {noteSaving ? 'Saving…' : 'Save Note'}
                  </button>
                </div>
                {detailsLoading ? (
                  <p className="text-xs text-[var(--bc-text-muted)]">Loading notes &amp; history…</p>
                ) : notes.length === 0 ? (
                  <p className="text-xs text-[var(--bc-text-muted)]">No internal notes yet.</p>
                ) : (
                  <div className="space-y-2">
                    {notes.map((n) => (
                      <div
                        key={n.id}
                        className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs space-y-1"
                      >
                        <p className="text-[var(--bc-text)]">{n.note}</p>
                        <div className="text-[11px] text-[var(--bc-text-muted)]">
                          {n.adminEmail} · {fmtTime(n.createdAt)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Moderation History */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--bc-text-muted)]">
                  Moderation History
                </h3>
                {history.length === 0 ? (
                  <p className="text-xs text-[var(--bc-text-muted)]">No moderation actions recorded.</p>
                ) : (
                  <div className="space-y-2">
                    {history.map((h) => (
                      <div
                        key={h.id}
                        className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs flex flex-col gap-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold uppercase tracking-wide text-[11px]">
                            {h.action.replace(/_/g, ' ')}
                          </span>
                          <span className="text-[11px] text-[var(--bc-text-muted)]">
                            {fmtTime(h.createdAt)}
                          </span>
                        </div>
                        <p className="text-[var(--bc-text-secondary)]">{h.reason}</p>
                        <span className="text-[11px] text-[var(--bc-text-muted)]">By {h.adminEmail}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
