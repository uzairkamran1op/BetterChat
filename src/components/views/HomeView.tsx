import {
  ArrowRight,
  Compass,
  Lock,
  MessageSquare,
  ShieldCheck,
  UserPlus,
  UsersRound,
} from 'lucide-react';
import {
  BETTERCHAT_BRAND,
  DEFAULT_BANNER_IMAGE,
  type Conversation,
  type Group,
  type NavSection,
  type Server,
  type UserProfile,
} from '../../types';
import { Avatar } from '../common/Avatar';
import { BannerImage } from '../common/BannerImage';
import { BetterChatLogo } from '../common/BetterChatLogo';
import { formatRelativeDate } from '../../lib/validation';
import { type EffectivePresenceState } from '../../lib/presenceService';

interface HomeViewProps {
  profile: UserProfile;
  friendsCount: number;
  pendingRequestsCount: number;
  unreadNotificationsCount: number;
  conversations: Conversation[];
  groups: Group[];
  servers: Server[];
  profilesMap: Record<string, UserProfile>;
  presenceMap?: Record<string, EffectivePresenceState>;
  keyFingerprint?: string;
  onNavigate: (section: NavSection, payload?: { conversationId?: string; groupId?: string; serverId?: string }) => void;
}

export function HomeView({
  profile,
  friendsCount,
  pendingRequestsCount,
  unreadNotificationsCount,
  conversations,
  groups,
  servers,
  profilesMap,
  presenceMap,
  keyFingerprint,
  onNavigate,
}: HomeViewProps) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto p-6 sm:p-8 space-y-8">
        {/* Welcome banner */}
        <section className="relative rounded-2xl border border-[var(--bc-border)] overflow-hidden bg-[var(--bc-surface)]">
          <div className="w-full h-36 sm:h-44">
            <BannerImage
              src={profile.bannerUrl}
              fallbackSrc={DEFAULT_BANNER_IMAGE}
              alt="Workspace header banner"
              className="w-full h-full object-cover opacity-80"
            />
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-[var(--bc-surface)] via-[var(--bc-surface)]/55 to-transparent pointer-events-none" />
          <div className="relative -mt-12 px-6 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="flex items-end gap-4 min-w-0">
              <Avatar
                name={profile.fullName}
                src={profile.avatarUrl}
                size="xl"
                presence={presenceMap?.[profile.uid] || profile.statusVisibility || 'online'}
                className="ring-4 ring-[var(--bc-surface)] rounded-full"
              />
              <div className="min-w-0 pb-1">
                <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight truncate">
                  {profile.fullName}
                </h1>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--bc-text-secondary)]">
                  <span className="font-mono">@{profile.username}</span>
                  <span aria-hidden="true">·</span>
                  <span>{profile.customStatus || 'Ready to connect'}</span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('messages')}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              <MessageSquare className="w-4 h-4" />
              <span>Open Messages</span>
            </button>
          </div>
        </section>

        {/* Quiet 4-column summary strip */}
        <section className="grid grid-cols-2 md:grid-cols-4 border border-[var(--bc-border)] rounded-2xl bg-[var(--bc-surface)] divide-y md:divide-y-0 divide-x divide-[var(--bc-border)]">
          {[
            { label: 'Friends', value: friendsCount, sub: pendingRequestsCount > 0 ? `${pendingRequestsCount} pending` : 'All synced', target: 'friends' as NavSection },
            { label: 'Groups', value: groups.length, sub: 'Private rooms', target: 'groups' as NavSection },
            { label: 'Servers', value: servers.length, sub: 'Communities', target: 'servers' as NavSection },
            { label: 'Notifications', value: unreadNotificationsCount, sub: 'Unread alerts', target: 'notifications' as NavSection },
          ].map((stat) => (
            <button
              key={stat.label}
              type="button"
              onClick={() => onNavigate(stat.target)}
              className="p-5 text-left hover:bg-[var(--bc-surface-muted)]/60 transition-colors cursor-pointer space-y-1"
            >
              <p className="text-xs text-[var(--bc-text-muted)]">{stat.label}</p>
              <p className="font-display text-3xl font-semibold tabular-nums">{stat.value}</p>
              <p className="text-xs text-[var(--bc-text-secondary)]">{stat.sub}</p>
            </button>
          ))}
        </section>

        {/* Quick actions + Recent conversations */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">Recent Conversations</h2>
              <button
                type="button"
                onClick={() => onNavigate('messages')}
                className="text-xs text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] cursor-pointer"
              >
                View all
              </button>
            </div>
            <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
              {conversations.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <p className="text-sm text-[var(--bc-text-secondary)]">
                    No conversations yet. Find a friend by username to start an encrypted thread.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('friends')}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Find friends</span>
                  </button>
                </div>
              ) : (
                conversations.slice(0, 6).map((c) => {
                  const otherUid = c.participants.find((id) => id !== profile.uid) || '';
                  const other = profilesMap[otherUid];
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onNavigate('messages', { conversationId: c.id })}
                      className="w-full flex items-center gap-3 p-4 hover:bg-[var(--bc-surface-muted)]/60 transition-colors text-left cursor-pointer"
                    >
                      <Avatar
                        name={other?.fullName || 'User'}
                        src={other?.avatarUrl}
                        size="md"
                        presence={presenceMap?.[otherUid] || 'offline'}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium truncate">
                            {other?.fullName || 'Loading user…'}
                          </span>
                          <span className="text-[11px] font-mono text-[var(--bc-text-muted)] tabular-nums shrink-0">
                            {c.lastMessageAt ? formatRelativeDate(c.lastMessageAt.toDate()) : ''}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--bc-text-secondary)] truncate flex items-center gap-1.5 mt-0.5">
                          {c.e2eeEnabled && <Lock className="w-3 h-3 shrink-0" />}
                          <span className="truncate">
                            {c.lastMessagePreview || 'Start an encrypted conversation'}
                          </span>
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          <section className="lg:col-span-5 space-y-5">
            <div className="space-y-3">
              <h2 className="font-display text-lg font-semibold">Quick Actions</h2>
              <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] divide-y divide-[var(--bc-border)]">
                {[
                  { label: 'Add a friend by username', icon: UserPlus, target: 'friends' as NavSection },
                  { label: 'Create a group chat', icon: UsersRound, target: 'groups' as NavSection },
                  { label: 'Create or join a server', icon: Compass, target: 'servers' as NavSection },
                ].map((act) => {
                  const Icon = act.icon;
                  return (
                    <button
                      key={act.label}
                      type="button"
                      onClick={() => onNavigate(act.target)}
                      className="w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-[var(--bc-surface-muted)]/60 transition-colors cursor-pointer text-sm"
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="w-4 h-4 text-[var(--bc-text-secondary)]" />
                        <span>{act.label}</span>
                      </span>
                      <ArrowRight className="w-4 h-4 text-[var(--bc-text-muted)]" />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                <span>Device Identity Key</span>
              </div>
              <p className="font-mono text-xs text-[var(--bc-text-secondary)] break-all tracking-wider">
                {keyFingerprint || 'Generating Web Crypto P-256 identity key…'}
              </p>
              <p className="text-xs text-[var(--bc-text-muted)] leading-relaxed">
                Private keys stay exclusively on this device inside non-extractable browser storage.
              </p>
            </div>
          </section>
        </div>

        <footer className="pt-4 pb-2 flex items-center justify-between text-xs text-[var(--bc-text-muted)] border-t border-[var(--bc-border)]">
          <span className="flex items-center gap-2">
            <BetterChatLogo size={14} />
            <span>{BETTERCHAT_BRAND.name} v{BETTERCHAT_BRAND.version}</span>
          </span>
          <span>{BETTERCHAT_BRAND.tagline} · {BETTERCHAT_BRAND.creatorCredit}</span>
        </footer>
      </div>
    </div>
  );
}
