import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { playStartupSound } from '../../lib/audio';
import { BETTERCHAT_BRAND } from '../../types';
import { BetterChatLogo } from '../common/BetterChatLogo';

interface StartupScreenProps {
  soundEnabled: boolean;
  animationEnabled: boolean;
  onToggleSound: () => void;
  onComplete: () => void;
}

export function StartupScreen({
  soundEnabled,
  animationEnabled,
  onToggleSound,
  onComplete,
}: StartupScreenProps) {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    if (!animationEnabled) {
      onComplete();
      return;
    }

    playStartupSound(soundEnabled);

    const exitTimer = window.setTimeout(() => {
      setExiting(true);
    }, 2150);

    const doneTimer = window.setTimeout(() => {
      onComplete();
    }, 2600);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [animationEnabled, soundEnabled, onComplete]);

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#08080A] text-[#F4F4F6] transition-opacity duration-500 ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Top right controls */}
      <div className="absolute top-6 right-6 flex items-center gap-3">
        <button
          type="button"
          onClick={onToggleSound}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white border border-zinc-800 hover:border-zinc-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          aria-label={soundEnabled ? 'Mute startup sound' : 'Enable startup sound'}
        >
          {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setExiting(true);
            window.setTimeout(onComplete, 180);
          }}
          className="px-3 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          Skip
        </button>
      </div>

      {/* Center geometric emblem + typography */}
      <div className="flex flex-col items-center text-center px-6">
        <div className="mb-8 text-white">
          <BetterChatLogo size={96} variant="tile" animated />
        </div>

        <h1
          className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-white bc-animate-rise"
          style={{ animationDelay: '0.28s' }}
        >
          {BETTERCHAT_BRAND.name}
        </h1>

        <p
          className="mt-3 text-sm tracking-wide text-zinc-400 bc-animate-rise"
          style={{ animationDelay: '0.46s' }}
        >
          {BETTERCHAT_BRAND.tagline}
        </p>

        {/* Minimal horizontal progress sweep */}
        <div className="mt-10 w-44 h-[1.5px] bg-zinc-900 overflow-hidden rounded-full">
          <div className="w-full h-full bg-white bc-animate-sweep" />
        </div>
      </div>

      {/* Quiet creator attribution */}
      <p className="absolute bottom-8 text-xs text-zinc-500 tracking-wide">
        {BETTERCHAT_BRAND.creatorCredit}
      </p>
    </div>
  );
}
