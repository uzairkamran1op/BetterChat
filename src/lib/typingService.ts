import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';

export const TYPING_THROTTLE_MS = 1_500;
export const TYPING_IDLE_STOP_MS = 4_000;
export const TYPING_STALE_EXPIRY_MS = 6_000;

export interface TypingRecord {
  uid: string;
  isTyping: boolean;
  updatedAtMs: number;
}

/**
 * Filters remote typing records to active, non-expired entries excluding current user.
 */
export function filterFreshTypingUids(
  records: TypingRecord[],
  currentUid: string,
  nowMs: number = Date.now(),
  ttlMs: number = TYPING_STALE_EXPIRY_MS,
): string[] {
  const unique = new Set<string>();
  for (const r of records) {
    if (!r || !r.uid || r.uid === currentUid || !r.isTyping) continue;
    if (!r.updatedAtMs || nowMs - r.updatedAtMs > ttlMs) continue;
    unique.add(r.uid);
  }
  return Array.from(unique);
}

/**
 * Formats deduplicated typing indicator text for both DMs and group chats.
 */
export function formatTypingLabel(displayNames: string[]): string {
  const clean = Array.from(
    new Set(displayNames.map((n) => n.trim()).filter(Boolean)),
  );
  if (clean.length === 0) return '';
  if (clean.length === 1) return `${clean[0]} is typing…`;
  if (clean.length === 2) return `${clean[0]} and ${clean[1]} are typing…`;
  return `${clean[0]}, ${clean[1]}, and ${clean.length - 2} other${clean.length - 2 === 1 ? '' : 's'} are typing…`;
}

/**
 * Debounced/throttled typing indicator emitter.
 * Never writes on every keystroke and NEVER stores message text.
 */
export class TypingEmitter {
  private lastSentTrueMs = 0;
  private currentlyTyping = false;
  private idleTimer: number | null = null;
  private path: string | null = null;
  private uid: string;

  constructor(uid: string) {
    this.uid = uid;
  }

  public setTarget(collectionPath: string | null): void {
    if (this.path && this.path !== collectionPath && this.currentlyTyping) {
      this.stop();
    }
    this.path = collectionPath;
    this.lastSentTrueMs = 0;
    this.currentlyTyping = false;
  }

  private writeState(isTyping: boolean): void {
    if (!this.path || !this.uid) return;
    const targetPath = this.path;
    const uid = this.uid;
    void setDoc(doc(db, targetPath, uid), {
      uid,
      isTyping,
      updatedAt: serverTimestamp(),
    }).catch(() => {
      // Non-blocking: typing indicator failure must never interrupt messaging
    });
  }

  public notifyInput(hasText: boolean): void {
    if (!this.path) return;
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }

    if (!hasText) {
      this.stop();
      return;
    }

    const now = Date.now();
    if (!this.currentlyTyping || now - this.lastSentTrueMs >= TYPING_THROTTLE_MS) {
      this.currentlyTyping = true;
      this.lastSentTrueMs = now;
      this.writeState(true);
    }

    this.idleTimer = window.setTimeout(() => {
      this.stop();
    }, TYPING_IDLE_STOP_MS);
  }

  public stop(): void {
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.currentlyTyping) {
      this.currentlyTyping = false;
      this.lastSentTrueMs = 0;
      this.writeState(false);
    }
  }

  public dispose(): void {
    this.stop();
    this.path = null;
  }
}
