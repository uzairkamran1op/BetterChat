import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import {
  authorizeStorageAccess,
  parseAndValidateStorageKey,
  verifyFirebaseBearerToken,
  type StorageScope,
} from './server/firebaseAuth.ts';
import {
  checkS3BucketHealth,
  configureBucketCors,
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
  deleteObjectFromS3,
  diagnoseS3Error,
  getObjectFromS3,
  getPublicS3EnvStatus,
  uploadObjectToS3,
} from './server/s3Storage.ts';
import {
  buildIceServerResponse,
  getPublicCallIceHealth,
} from './server/iceConfig.ts';
import {
  AdminRateLimiter,
  checkUserModerationRestriction,
  verifyAdminBearerToken,
} from './server/adminAuth.ts';

const adminRateLimiter = new AdminRateLimiter(40, 60_000);
const APP_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version || '2.0.0';
  } catch {
    return '2.0.0';
  }
})();

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const MAX_BYTES_BY_SCOPE: Record<StorageScope, number> = {
  dm: 21 * 1024 * 1024, // 20 MB + AES-GCM tag headroom
  group: 16 * 1024 * 1024,
  server: 16 * 1024 * 1024,
  profile: 10 * 1024 * 1024,
};

const VALID_TARGET_ID = /^[a-zA-Z0-9_\-]{1,128}$/;

function buildAllowedOrigins(): Set<string> {
  const allowed = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  const extra = (process.env.BETTERCHAT_ALLOWED_ORIGINS || '').trim();
  if (extra) {
    for (const raw of extra.split(',')) {
      const item = raw.trim();
      if (!item) continue;
      try {
        allowed.add(new URL(item).origin);
      } catch {
        // ignore invalid origin entry
      }
    }
  }
  return allowed;
}

const ALLOWED_ORIGINS = buildAllowedOrigins();

function isAllowedOrigin(origin: string | undefined, req: Request): boolean {
  if (!origin || origin === 'file://') return true; // same-origin / non-CORS client / packaged Electron renderer
  if (ALLOWED_ORIGINS.has(origin)) return true;

  // Allow matching forwarded host in Cloud Run preview/shared URLs
  const forwardedHost = req.get('x-forwarded-host') || req.get('host');
  if (forwardedHost) {
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.host === forwardedHost) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function sendJsonError(res: Response, statusCode: number, code: string, message: string) {
  res.status(statusCode).json({ error: { code, message } });
}

function sanitizeSafeExtension(rawExt: string): string {
  const cleaned = rawExt.toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (!cleaned.startsWith('.') || cleaned.length < 2 || cleaned.length > 10) {
    return '';
  }
  const blocked = ['.exe', '.bat', '.cmd', '.msi', '.scr', '.js', '.mjs', '.cjs', '.vbs', '.ps1', '.sh', '.svg'];
  return blocked.includes(cleaned) ? '' : cleaned;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Strict origin handling for /api routes (never wildcard '*' on authenticated endpoints)
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (origin) {
      if (!isAllowedOrigin(origin, req)) {
        return sendJsonError(res, 403, 'cors/origin-denied', 'Origin is not authorized for API requests.');
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Storage-Scope, X-Target-Id, X-Storage-Encrypted, X-File-Ext',
      );
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  // 1. Storage configuration & optional authenticated live bucket probe
  app.get('/api/storage/health', async (req, res) => {
    const envStatus = getPublicS3EnvStatus();
    const shouldProbe = req.query.probe === '1';

    if (!shouldProbe) {
      return res.json({
        provider: 'altare-s3',
        configured: envStatus.configured,
        missingVars: envStatus.missingVars,
        endpointHost: envStatus.endpointHost,
        region: envStatus.region,
        bucket: envStatus.bucket,
      });
    }

    try {
      await verifyFirebaseBearerToken(req.get('authorization'));
    } catch (error) {
      const e = error as Error & { statusCode?: number };
      return sendJsonError(res, e.statusCode || 401, 'auth/unauthorized', e.message);
    }

    const health = await checkS3BucketHealth();
    res.status(health.reachable ? 200 : 503).json({
      provider: 'altare-s3',
      ...envStatus,
      connectivity: health,
    });
  });

  // 2. Authenticated private attachment upload -> Altare U3 S3
  app.post(
    '/api/storage/upload',
    express.raw({ type: '*/*', limit: '22mb' }),
    async (req, res) => {
      try {
        const user = await verifyFirebaseBearerToken(req.get('authorization'));

        const scopeRaw = String(req.get('x-storage-scope') || req.query.scope || '').trim() as StorageScope;
        if (!['dm', 'group', 'server', 'profile'].includes(scopeRaw)) {
          return sendJsonError(res, 400, 'storage/invalid-scope', 'Invalid or missing x-storage-scope.');
        }

        const targetId = String(req.get('x-target-id') || req.query.targetId || '').trim();
        if (!VALID_TARGET_ID.test(targetId)) {
          return sendJsonError(res, 400, 'storage/invalid-target', 'Invalid target identifier.');
        }

        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (body.byteLength <= 0) {
          return sendJsonError(res, 400, 'storage/empty-file', 'Uploaded file body is empty (0 bytes).');
        }

        const maxBytes = MAX_BYTES_BY_SCOPE[scopeRaw];
        if (body.byteLength > maxBytes) {
          return sendJsonError(
            res,
            413,
            'storage/file-too-large',
            `Upload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit for ${scopeRaw}.`,
          );
        }

        const encryptedHeader = String(req.get('x-storage-encrypted') || req.query.encrypted || 'false').toLowerCase() === 'true';
        const contentType = (req.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();

        if (scopeRaw === 'dm') {
          if (!encryptedHeader || contentType !== 'application/octet-stream') {
            return sendJsonError(
              res,
              400,
              'storage/e2ee-required',
              'Direct message attachments must be encrypted client-side before uploading.',
            );
          }
        }

        if (scopeRaw === 'profile' && !contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
          return sendJsonError(res, 400, 'storage/invalid-media-type', 'Profile media must be an image.');
        }

        const modCheck = await checkUserModerationRestriction({
          user,
          requireMessaging: scopeRaw !== 'profile',
        });
        if (!modCheck.allowed) {
          return sendJsonError(
            res,
            403,
            `moderation/${modCheck.status || 'restricted'}`,
            modCheck.reason || 'Action restricted by moderation.',
          );
        }

        await authorizeStorageAccess({
          user,
          operation: 'upload',
          scope: scopeRaw,
          targetId,
          senderUid: user.uid,
        });

        const tokenHex = crypto.randomBytes(8).toString('hex');
        const ts = Date.now();
        const ext = sanitizeSafeExtension(String(req.get('x-file-ext') || req.query.ext || ''));
        let storageKey: string;

        if (scopeRaw === 'dm') {
          storageKey = `dm/${targetId}/${user.uid}/${ts}_${tokenHex}.enc`;
        } else if (scopeRaw === 'group') {
          storageKey = `groups/${targetId}/${user.uid}/${ts}_${tokenHex}${encryptedHeader ? '.enc' : ext || '.bin'}`;
        } else if (scopeRaw === 'server') {
          storageKey = `servers/${targetId}/${user.uid}/${ts}_${tokenHex}${encryptedHeader ? '.enc' : ext || '.bin'}`;
        } else {
          storageKey = `users/${user.uid}/${ts}_${tokenHex}${ext || '.png'}`;
        }

        const sha256 = crypto.createHash('sha256').update(body).digest('hex');

        await uploadObjectToS3({
          key: storageKey,
          body,
          contentType: encryptedHeader ? 'application/octet-stream' : contentType,
          metadata: {
            'betterchat-scope': scopeRaw,
            'betterchat-sender': user.uid,
            'betterchat-encrypted': encryptedHeader ? 'true' : 'false',
          },
        });

        return res.status(201).json({
          provider: 'altare-s3',
          storageKey,
          size: body.byteLength,
          sha256,
        });
      } catch (error) {
        const e = error as Error & { statusCode?: number };
        if (e.statusCode === 401 || e.statusCode === 403 || e.statusCode === 400) {
          return sendJsonError(res, e.statusCode, 'auth/or-validation-error', e.message);
        }
        const envStatus = getPublicS3EnvStatus();
        const diagnosed = diagnoseS3Error(error, { operation: 'upload', bucket: envStatus.bucket });
        console.error('Altare S3 upload error:', {
          code: diagnosed.code,
          statusCode: diagnosed.statusCode,
          message: diagnosed.message,
        });
        return sendJsonError(res, diagnosed.statusCode, diagnosed.code, diagnosed.message);
      }
    },
  );

  // 2b. Short-lived direct-to-S3 presigned upload URL generator (zero file bytes pass through Express)
  app.post('/api/storage/presign-upload', express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const user = await verifyFirebaseBearerToken(req.get('authorization'));
      const scopeRaw = String(req.body?.scope || '').trim() as StorageScope;
      if (!['dm', 'group', 'server', 'profile'].includes(scopeRaw)) {
        return sendJsonError(res, 400, 'storage/invalid-scope', 'Invalid or missing storage scope.');
      }

      const targetId = String(req.body?.targetId || '').trim();
      if (!VALID_TARGET_ID.test(targetId)) {
        return sendJsonError(res, 400, 'storage/invalid-target', 'Invalid target identifier.');
      }

      const size = Number(req.body?.size ?? 0);
      if (!Number.isFinite(size) || size <= 0) {
        return sendJsonError(res, 400, 'storage/empty-file', 'Uploaded file size must be greater than 0 bytes.');
      }

      const maxBytes = MAX_BYTES_BY_SCOPE[scopeRaw];
      if (size > maxBytes) {
        return sendJsonError(
          res,
          413,
          'storage/file-too-large',
          `Upload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit for ${scopeRaw}.`,
        );
      }

      const encrypted = Boolean(req.body?.encrypted);
      const rawContentType = String(req.body?.contentType || 'application/octet-stream')
        .split(';')[0]
        .trim()
        .toLowerCase();

      if (scopeRaw === 'dm') {
        if (!encrypted || rawContentType !== 'application/octet-stream') {
          return sendJsonError(
            res,
            400,
            'storage/e2ee-required',
            'Direct message attachments must be encrypted client-side before uploading.',
          );
        }
      }

      if (scopeRaw === 'profile' && !rawContentType.startsWith('image/') && rawContentType !== 'application/octet-stream') {
        return sendJsonError(res, 400, 'storage/invalid-media-type', 'Profile media must be an image.');
      }

      const modCheck = await checkUserModerationRestriction({
        user,
        requireMessaging: scopeRaw !== 'profile',
      });
      if (!modCheck.allowed) {
        return sendJsonError(
          res,
          403,
          `moderation/${modCheck.status || 'restricted'}`,
          modCheck.reason || 'Action restricted by moderation.',
        );
      }

      await authorizeStorageAccess({
        user,
        operation: 'upload',
        scope: scopeRaw,
        targetId,
        senderUid: user.uid,
      });

      const tokenHex = crypto.randomBytes(8).toString('hex');
      const ts = Date.now();
      const ext = sanitizeSafeExtension(String(req.body?.fileExt || ''));
      let storageKey: string;

      if (scopeRaw === 'dm') {
        storageKey = `dm/${targetId}/${user.uid}/${ts}_${tokenHex}.enc`;
      } else if (scopeRaw === 'group') {
        storageKey = `groups/${targetId}/${user.uid}/${ts}_${tokenHex}${encrypted ? '.enc' : ext || '.bin'}`;
      } else if (scopeRaw === 'server') {
        storageKey = `servers/${targetId}/${user.uid}/${ts}_${tokenHex}${encrypted ? '.enc' : ext || '.bin'}`;
      } else {
        storageKey = `users/${user.uid}/${ts}_${tokenHex}${ext || '.png'}`;
      }

      const effectiveContentType = encrypted ? 'application/octet-stream' : rawContentType;
      const signed = await createPresignedUploadUrl({
        key: storageKey,
        contentType: effectiveContentType,
        expiresInSeconds: 300,
      });

      return res.json({
        provider: 'altare-s3',
        storageKey,
        uploadUrl: signed.url,
        contentType: effectiveContentType,
        expiresIn: signed.expiresIn,
      });
    } catch (error) {
      const e = error as Error & { statusCode?: number };
      if (e.statusCode === 401 || e.statusCode === 403 || e.statusCode === 400) {
        return sendJsonError(res, e.statusCode, 'auth/or-validation-error', e.message);
      }
      const envStatus = getPublicS3EnvStatus();
      const diagnosed = diagnoseS3Error(error, { operation: 'presign-upload', bucket: envStatus.bucket });
      return sendJsonError(res, diagnosed.statusCode, diagnosed.code, diagnosed.message);
    }
  });

  // 2c. Authenticated S3 Bucket CORS inspection/configuration endpoint
  app.post('/api/storage/cors', express.json({ limit: '16kb' }), async (req, res) => {
    try {
      await verifyFirebaseBearerToken(req.get('authorization'));
      const originList = Array.from(
        new Set([
          ...ALLOWED_ORIGINS,
          ...(req.get('origin') ? [req.get('origin')!] : []),
          'https://ais-dev-smsawtdxgkbum2yfnapvs4-919666379865.asia-southeast1.run.app',
          'https://ais-pre-smsawtdxgkbum2yfnapvs4-919666379865.asia-southeast1.run.app',
          'http://localhost:3000',
          'http://127.0.0.1:3000',
          'file://',
          'null',
        ]),
      );
      const result = await configureBucketCors(originList);
      return res.status(result.applied ? 200 : 502).json(result);
    } catch (error) {
      const e = error as Error & { statusCode?: number };
      return sendJsonError(res, e.statusCode || 401, 'auth/unauthorized', e.message);
    }
  });

  // 3. Short-lived presigned download URL generator (only after auth + membership checks)
  app.post('/api/storage/presign-download', express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const user = await verifyFirebaseBearerToken(req.get('authorization'));
      const rawKey = typeof req.body?.storageKey === 'string' ? req.body.storageKey.trim() : '';
      const parsed = parseAndValidateStorageKey(rawKey);
      if (!parsed) {
        return sendJsonError(res, 400, 'storage/invalid-key', 'Invalid attachment storage key.');
      }

      await authorizeStorageAccess({
        user,
        operation: 'download',
        scope: parsed.scope,
        targetId: parsed.targetId,
        senderUid: parsed.senderUid,
      });

      const signed = await createPresignedDownloadUrl(rawKey, 120);
      return res.json({
        storageKey: rawKey,
        url: signed.url,
        expiresIn: signed.expiresIn,
      });
    } catch (error) {
      const e = error as Error & { statusCode?: number };
      if (e.statusCode === 401 || e.statusCode === 403) {
        return sendJsonError(res, e.statusCode, 'auth/forbidden', e.message);
      }
      const envStatus = getPublicS3EnvStatus();
      const diagnosed = diagnoseS3Error(error, { operation: 'presign-download', bucket: envStatus.bucket });
      return sendJsonError(res, diagnosed.statusCode, diagnosed.code, diagnosed.message);
    }
  });

  // 4. Authenticated private download stream (fallback when direct S3 GET has no CORS)
  app.get('/api/storage/download', async (req, res) => {
    try {
      const user = await verifyFirebaseBearerToken(req.get('authorization'));
      const rawKey = typeof req.query.key === 'string' ? req.query.key.trim() : '';
      const parsed = parseAndValidateStorageKey(rawKey);
      if (!parsed) {
        return sendJsonError(res, 400, 'storage/invalid-key', 'Invalid attachment storage key.');
      }

      await authorizeStorageAccess({
        user,
        operation: 'download',
        scope: parsed.scope,
        targetId: parsed.targetId,
        senderUid: parsed.senderUid,
      });

      const obj = await getObjectFromS3(rawKey);
      res.setHeader('Content-Type', obj.contentType || 'application/octet-stream');
      if (typeof obj.contentLength === 'number') {
        res.setHeader('Content-Length', String(obj.contentLength));
      }
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      obj.stream.on('error', (streamErr) => {
        if (!res.headersSent) {
          const diagnosed = diagnoseS3Error(streamErr, { operation: 'download', key: rawKey });
          sendJsonError(res, diagnosed.statusCode, diagnosed.code, diagnosed.message);
        } else {
          res.end();
        }
      });
      obj.stream.pipe(res);
    } catch (error) {
      const e = error as Error & { statusCode?: number };
      if (e.statusCode === 401 || e.statusCode === 403) {
        return sendJsonError(res, e.statusCode, 'auth/forbidden', e.message);
      }
      const envStatus = getPublicS3EnvStatus();
      const diagnosed = diagnoseS3Error(error, { operation: 'download', bucket: envStatus.bucket });
      return sendJsonError(res, diagnosed.statusCode, diagnosed.code, diagnosed.message);
    }
  });

  // 5. Authenticated attachment deletion endpoint
  app.delete('/api/storage/object', express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const user = await verifyFirebaseBearerToken(req.get('authorization'));
      const rawKey = typeof req.body?.storageKey === 'string' ? req.body.storageKey.trim() : '';
      const parsed = parseAndValidateStorageKey(rawKey);
      if (!parsed) {
        return sendJsonError(res, 400, 'storage/invalid-key', 'Invalid attachment storage key.');
      }

      await authorizeStorageAccess({
        user,
        operation: 'delete',
        scope: parsed.scope,
        targetId: parsed.targetId,
        senderUid: parsed.senderUid,
      });

      await deleteObjectFromS3(rawKey);
      return res.json({ deleted: true, storageKey: rawKey });
    } catch (error) {
      const e = error as Error & { statusCode?: number };
      if (e.statusCode === 401 || e.statusCode === 403) {
        return sendJsonError(res, e.statusCode, 'auth/forbidden', e.message);
      }
      const envStatus = getPublicS3EnvStatus();
      const diagnosed = diagnoseS3Error(error, { operation: 'delete', bucket: envStatus.bucket });
      return sendJsonError(res, diagnosed.statusCode, diagnosed.code, diagnosed.message);
    }
  });

  // 6a. Non-secret WebRTC TURN/STUN readiness endpoint for Settings -> Voice & Calls
  app.get('/api/calls/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.json(getPublicCallIceHealth());
  });

  // 6b. Authenticated WebRTC ICE server configuration (STUN + optional TURN credentials)
  app.get('/api/calls/ice-servers', async (req, res) => {
    try {
      const user = await verifyFirebaseBearerToken(req.get('authorization'));
      const modCheck = await checkUserModerationRestriction({ user, requireCalls: true });
      if (!modCheck.allowed) {
        return sendJsonError(
          res,
          403,
          `moderation/${modCheck.status || 'restricted'}`,
          modCheck.reason || 'Voice calls are restricted on this account.',
        );
      }
      const payload = buildIceServerResponse(user.uid);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.json(payload);
    } catch (error) {
      const e = error as Error & { statusCode?: number };
      return sendJsonError(res, e.statusCode || 401, 'auth/unauthorized', e.message);
    }
  });

  // 7a. Public non-secret runtime metadata endpoint
  app.get('/api/config/public', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.json({
      app: 'BetterChat',
      version: APP_VERSION,
      timestamp: new Date().toISOString(),
    });
  });

  // 7b. Verified Admin Console session validation (rate-limited, JWKS + allowlist/Firestore RBAC)
  app.get('/api/admin/session/verify', adminRateLimiter.middleware(), async (req, res) => {
    try {
      const admin = await verifyAdminBearerToken(req.get('authorization'));
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.json({
        authorized: true,
        uid: admin.uid,
        email: admin.email,
        role: admin.adminRole,
        verifiedAt: new Date().toISOString(),
      });
    } catch (error) {
      const e = error as Error & { statusCode?: number };
      return sendJsonError(
        res,
        e.statusCode || 403,
        'admin/unauthorized',
        e.message || 'Administrator authorization required.',
      );
    }
  });

  // 7c. Admin-only platform health endpoint (no secrets exposed)
  app.get('/api/admin/health', adminRateLimiter.middleware(), async (req, res) => {
    try {
      await verifyAdminBearerToken(req.get('authorization'));
      const s3 = getPublicS3EnvStatus();
      const ice = getPublicCallIceHealth();
      const mem = process.memoryUsage();
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.json({
        status: 'ok',
        version: APP_VERSION,
        nodeVersion: process.version,
        mode: IS_PRODUCTION ? 'production' : 'development',
        uptimeSeconds: Math.floor(process.uptime()),
        memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
        storage: {
          configured: s3.configured,
          bucket: s3.bucket,
          endpointHost: s3.endpointHost,
          region: s3.region,
        },
        calls: {
          turnConfigured: ice.turnConfigured,
          authMode: ice.authMode,
          stunServerCount: ice.stunServerCount,
        },
        adminSdkStatus: {
          mode: 'jwks-plus-firestore-rules',
          iamPrivilegedOpsAvailable: false,
          note: 'Server verifies Firebase ID tokens via public JWKS and enforces admin RBAC via Firestore Security Rules. Full Firebase Admin SDK custom-claims/Auth-revocation requires a user-owned Google Cloud project with IAM.',
        },
        checkedAt: new Date().toISOString(),
      });
    } catch (error) {
      const e = error as Error & { statusCode?: number };
      return sendJsonError(
        res,
        e.statusCode || 403,
        'admin/unauthorized',
        e.message || 'Administrator authorization required.',
      );
    }
  });

  // Unmatched /api routes return clean JSON 404
  app.use('/api', (_req, res) => {
    sendJsonError(res, 404, 'api/not-found', 'API endpoint not found.');
  });

  // Mount Vite dev middleware or serve static production build
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { index: false }));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    const s3 = getPublicS3EnvStatus();
    const ice = getPublicCallIceHealth();
    console.log(
      `BetterChat server listening on http://0.0.0.0:${PORT} (mode=${
        IS_PRODUCTION ? 'production' : 'development'
      }, s3Configured=${s3.configured}, bucket=${s3.bucket || 'unset'}, turnConfigured=${ice.turnConfigured}, turnMode=${ice.authMode})`,
    );
  });
}

void startServer();
