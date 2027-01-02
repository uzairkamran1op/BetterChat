import { Phone, PhoneIncoming, PhoneOutgoing, Video } from 'lucide-react';
import { formatRelativeDate } from '../../lib/validation';
import { type EffectivePresenceState } from '../../lib/presenceService';
import type { CallSession, Friendship, UserProfile } from '../../types';
import { Avatar } from '../common/Avatar';

interface CallsViewProps {
  currentUid: string;
  friendships: Friendship[];
  calls: CallSession[];
  profilesMap: Record<string, UserProfile>;
  presenceMap?: Record<string, EffectivePresenceState>;
  onStartCall: (peerUid: string, mode: 'audio' | 'video') => void;
}

export function CallsView({
  currentUid,
  friendships,
  calls,
  profilesMap,
  presenceMap,
  onStartCall,
}: CallsViewProps) {
  const friendUids = friendships.map((f) => f.participants.find((id) => id !== currentUid) || '');

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-4xl mx-auto p-6 sm:p-8 space-y-8">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">Calls</h1>
          <p className="text-sm text-[var(--bc-text-secondary)]">
            Real-time peer-to-peer WebRTC voice and video calls signed via Firestore.
          </p>
        </div>

        {/* Start a call */}
        <section className="space-y-3">
          <h2 className="font-display text-sm font-semibold text-[var(--bc-text-secondary)]">
            Start a call with a friend
          </h2>
          <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
            {friendUids.length === 0 ? (
              <p className="p-8 text-center text-sm text-[var(--bc-text-secondary)]">
                Add friends to start voice or video calls.
              </p>
            ) : (
              friendUids.map((uid) => {
                const p = profilesMap[uid];
                return (
                  <div key={uid} className="p-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        name={p?.fullName || 'User'}
                        src={p?.avatarUrl}
                        size="sm"
                        presence={presenceMap?.[uid] || 'offline'}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{p?.fullName || 'BetterChat User'}</p>
                        <p className="text-xs font-mono text-[var(--bc-text-muted)] truncate">
                          @{p?.username || uid.slice(0, 8)} · {presenceMap?.[uid] || 'offline'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onStartCall(uid, 'audio')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Voice</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartCall(uid, 'video')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium hover:opacity-90 cursor-pointer"
                      >
                        <Video className="w-3.5 h-3.5" />
                        <span>Video</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Call History */}
        <section className="space-y-3">
          <h2 className="font-display text-sm font-semibold text-[var(--bc-text-secondary)]">
            Recent call log
          </h2>
          <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
            {calls.length === 0 ? (
              <p className="p-8 text-center text-sm text-[var(--bc-text-secondary)]">
                No call history recorded yet.
              </p>
            ) : (
              calls.map((c) => {
                const outgoing = c.callerId === currentUid;
                const peerUid = outgoing ? c.calleeId : c.callerId;
                const peer = profilesMap[peerUid];
                return (
                  <div key={c.id} className="p-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="p-2 rounded-lg border border-[var(--bc-border)] bg-[var(--bc-surface-muted)]">
                        {outgoing ? (
                          <PhoneOutgoing className="w-4 h-4 text-[var(--bc-text-secondary)]" />
                        ) : (
                          <PhoneIncoming className="w-4 h-4 text-[var(--bc-text-secondary)]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">
                          {peer?.fullName || 'BetterChat User'}
                        </p>
                        <p className="text-xs text-[var(--bc-text-muted)] capitalize">
                          {outgoing ? 'Outgoing' : 'Incoming'} · {c.mode} · {c.status}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-xs font-mono text-[var(--bc-text-muted)] tabular-nums">
                        {c.createdAt ? formatRelativeDate(c.createdAt.toDate()) : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => onStartCall(peerUid, c.mode)}
                        className="p-2 rounded-lg border border-[var(--bc-border)] hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                        title={`Call back (${c.mode})`}
                      >
                        {c.mode === 'video' ? <Video className="w-3.5 h-3.5" /> : <Phone className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
