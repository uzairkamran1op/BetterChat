import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { verifyFirebaseBearerToken, type VerifiedFirebaseUser } from './firebaseAuth.ts';

interface FirebasePublicConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebasePublicConfig;

export const SERVER_BOOTSTRAP_OWNER_EMAILS: readonly string[] = [
  'uzairking0908@gmail.com',
  'ukplayzbusiness@gmail.com',
];

export type ServerAdminRole = 'owner' | 'admin';

export interface VerifiedAdminUser extends VerifiedFirebaseUser {
  email: string;
  adminRole: ServerAdminRole;
}

interface FirestoreFieldValue {
  stringValue?: string;
  booleanValue?: boolean;
  timestampValue?: string;
}

interface FirestoreDocJson {
  fields?: Record<string, FirestoreFieldValue>;
}

async function fetchDocAsCaller(
  docPath: string,
  idToken: string,
): Promise<{ exists: boolean; denied: boolean; fields?: Record<string, FirestoreFieldValue> }> {
  const encodedPath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents/${encodedPath}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(8000),
  });

  if (res.status === 404) return { exists: false, denied: false };
  if (res.status === 401 || res.status === 403) return { exists: false, denied: true };
  if (!res.ok) {
    throw new Error(`Firestore authorization check returned HTTP ${res.status}.`);
  }
  const json = (await res.json()) as FirestoreDocJson;
  return { exists: true, denied: false, fields: json.fields || {} };
}

export function isBootstrapOwnerEmail(email?: string | null): boolean {
  const lower = (email || '').trim().toLowerCase();
  return lower.length > 0 && SERVER_BOOTSTRAP_OWNER_EMAILS.includes(lower);
}

/**
 * Verifies a Firebase ID token via public JWKS and confirms verified-email admin authority
 * against the bootstrap owner allowlist or Firestore adminAllowlist / admins collections.
 * Requires no IAM / service account key on Google-hosted Starter Tier projects.
 */
export async function verifyAdminBearerToken(
  authHeader: string | undefined,
): Promise<VerifiedAdminUser> {
  const user = await verifyFirebaseBearerToken(authHeader);
  const emailLower = (user.email || '').trim().toLowerCase();

  if (!user.emailVerified || !emailLower) {
    const err = new Error('A verified email address is required for admin access.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 403;
    throw err;
  }

  if (isBootstrapOwnerEmail(emailLower)) {
    return { ...user, email: emailLower, adminRole: 'owner' };
  }

  // Check dynamic adminAllowlist/{emailLower} using the caller's verified Firebase ID token
  const allowDoc = await fetchDocAsCaller(`adminAllowlist/${emailLower}`, user.idToken);
  if (allowDoc.exists && !allowDoc.denied && allowDoc.fields?.active?.booleanValue === true) {
    const role = allowDoc.fields?.role?.stringValue === 'owner' ? 'owner' : 'admin';
    return { ...user, email: emailLower, adminRole: role };
  }

  // Fallback check admins/{uid}
  const adminDoc = await fetchDocAsCaller(`admins/${user.uid}`, user.idToken);
  if (adminDoc.exists && !adminDoc.denied && adminDoc.fields?.active?.booleanValue === true) {
    const role = adminDoc.fields?.role?.stringValue === 'owner' ? 'owner' : 'admin';
    return { ...user, email: emailLower, adminRole: role };
  }

  const err = new Error('Administrator authorization required.') as Error & { statusCode?: number };
  err.statusCode = 403;
  throw err;
}

/**
 * Enforces moderation blocks (banned / active suspension / call restriction) server-side
 * for Express endpoints using the caller's verified Firebase ID token.
 */
export async function checkUserModerationRestriction(params: {
  user: VerifiedFirebaseUser;
  requireMessaging?: boolean;
  requireCalls?: boolean;
}): Promise<{ allowed: boolean; reason?: string; status?: string }> {
  const { user, requireMessaging, requireCalls } = params;
  // Owners cannot be locked out by stale moderation state
  if (user.emailVerified && isBootstrapOwnerEmail(user.email)) {
    return { allowed: true };
  }

  try {
    const modDoc = await fetchDocAsCaller(`userModeration/${user.uid}`, user.idToken);
    if (!modDoc.exists || modDoc.denied || !modDoc.fields) {
      return { allowed: true };
    }
    const status = modDoc.fields.status?.stringValue || 'active';
    const endsIso = modDoc.fields.suspensionEndsAt?.timestampValue;
    const endsMs = endsIso ? Date.parse(endsIso) : NaN;
    const isSuspendedActive =
      status === 'suspended' && (Number.isNaN(endsMs) || endsMs > Date.now());

    if (status === 'banned') {
      return {
        allowed: false,
        status: 'banned',
        reason: modDoc.fields.reason?.stringValue || 'Your account has been banned.',
      };
    }
    if (isSuspendedActive) {
      return {
        allowed: false,
        status: 'suspended',
        reason: modDoc.fields.reason?.stringValue || 'Your account is temporarily suspended.',
      };
    }
    if (requireMessaging && modDoc.fields.messagingRestricted?.booleanValue === true) {
      return {
        allowed: false,
        status: 'restricted',
        reason: 'Messaging is currently restricted on your account.',
      };
    }
    if (requireCalls && modDoc.fields.callsRestricted?.booleanValue === true) {
      return {
        allowed: false,
        status: 'restricted',
        reason: 'Voice and video calling is currently restricted on your account.',
      };
    }
    return { allowed: true };
  } catch {
    // Fail open only if network probe transiently errors; Firestore rules remain authoritative
    return { allowed: true };
  }
}

/**
 * Simple in-memory sliding-window rate limiter keyed per admin UID + IP
 * to protect sensitive administrative endpoints from abuse.
 */
export class AdminRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests = 40, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, nowMs: number = Date.now()): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const cutoff = nowMs - this.windowMs;
    const prev = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (prev.length >= this.maxRequests) {
      const oldest = prev[0] || nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.buckets.set(key, prev);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    prev.push(nowMs);
    this.buckets.set(key, prev);
    // Keep map bounded
    if (this.buckets.size > 500) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) this.buckets.delete(k);
      }
    }
    return { allowed: true, remaining: Math.max(0, this.maxRequests - prev.length), retryAfterSec: 0 };
  }

  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const authHeader = req.get('authorization') || '';
      const key = `${req.ip || 'unknown'}:${authHeader.slice(-24)}`;
      const result = this.check(key);
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        res.status(429).json({
          error: {
            code: 'admin/rate-limited',
            message: `Too many admin requests. Retry in ${result.retryAfterSec}s.`,
          },
        });
        return;
      }
      next();
    };
  }
}
