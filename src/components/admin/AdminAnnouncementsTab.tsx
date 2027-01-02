import { useMemo, useState } from 'react';
import { Archive, Loader2, Megaphone, Search, Send } from 'lucide-react';
import {
  saveAnnouncement,
  updateAnnouncementStatus,
  type AdminUserRow,
} from '../../lib/adminService';
import { computeAnnouncementDeliveryStats } from '../../lib/announcementDelivery';
import type {
  AdminAnnouncement,
  AnnouncementAudience,
  AnnouncementReceipt,
  AnnouncementStatus,
  AnnouncementType,
} from '../../types/admin';
import type { Group } from '../../types';
import { Avatar } from '../common/Avatar';

interface AdminAnnouncementsTabProps {
  users: AdminUserRow[];
  groups: Group[];
  announcements: AdminAnnouncement[];
  receipts: AnnouncementReceipt[];
  onRefresh: () => Promise<void>;
}

function fmtTime(ts?: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '—';
  try {
    return ts.toDate().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

export function AdminAnnouncementsTab({
  users,
  groups,
  announcements,
  receipts,
  onRefresh,
}: AdminAnnouncementsTabProps) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [type, setType] = useState<AnnouncementType>('info');
  const [playSound, setPlaySound] = useState(true);
  const [audience, setAudience] = useState<AnnouncementAudience>('everyone');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [scheduledFor, setScheduledFor] = useState('');
  const [userPickerQuery, setUserPickerQuery] = useState('');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const filteredPickerUsers = useMemo(() => {
    const q = userPickerQuery.trim().toLowerCase();
    if (!q) return users.slice(0, 40);
    return users
      .filter((u) =>
        [u.profile.fullName, u.profile.username, u.email].join(' ').toLowerCase().includes(q),
      )
      .slice(0, 40);
  }, [users, userPickerQuery]);

  const toggleUid = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const toggleGroup = (gid: string) => {
    setSelectedGroupIds((prev) =>
      prev.includes(gid) ? prev.filter((id) => id !== gid) : [...prev, gid],
    );
  };

  const handleCreate = async (targetStatus: AnnouncementStatus) => {
    setSaving(true);
    setFeedback(null);
    try {
      await saveAnnouncement({
        title,
        body,
        bannerUrl: bannerUrl.trim() || undefined,
        type,
        playSound,
        audience,
        targetUids: selectedUids,
        targetGroupIds: selectedGroupIds,
        status: targetStatus,
        scheduledFor:
          targetStatus === 'scheduled' && scheduledFor ? new Date(scheduledFor) : null,
        totalUsersCount: users.length,
      });
      setTitle('');
      setBody('');
      setBannerUrl('');
      setSelectedUids([]);
      setSelectedGroupIds([]);
      setScheduledFor('');
      await onRefresh();
      setFeedback({
        type: 'ok',
        text:
          targetStatus === 'sent'
            ? 'Announcement sent! Recipients will see it once and closing X marks it seen across all devices.'
            : `Announcement saved as ${targetStatus}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save announcement.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (ann: AdminAnnouncement, status: AnnouncementStatus) => {
    setFeedback(null);
    try {
      await updateAnnouncementStatus(ann, status);
      await onRefresh();
      setFeedback({ type: 'ok', text: `Announcement marked ${status}.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Update failed.' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Composer */}
      <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-5">
        <div className="flex items-center gap-2">
          <Megaphone className="w-4 h-4 text-[var(--bc-text-muted)]" />
          <h2 className="text-sm font-semibold">Compose One-Time Announcement</h2>
        </div>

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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--bc-text-secondary)]">Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              placeholder="e.g. BetterChat 2.0 is live"
              className="w-full px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--bc-text-secondary)]">Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as AnnouncementType)}
              className="w-full px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm"
            >
              <option value="info">Info</option>
              <option value="important">Important</option>
              <option value="maintenance">Maintenance</option>
              <option value="update">Update</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-[var(--bc-text-secondary)]">Message</label>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={4}
            maxLength={2000}
            placeholder="Write the message users will see in the modal..."
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm resize-none"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
              Banner image URL (optional, https://)
            </label>
            <input
              type="url"
              value={bannerUrl}
              onChange={(e) => setBannerUrl(e.target.value)}
              placeholder="https://..."
              className="w-full px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
              Schedule time (optional)
            </label>
            <input
              type="datetime-local"
              value={scheduledFor}
              onChange={(e) => setScheduledFor(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'everyone', label: 'Everyone' },
                { id: 'selected_users', label: `Selected Members (${selectedUids.length})` },
                { id: 'selected_groups', label: `Specific Groups (${selectedGroupIds.length})` },
              ] as Array<{ id: AnnouncementAudience; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setAudience(opt.id)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                  audience === opt.id
                    ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] border-transparent'
                    : 'border-[var(--bc-border)] text-[var(--bc-text-secondary)] hover:bg-[var(--bc-surface-muted)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[var(--bc-text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={playSound}
              onChange={(e) => setPlaySound(e.target.checked)}
              className="rounded border-[var(--bc-border)]"
            />
            Play announcement sound (respects user preferences)
          </label>
        </div>

        {/* Selected Members picker */}
        {audience === 'selected_users' && (
          <div className="rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] p-3 space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--bc-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userPickerQuery}
                onChange={(e) => setUserPickerQuery(e.target.value)}
                placeholder="Search members by name, @username, or email..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-[var(--bc-border)] bg-[var(--bc-surface)] text-xs"
              />
            </div>
            <div className="max-h-48 overflow-y-auto divide-y divide-[var(--bc-border)]">
              {filteredPickerUsers.map((u) => {
                const checked = selectedUids.includes(u.profile.uid);
                return (
                  <label
                    key={u.profile.uid}
                    className="flex items-center gap-2.5 py-2 px-1 cursor-pointer hover:bg-[var(--bc-surface-muted)]/40 rounded"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleUid(u.profile.uid)}
                    />
                    <Avatar name={u.profile.fullName} src={u.profile.avatarUrl} size="sm" />
                    <div className="min-w-0 text-xs">
                      <div className="font-medium truncate">{u.profile.fullName}</div>
                      <div className="font-mono text-[11px] text-[var(--bc-text-muted)] truncate">
                        @{u.profile.username}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Selected Groups picker */}
        {audience === 'selected_groups' && (
          <div className="rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] p-3 max-h-44 overflow-y-auto space-y-1.5">
            {groups.length === 0 ? (
              <p className="text-xs text-[var(--bc-text-muted)]">No groups exist yet.</p>
            ) : (
              groups.map((g) => (
                <label
                  key={g.id}
                  className="flex items-center justify-between gap-2 px-2 py-1.5 rounded hover:bg-[var(--bc-surface-muted)]/40 cursor-pointer text-xs"
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedGroupIds.includes(g.id)}
                      onChange={() => toggleGroup(g.id)}
                    />
                    <span className="font-medium">{g.name}</span>
                  </span>
                  <span className="text-[11px] font-mono text-[var(--bc-text-muted)]">
                    {g.id.slice(0, 8)}
                  </span>
                </label>
              ))
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--bc-border)]">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleCreate('draft')}
            className="px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] disabled:opacity-40 cursor-pointer"
          >
            Save Draft
          </button>
          <button
            type="button"
            disabled={saving || !scheduledFor}
            onClick={() => void handleCreate('scheduled')}
            className="px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] disabled:opacity-40 cursor-pointer"
          >
            Schedule
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleCreate('sent')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium hover:opacity-90 disabled:opacity-40 cursor-pointer"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Send Now
          </button>
        </div>
      </div>

      {/* History + delivery stats */}
      <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] overflow-hidden">
        <div className="px-6 py-4 border-b border-[var(--bc-border)]">
          <h3 className="text-sm font-semibold">Announcement History &amp; Delivery Stats</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--bc-border)] bg-[var(--bc-surface-muted)]/60 text-[var(--bc-text-muted)] uppercase tracking-wider text-[10px]">
              <tr>
                <th className="py-3 px-4">Title</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Audience</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Delivered / Seen / Pending</th>
                <th className="py-3 px-4">Created</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--bc-border)]">
              {announcements.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[var(--bc-text-muted)]">
                    No announcements created yet.
                  </td>
                </tr>
              ) : (
                announcements.map((ann) => {
                  const stats = computeAnnouncementDeliveryStats({
                    announcement: ann,
                    receipts,
                    totalEligibleUsers: users.length,
                  });
                  return (
                    <tr key={ann.id} className="hover:bg-[var(--bc-surface-muted)]/40">
                      <td className="py-3 px-4 font-medium max-w-[220px] truncate">{ann.title}</td>
                      <td className="py-3 px-4 uppercase text-[11px] text-[var(--bc-text-secondary)]">
                        {ann.type}
                      </td>
                      <td className="py-3 px-4 text-[var(--bc-text-secondary)]">
                        {ann.audience.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-4 uppercase text-[11px] font-medium">{ann.status}</td>
                      <td className="py-3 px-4 font-mono tabular-nums">
                        {ann.status === 'sent'
                          ? `${stats.delivered} / ${stats.seen} / ${stats.pending}`
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-[var(--bc-text-muted)] whitespace-nowrap">
                        {fmtTime(ann.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                        {(ann.status === 'draft' || ann.status === 'scheduled') && (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(ann, 'sent')}
                            className="px-2.5 py-1 rounded border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                          >
                            Send
                          </button>
                        )}
                        {ann.status !== 'archived' && (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(ann, 'archived')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                          >
                            <Archive className="w-3 h-3" /> Archive
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
