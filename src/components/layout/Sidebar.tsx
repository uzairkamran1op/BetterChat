import {
  Bell,
  Compass,
  Home,
  MessageSquare,
  Phone,
  Settings,
  ShieldCheck,
  User,
  Users,
  UsersRound,
} from 'lucide-react';
import { BETTERCHAT_BRAND, type NavSection, type UserProfile } from '../../types';
import { Avatar } from '../common/Avatar';

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  profile: UserProfile;
  unreadNotifications: number;
  pendingRequests: number;
  activeCallCount: number;
  isAdmin?: boolean;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'messages', label: 'Messages', icon: MessageSquare },
  { id: 'friends', label: 'Friends', icon: Users },
  { id: 'groups', label: 'Groups', icon: UsersRound },
  { id: 'servers', label: 'Servers', icon: Compass },
  { id: 'calls', label: 'Calls', icon: Phone },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  active,
  onSelect,
  profile,
  unreadNotifications,
  pendingRequests,
  activeCallCount,
  isAdmin = false,
}: SidebarProps) {
  const items = isAdmin
    ? [...NAV_ITEMS, { id: 'admin' as NavSection, label: 'Admin Console', icon: ShieldCheck }]
    : NAV_ITEMS;

  return (
    <aside className="w-[72px] lg:w-60 shrink-0 flex flex-col justify-between border-r border-[var(--bc-border)] bg-[var(--bc-surface)]">
      <nav aria-label="Primary navigation" className="p-2.5 lg:p-3 space-y-0.5 overflow-y-auto">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          const count =
            item.id === 'notifications'
              ? unreadNotifications
              : item.id === 'friends'
                ? pendingRequests
                : item.id === 'calls'
                  ? activeCallCount
                  : 0;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              title={item.label}
              className={`w-full flex items-center justify-center lg:justify-between gap-3 px-2.5 lg:px-3 py-2.5 rounded-xl text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] font-medium'
                  : 'text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)]'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-[18px] h-[18px] shrink-0" />
                <span className="hidden lg:inline truncate">{item.label}</span>
              </span>
              {count > 0 && (
                <span
                  className={`hidden lg:inline font-mono text-[11px] tabular-nums ${
                    isActive ? 'text-[var(--bc-accent-fg)]' : 'text-[var(--bc-text)] font-semibold'
                  }`}
                >
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom identity dock */}
      <div className="p-2.5 lg:p-3 border-t border-[var(--bc-border)] space-y-2.5">
        <button
          type="button"
          onClick={() => onSelect('profile')}
          className="w-full flex items-center justify-center lg:justify-start gap-2.5 p-1.5 rounded-xl hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer"
        >
          <Avatar
            name={profile.fullName}
            src={profile.avatarUrl}
            size="sm"
            presence={profile.statusVisibility || 'online'}
          />
          <div className="hidden lg:flex flex-col items-start min-w-0">
            <span className="text-xs font-semibold text-[var(--bc-text)] truncate max-w-[140px]">
              {profile.fullName}
            </span>
            <span className="text-[11px] font-mono text-[var(--bc-text-muted)] truncate max-w-[140px]">
              @{profile.username}
            </span>
          </div>
        </button>
        <p className="hidden lg:block px-1.5 text-[11px] text-[var(--bc-text-muted)]">
          {BETTERCHAT_BRAND.tagline}
        </p>
      </div>
    </aside>
  );
}
