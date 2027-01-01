interface BetterChatLogoProps {
  size?: number;
  animated?: boolean;
  className?: string;
  variant?: 'mark' | 'tile';
}

/**
 * Original BetterChat geometric "B" brand mark — Made by Uzair.
 * Constructed from a precision chamfered spine and twin stepped chambers.
 */
export function BetterChatLogo({
  size = 36,
  animated = false,
  className = '',
  variant = 'mark',
}: BetterChatLogoProps) {
  const strokeCls = animated ? 'bc-animate-stroke' : '';

  const glyph = (
    <g>
      {/* Left architectural spine */}
      <path
        d="M26 20 H44 L38 28 H34 V72 H38 L44 80 H26 V20 Z"
        fill="currentColor"
        className={animated ? 'bc-animate-rise' : ''}
      />
      {/* Upper precision chamber */}
      <path
        d="M42 20 H61 C71.5 20 77 25.5 77 34.5 C77 41.5 73 46.5 66 48.5 L58 49.5 H42 V41 H59 C64.2 41 67.5 38.6 67.5 34.5 C67.5 30.2 64.2 28 59 28 H42 V20 Z"
        fill="currentColor"
        className={strokeCls}
      />
      {/* Lower precision chamber */}
      <path
        d="M42 50.5 H61.5 C73.5 50.5 80 56.5 80 65.5 C80 74.5 73 80 61 80 H42 V71.5 H60 C66.2 71.5 70 69.2 70 65 C70 60.8 66.2 58.5 60 58.5 H42 V50.5 Z"
        fill="currentColor"
        className={strokeCls}
        style={animated ? { animationDelay: '0.18s' } : undefined}
      />
      {/* Diagonal signal notch — unique BetterChat signature */}
      <path
        d="M47 45.5 L57 45.5 L53 54.5 L43 54.5 Z"
        fill="var(--bc-canvas)"
      />
      <path
        d="M49 47.5 L54.5 47.5 L52.5 52.5 L47 52.5 Z"
        fill="currentColor"
        fillOpacity={0.35}
      />
    </g>
  );

  if (variant === 'tile') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="BetterChat logo"
        className={`shrink-0 ${animated ? 'bc-animate-settle' : ''} ${className}`}
      >
        <rect
          x="3"
          y="3"
          width="94"
          height="94"
          rx="22"
          fill="var(--bc-canvas)"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeOpacity="0.2"
        />
        {glyph}
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="16 12 72 76"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="BetterChat logo"
      className={`shrink-0 ${animated ? 'bc-animate-settle' : ''} ${className}`}
    >
      {glyph}
    </svg>
  );
}
