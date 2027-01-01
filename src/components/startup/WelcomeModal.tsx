import { useEffect } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { playWelcomeChime } from '../../lib/audio';
import { BETTERCHAT_BRAND, type UserProfile } from '../../types';
import { Avatar } from '../common/Avatar';
import { BetterChatLogo } from '../common/BetterChatLogo';

interface WelcomeModalProps {
  profile: UserProfile;
  soundEnabled: boolean;
  onContinue: () => void;
}

export function WelcomeModal({ profile, soundEnabled, onContinue }: WelcomeModalProps) {
  useEffect(() => {
    playWelcomeChime(soundEnabled);
  }, [soundEnabled]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#08080A]/90 backdrop-blur-md p-6">
      <div className="max-w-lg w-full rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-8 sm:p-10 text-center space-y-7 bc-animate-rise">
        <div className="flex justify-center">
          <div className="relative">
            <Avatar name={profile.fullName} src={profile.avatarUrl} size="xl" />
            <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] flex items-center justify-center ring-4 ring-[var(--bc-surface)]">
              <Check className="w-4 h-4 stroke-[2.5]" />
            </span>
          </div>
        </div>

        <div className="space-y-2.5">
          <p className="text-xs text-[var(--bc-text-muted)] tracking-wide">
            {BETTERCHAT_BRAND.name} · {BETTERCHAT_BRAND.tagline}
          </p>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[var(--bc-text)]">
            Welcome to BetterChat!
          </h1>
          <p className="text-sm text-[var(--bc-text-secondary)] leading-relaxed">
            Congratulations! Your account has been created successfully.
          </p>
          <p className="text-sm text-[var(--bc-text-muted)]">
            Your communication journey starts here.
          </p>
        </div>

        <div className="py-4 border-y border-[var(--bc-border)] flex flex-col items-center gap-1">
          <span className="font-display font-semibold text-base text-[var(--bc-text)]">
            {profile.fullName}
          </span>
          <span className="font-mono text-xs text-[var(--bc-text-secondary)]">
            @{profile.username}
          </span>
        </div>

        <button
          type="button"
          onClick={onContinue}
          className="w-full inline-flex items-center justify-center gap-2 py-3 px-6 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 transition-opacity cursor-pointer"
        >
          <span>Open BetterChat</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        <div className="flex items-center justify-center gap-2 text-xs text-[var(--bc-text-muted)]">
          <BetterChatLogo size={14} />
          <span>{BETTERCHAT_BRAND.creatorCredit}</span>
        </div>
      </div>
    </div>
  );
}
