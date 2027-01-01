import { deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import { db } from '../../lib/firebase';
import { formatRelativeDate } from '../../lib/validation';
import type { AppNotification, NavSection } from '../../types';

interface NotificationsViewProps {
  notifications: AppNotification[];
  onNavigate: (section: NavSection, payload?: { conversationId?: string; groupId?: string }) => void;
}

export function NotificationsView({ notifications, onNavigate }: NotificationsViewProps) {
  const unread = notifications.filter((n) => !n.read);

  const handleMarkAllRead = async () => {
    await Promise.all(
      unread.map((n) => updateDoc(doc(db, 'notifications', n.id), { read: true }).catch(() => {})),
    );
  };

  const handleOpen = async (n: AppNotification) => {
    if (!n.read) {
      await updateDoc(doc(db, 'notifications', n.id), { read: true }).catch(() => {});
    }
    if (n.type === 'message') onNavigate('messages', { conversationId: n.targetId });
    else if (n.type === 'friend_request' || n.type === 'friend_accepted') onNavigate('friends');
    else if (n.type === 'group_invite') onNavigate('groups', { groupId: n.targetId });
    else if (n.type === 'server_invite') onNavigate('servers');
    else if (n.type === 'call_incoming' || n.type === 'call_missed') onNavigate('calls');
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Notifications</h1>
            <p className="text-sm text-[var(--bc-text-secondary)]">
              {unread.length > 0 ? `${unread.length} unread alerts` : 'You are all caught up.'}
            </p>
          </div>
          {unread.length > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer whitespace-nowrap shrink-0"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark all read</span>
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
          {notifications.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Bell className="w-6 h-6 mx-auto text-[var(--bc-text-muted)]" />
              <p className="text-sm text-[var(--bc-text-secondary)]">
                No notifications yet. New messages, friend requests, invites, and calls appear here.
              </p>
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={`p-4 flex items-center justify-between gap-4 transition-colors ${
                  !n.read ? 'bg-[var(--bc-surface-muted)]/40' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleOpen(n)}
                  className="min-w-0 flex-1 text-left space-y-0.5 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className={`text-sm ${!n.read ? 'font-semibold' : 'font-medium'} truncate`}>
                      {n.title}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--bc-text-muted)] tabular-nums shrink-0">
                      {n.createdAt ? formatRelativeDate(n.createdAt.toDate()) : ''}
                    </span>
                  </div>
                  {n.body && (
                    <p className="text-xs text-[var(--bc-text-secondary)] truncate">{n.body}</p>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void deleteDoc(doc(db, 'notifications', n.id))}
                  aria-label="Dismiss notification"
                  className="p-2 rounded-lg text-[var(--bc-text-muted)] hover:text-rose-400 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
