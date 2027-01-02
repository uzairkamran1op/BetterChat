import crypto from 'node:crypto';

export type TurnAuthMode = 'hmac' | 'static' | 'none';

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceConfigPayload {
  iceServers: IceServerEntry[];
  turnConfigured: boolean;
  authMode: TurnAuthMode;
  stunFallbackActive: boolean;
  ttlSeconds: number;
  warning?: string;
}

export interface PublicCallIceHealth {
  turnConfigured: boolean;
  authMode: TurnAuthMode;
  stunFallbackActive: boolean;
  stunServerCount: number;
  warning?: string;
}

export const PUBLIC_STUN_SERVERS: IceServerEntry[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

export const TURN_MISSING_WARNING =
  'TURN relay is not configured. Voice and video calls fall back to public STUN servers for direct peer-to-peer connectivity, which may fail across strict NATs or corporate firewalls.';

const HMAC_TTL_SECONDS = 3600;

export function parseTurnUrls(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith('turn:') || entry.startsWith('turns:'));
}

export function resolveTurnAuthMode(env: NodeJS.ProcessEnv = process.env): {
  mode: TurnAuthMode;
  urls: string[];
  partialWarning?: string;
} {
  const urls = parseTurnUrls(env.TURN_URLS);
  const secret = (env.TURN_SECRET || '').trim();
  const username = (env.TURN_USERNAME || '').trim();
  const password = (env.TURN_PASSWORD || '').trim();

  if (urls.length > 0 && secret) {
    return { mode: 'hmac', urls };
  }
  if (urls.length > 0 && username && password) {
    return { mode: 'static', urls };
  }

  let partialWarning: string | undefined;
  if (urls.length > 0 && !secret && (!username || !password)) {
    partialWarning =
      'TURN_URLS is set without complete credentials (provide TURN_SECRET, or both TURN_USERNAME and TURN_PASSWORD). Falling back to public STUN servers.';
  } else if (urls.length === 0 && (secret || username || password)) {
    partialWarning =
      'TURN credentials are set without valid TURN_URLS (must start with turn: or turns:). Falling back to public STUN servers.';
  }

  return { mode: 'none', urls: [], partialWarning };
}

/**
 * Generates WebRTC ICE servers for an authenticated user.
 * Always includes public STUN servers. Adds TURN only when completely configured.
 * Supports:
 *   1) TURN_URLS + TURN_SECRET (coturn time-limited HMAC-SHA1 REST credentials)
 *   2) TURN_URLS + TURN_USERNAME + TURN_PASSWORD (static credentials)
 */
export function buildIceServerResponse(
  uid: string,
  env: NodeJS.ProcessEnv = process.env,
  nowUnixSec: number = Math.floor(Date.now() / 1000),
): IceConfigPayload {
  const iceServers: IceServerEntry[] = PUBLIC_STUN_SERVERS.map((s) => ({ ...s }));
  const resolved = resolveTurnAuthMode(env);

  if (resolved.mode === 'hmac') {
    const secret = (env.TURN_SECRET || '').trim();
    const expiryUnix = nowUnixSec + HMAC_TTL_SECONDS;
    const username = `${expiryUnix}:${uid}`;
    const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
    iceServers.push({ urls: resolved.urls, username, credential });
    return {
      iceServers,
      turnConfigured: true,
      authMode: 'hmac',
      stunFallbackActive: false,
      ttlSeconds: HMAC_TTL_SECONDS,
    };
  }

  if (resolved.mode === 'static') {
    const username = (env.TURN_USERNAME || '').trim();
    const password = (env.TURN_PASSWORD || '').trim();
    iceServers.push({ urls: resolved.urls, username, credential: password });
    return {
      iceServers,
      turnConfigured: true,
      authMode: 'static',
      stunFallbackActive: false,
      ttlSeconds: 0,
    };
  }

  return {
    iceServers,
    turnConfigured: false,
    authMode: 'none',
    stunFallbackActive: true,
    ttlSeconds: 0,
    warning: resolved.partialWarning || TURN_MISSING_WARNING,
  };
}

/**
 * Returns non-secret TURN/STUN readiness metadata for UI display in Settings -> Voice & Calls.
 * Never exposes server URLs, usernames, passwords, or secrets.
 */
export function getPublicCallIceHealth(
  env: NodeJS.ProcessEnv = process.env,
): PublicCallIceHealth {
  const resolved = resolveTurnAuthMode(env);
  const turnConfigured = resolved.mode !== 'none';
  return {
    turnConfigured,
    authMode: resolved.mode,
    stunFallbackActive: !turnConfigured,
    stunServerCount: PUBLIC_STUN_SERVERS.length,
    ...(turnConfigured ? {} : { warning: resolved.partialWarning || TURN_MISSING_WARNING }),
  };
}
