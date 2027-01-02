import {
  deleteField,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from './firebase';
import type { PresenceRecord } from '../types';

export type EffectivePresenceState = 'online' | 'idle' | 'dnd' | 'offline';

export const PRESENCE_HEARTBEAT_MS = 25_000;
export const PRESENCE_OFFLINE_THRESHOLD_MS = 65_000;

const SESSION_STATE_PRIORITY: Record<'online' | 'idle' | 'dnd', number> = {
  online: 3,
  dnd: 2,
  idle: 1,
};

export interface PresenceSessionEntry {
  state: 'online' | 'idle' | 'dnd';
  lastHeartbeatMs: number;
  platform?: string;
}

/**
 * Pure, testable derivation of a user's effective presence from their PresenceRecord.
 * Handles multi-device/multi-session presence AND automatically flips crashed,
 * disconnected, or sleeping users to 'offline' after PRESENCE_OFFLINE_THRESHOLD_MS.
 */
export function deriveEffectivePresence(
  record: Partial<PresenceRecord> | null | undefined,
  nowMs: number = Date.now(),
  thresholdMs: number = PRESENCE_OFFLINE_THRESHOLD_MS,
): EffectivePresenceState {
  if (!record) return 'offline';
  if (record.state === 'offline') {
    // Still check if another active session exists with a fresh heartbeat
    const sessions = record.sessions;
    if (!sessions || typeof sessions !== 'object') return 'offline';
  }

  // 1. Multi-session evaluation (preferred)
  if (record.sessions && typeof record.sessions === 'object') {
    let bestState: 'online' | 'idle' | 'dnd' | null = null;
    for (const entry of Object.values(record.sessions)) {
      if (!entry || typeof entry.lastHeartbeatMs !== 'number') continue;
      if (nowMs - entry.lastHeartbeatMs > thresholdMs) continue;
      const st = entry.state;
      if (st !== 'online' && st !== 'idle' && st !== 'dnd') continue;
      if (!bestState || SESSION_STATE_PRIORITY[st] > SESSION_STATE_PRIORITY[bestState]) {
        bestState = st;
      }
    }
    return bestState || 'offline';
  }

  // 2. Fallback for single-document / legacy presence records
  if (record.state === 'offline') return 'offline';

  const lastMs =
    typeof record.lastHeartbeatMs === 'number'
      ? record.lastHeartbeatMs
      : record.updatedAt && typeof (record.updatedAt as { toMillis?: () => number }).toMillis === 'function'
        ? (record.updatedAt as { toMillis: () => number }).toMillis()
        : 0;

  if (!lastMs || nowMs - lastMs > thresholdMs) {
    return 'offline';
  }

  if (record.state === 'online' || record.state === 'idle' || record.state === 'dnd') {
    return record.state;
  }
  return 'offline';
}

export function createSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `s_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    }
  } catch {
    // fallback below
  }
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Checks if Firebase Realtime Database is configured in client env/config.
 * If enabled in the future, RTDB `onDisconnect()` activates automatically.
 */
export function getConfiguredRtdbUrl(): string | null {
  try {
    const envUrl = (import.meta as unknown as { env?: Record<string, string> })?.env
      ?.VITE_FIREBASE_DATABASE_URL;
    if (envUrl && envUrl.startsWith('https://')) return envUrl;
  } catch {
    // ignore
  }
  return null;
}

export interface PresenceController {
  sessionId: string;
  setDesiredState: (state: 'online' | 'idle' | 'dnd' | 'invisible', customStatus?: string) => Promise<void>;
  markOfflineAndStop: () => Promise<void>;
  stop: () => void;
}

/**
 * Starts a multi-session, heartbeat-backed presence session in Firestore.
 * Automatically tracks visibility changes, network online/offline events,
 * browser tab close (`pagehide`/`beforeunload`), and Electron `before-quit`.
 * Respects 'invisible' / showOnlineStatus=false by marking the user offline to others.
 */
export function startPresenceSession(params: {
  uid: string;
  initialState: 'online' | 'idle' | 'dnd' | 'invisible';
  customStatus?: string;
  showOnlineStatus: boolean;
  platform: 'windows' | 'android' | 'web';
}): PresenceController {
  const { uid, platform } = params;
  const sessionId = createSessionId();
  let desiredVisibility: 'online' | 'idle' | 'dnd' | 'invisible' = params.initialState;
  let customStatus = params.customStatus || '';
  let showOnline = params.showOnlineStatus;
  let stopped = false;
  let heartbeatTimer: number | null = null;
  let cleanupDone = false;

  const computeEffectiveLocalState = (): 'online' | 'idle' | 'dnd' | 'offline' => {
    if (!showOnline || desiredVisibility === 'invisible') return 'offline';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
    if (typeof document !== 'undefined' && document.hidden && desiredVisibility === 'online') {
      return 'idle';
    }
    return desiredVisibility;
  };

  const writeSessionHeartbeat = async (forceOffline = false) => {
    if (stopped && !forceOffline) return;
    const nowMs = Date.now();
    const state = forceOffline ? 'offline' : computeEffectiveLocalState();
    const docRef = doc(db, 'presence', uid);

    try {
      if (state === 'offline') {
        await updateDoc(docRef, {
          [`sessions.${sessionId}`]: deleteField(),
          state: 'offline',
          lastHeartbeatMs: nowMs,
          updatedAt: serverTimestamp(),
        }).catch(async () => {
          await setDoc(
            docRef,
            {
              uid,
              state: 'offline',
              customStatus,
              lastHeartbeatMs: nowMs,
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        });
      } else {
        await setDoc(
          docRef,
          {
            uid,
            state,
            customStatus,
            lastHeartbeatMs: nowMs,
            sessions: {
              [sessionId]: {
                state,
                lastHeartbeatMs: nowMs,
                platform,
              },
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      }
    } catch {
      // Fallback for older Firestore rules without sessions/lastHeartbeatMs fields
      try {
        await setDoc(
          docRef,
          {
            uid,
            state,
            customStatus,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch {
        // non-blocking
      }
    }
  };

  const markOfflineAndStop = async () => {
    if (cleanupDone) return;
    cleanupDone = true;
    stopped = true;
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    await writeSessionHeartbeat(true);
  };

  const onVisibilityChange = () => {
    if (stopped) return;
    void writeSessionHeartbeat(false);
  };

  const onOnline = () => {
    if (stopped) return;
    void writeSessionHeartbeat(false);
  };

  const onOffline = () => {
    if (stopped) return;
    void writeSessionHeartbeat(true);
  };

  const onPageUnload = () => {
    void markOfflineAndStop();
  };

  // Start initial heartbeat & periodic keep-alive
  void writeSessionHeartbeat(false);
  heartbeatTimer = window.setInterval(() => {
    if (!stopped) {
      void writeSessionHeartbeat(false);
    }
  }, PRESENCE_HEARTBEAT_MS);

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  window.addEventListener('pagehide', onPageUnload);
  window.addEventListener('beforeunload', onPageUnload);

  return {
    sessionId,
    setDesiredState: async (nextState, nextCustomStatus) => {
      desiredVisibility = nextState;
      if (typeof nextCustomStatus === 'string') {
        customStatus = nextCustomStatus;
      }
      if (!stopped) {
        await writeSessionHeartbeat(nextState === 'invisible' || !showOnline);
      }
    },
    markOfflineAndStop,
    stop: () => {
      stopped = true;
      if (heartbeatTimer !== null) {
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pagehide', onPageUnload);
      window.removeEventListener('beforeunload', onPageUnload);
    },
  };
}
