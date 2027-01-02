import { auth } from './firebase';
import { resolveApiUrl } from './platform';

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

export type TurnAuthMode = 'hmac' | 'static' | 'none';

export interface IceConfigResult {
  configuration: RTCConfiguration;
  turnConfigured: boolean;
  authMode: TurnAuthMode;
  stunFallbackActive: boolean;
  warning?: string;
}

export interface CallIceHealth {
  turnConfigured: boolean;
  authMode: TurnAuthMode;
  stunFallbackActive: boolean;
  stunServerCount: number;
  warning?: string;
}

const DEFAULT_TURN_WARNING =
  'TURN relay is not configured. Calls fall back to public STUN servers for direct peer-to-peer connectivity, which may fail across strict NATs or corporate firewalls.';

/**
 * Queries non-secret server-side TURN/STUN readiness for Settings -> Voice & Calls.
 * Always falls back cleanly to STUN-only status when offline or in standalone desktop mode.
 */
export async function fetchCallIceHealth(): Promise<CallIceHealth> {
  const fallback: CallIceHealth = {
    turnConfigured: false,
    authMode: 'none',
    stunFallbackActive: true,
    stunServerCount: DEFAULT_ICE_SERVERS.length,
    warning: DEFAULT_TURN_WARNING,
  };

  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return fallback;
  }

  try {
    const res = await fetch(resolveApiUrl('/api/calls/health'), {
      method: 'GET',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as Partial<CallIceHealth>;
    const turnConfigured = Boolean(data.turnConfigured);
    const authMode: TurnAuthMode =
      data.authMode === 'hmac' || data.authMode === 'static' ? data.authMode : 'none';
    return {
      turnConfigured,
      authMode,
      stunFallbackActive: Boolean(data.stunFallbackActive ?? !turnConfigured),
      stunServerCount:
        typeof data.stunServerCount === 'number' && data.stunServerCount > 0
          ? data.stunServerCount
          : DEFAULT_ICE_SERVERS.length,
      ...(typeof data.warning === 'string' && data.warning
        ? { warning: data.warning }
        : turnConfigured
          ? {}
          : { warning: DEFAULT_TURN_WARNING }),
    };
  } catch {
    return fallback;
  }
}

/**
 * Fetches server-provided ICE servers (STUN + optional TURN credentials).
 * Falls back cleanly to public STUN servers when TURN is omitted or no backend
 * server is reachable (for example in the standalone packaged Electron app).
 */
export async function fetchIceConfiguration(): Promise<IceConfigResult> {
  const fallback: IceConfigResult = {
    configuration: {
      iceServers: DEFAULT_ICE_SERVERS,
      iceCandidatePoolSize: 4,
    },
    turnConfigured: false,
    authMode: 'none',
    stunFallbackActive: true,
    warning: DEFAULT_TURN_WARNING,
  };

  // Standalone file:// Electron builds have no same-origin Express backend
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return fallback;
  }

  const user = auth.currentUser;
  if (!user) return fallback;

  try {
    const token = await user.getIdToken();
    const res = await fetch(resolveApiUrl('/api/calls/ice-servers'), {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      iceServers?: RTCIceServer[];
      turnConfigured?: boolean;
      authMode?: TurnAuthMode;
      stunFallbackActive?: boolean;
      warning?: string;
    };
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      const turnConfigured = Boolean(data.turnConfigured);
      const authMode: TurnAuthMode =
        data.authMode === 'hmac' || data.authMode === 'static' ? data.authMode : 'none';
      return {
        configuration: {
          iceServers: data.iceServers,
          iceCandidatePoolSize: 4,
        },
        turnConfigured,
        authMode,
        stunFallbackActive: Boolean(data.stunFallbackActive ?? !turnConfigured),
        ...(typeof data.warning === 'string' && data.warning
          ? { warning: data.warning }
          : turnConfigured
            ? {}
            : { warning: DEFAULT_TURN_WARNING }),
      };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Deduplicating queue that buffers remote ICE candidates arriving before
 * RTCPeerConnection creation or before setRemoteDescription() completes,
 * preventing the classic WebRTC race condition where early candidates are dropped.
 */
export class IceCandidateQueue {
  private seenIds = new Set<string>();
  private pending: Array<{ id: string; candidate: RTCIceCandidateInit }> = [];

  public enqueue(id: string, candidate: RTCIceCandidateInit): boolean {
    if (!id || this.seenIds.has(id)) return false;
    this.seenIds.add(id);
    this.pending.push({ id, candidate });
    return true;
  }

  public hasSeen(id: string): boolean {
    return this.seenIds.has(id);
  }

  public pendingCount(): number {
    return this.pending.length;
  }

  public async flushInto(
    addFn: (candidate: RTCIceCandidateInit) => Promise<void>,
  ): Promise<{ added: number; failed: number }> {
    const batch = this.pending.splice(0, this.pending.length);
    let added = 0;
    let failed = 0;
    for (const item of batch) {
      try {
        await addFn(item.candidate);
        added += 1;
      } catch {
        failed += 1;
      }
    }
    return { added, failed };
  }

  public clear(): void {
    this.pending = [];
    this.seenIds.clear();
  }
}

export type CallConnectionPhase =
  | 'calling'
  | 'incoming'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed'
  | 'ended'
  | 'declined'
  | 'missed';

export function deriveCallPhaseLabel(phase: CallConnectionPhase): string {
  switch (phase) {
    case 'calling':
      return 'Calling…';
    case 'incoming':
      return 'Incoming call';
    case 'connecting':
      return 'Connecting…';
    case 'connected':
      return 'Connected';
    case 'reconnecting':
      return 'Reconnecting…';
    case 'failed':
      return 'Connection failed';
    case 'declined':
      return 'Call declined';
    case 'missed':
      return 'Missed call';
    case 'ended':
    default:
      return 'Call ended';
  }
}

export function formatCallError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return 'Microphone permission denied. Allow microphone access in your browser/Windows settings to speak.';
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return 'No microphone device found. Connect a microphone and try again.';
    }
    if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      return 'Your microphone is busy or being used by another application.';
    }
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Could not access microphone or camera.';
}
