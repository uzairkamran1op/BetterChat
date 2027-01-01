import {
  DeleteObjectCommand,
  GetBucketCorsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'node:stream';

export interface S3EnvConfigStatus {
  configured: boolean;
  missingVars: string[];
  endpointHost: string | null;
  region: string | null;
  bucket: string | null;
}

const REQUIRED_ENV_KEYS = [
  'ALTARE_S3_ENDPOINT',
  'ALTARE_S3_REGION',
  'ALTARE_S3_BUCKET',
  'ALTARE_S3_ACCESS_KEY_ID',
  'ALTARE_S3_SECRET_ACCESS_KEY',
] as const;

function cleanEnv(name: string): string {
  return (process.env[name] || '')
    .trim()
    .replace(/^[`"'“”‘’]+|[`"'“”‘’]+$/g, '')
    .trim();
}

function readS3Config() {
  const endpointRaw = cleanEnv('ALTARE_S3_ENDPOINT').replace(/\/+$/, '');
  const region = cleanEnv('ALTARE_S3_REGION');
  const bucket = cleanEnv('ALTARE_S3_BUCKET');
  const accessKeyId = cleanEnv('ALTARE_S3_ACCESS_KEY_ID').replace(/\s+/g, '');
  const secretAccessKey = cleanEnv('ALTARE_S3_SECRET_ACCESS_KEY').replace(/\s+/g, '');

  const missingVars: string[] = [];
  if (!endpointRaw) missingVars.push('ALTARE_S3_ENDPOINT');
  if (!region) missingVars.push('ALTARE_S3_REGION');
  if (!bucket) missingVars.push('ALTARE_S3_BUCKET');
  if (!accessKeyId) missingVars.push('ALTARE_S3_ACCESS_KEY_ID');
  if (!secretAccessKey) missingVars.push('ALTARE_S3_SECRET_ACCESS_KEY');

  let endpointHost: string | null = null;
  let endpointNormalized = endpointRaw;
  let endpointPath = '';
  if (endpointRaw) {
    try {
      const parsed = new URL(endpointRaw);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        missingVars.push('ALTARE_S3_ENDPOINT (invalid protocol)');
      } else {
        endpointHost = parsed.host;
        endpointPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
        endpointNormalized = `${parsed.origin}${endpointPath}`;
      }
    } catch {
      missingVars.push('ALTARE_S3_ENDPOINT (invalid URL)');
    }
  }

  return {
    endpoint: endpointNormalized,
    endpointPath,
    region: region || 'auto',
    bucket,
    accessKeyId,
    secretAccessKey,
    missingVars,
    endpointHost,
    configured: missingVars.length === 0,
  };
}

let cachedClientSignature = '';
let cachedPathStyle = true;
let cachedRegionOverride: string | null = null;
let cachedClient: S3Client | null = null;

function createS3Client(forcePathStyle: boolean, regionOverride?: string): {
  client: S3Client;
  bucket: string;
  region: string;
  endpointHost: string | null;
} {
  const cfg = readS3Config();
  if (!cfg.configured) {
    const err = new Error(
      `Altare U3 S3 storage is not configured on this server. Missing environment variables: ${cfg.missingVars.join(', ')}.`,
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 503;
    err.code = 's3/not-configured';
    throw err;
  }

  const effectiveRegion = regionOverride || cachedRegionOverride || cfg.region;
  const client = new S3Client({
    region: effectiveRegion,
    endpoint: cfg.endpoint,
    forcePathStyle,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });

  return {
    client,
    bucket: cfg.bucket,
    region: effectiveRegion,
    endpointHost: cfg.endpointHost,
  };
}

function getS3ClientOrThrow(forcePathStyle = cachedPathStyle): {
  client: S3Client;
  bucket: string;
  region: string;
  endpointHost: string | null;
} {
  const cfg = readS3Config();
  const effectiveRegion = cachedRegionOverride || cfg.region;
  const signature = `${cfg.endpoint}|${effectiveRegion}|${cfg.bucket}|${cfg.accessKeyId.length}|${cfg.secretAccessKey.length}|${forcePathStyle}`;
  if (!cachedClient || cachedClientSignature !== signature) {
    const created = createS3Client(forcePathStyle, effectiveRegion);
    cachedClient = created.client;
    cachedClientSignature = signature;
    cachedPathStyle = forcePathStyle;
    return created;
  }

  return {
    client: cachedClient,
    bucket: cfg.bucket,
    region: effectiveRegion,
    endpointHost: cfg.endpointHost,
  };
}

export function getPublicS3EnvStatus(): S3EnvConfigStatus {
  const cfg = readS3Config();
  return {
    configured: cfg.configured,
    missingVars: cfg.missingVars,
    endpointHost: cfg.endpointHost,
    region: cfg.region || null,
    bucket: cfg.bucket || null,
  };
}

export function diagnoseS3Error(
  error: unknown,
  context: { operation: string; bucket?: string | null; key?: string },
): { statusCode: number; code: string; message: string } {
  const err = error as {
    name?: string;
    Code?: string;
    code?: string;
    statusCode?: number;
    $metadata?: { httpStatusCode?: number };
    message?: string;
  } | null;

  const rawCode = err?.Code || err?.code || err?.name || 'S3Error';
  const httpStatus = err?.$metadata?.httpStatusCode || err?.statusCode || 500;
  const bucketLabel = context.bucket || 'betterchat-attachments';

  if (rawCode === 's3/not-configured' || err?.statusCode === 503) {
    return {
      statusCode: 503,
      code: 's3/not-configured',
      message:
        err?.message ||
        `Server environment is missing required S3 secrets (${REQUIRED_ENV_KEYS.join(', ')}).`,
    };
  }

  if (rawCode === 'NoSuchBucket' || (httpStatus === 404 && context.operation !== 'download')) {
    return {
      statusCode: 404,
      code: 's3/bucket-not-found',
      message: `Altare U3 bucket "${bucketLabel}" was not found (HTTP 404). Verify ALTARE_S3_BUCKET and ALTARE_S3_ENDPOINT.`,
    };
  }

  if (rawCode === 'NoSuchKey' || httpStatus === 404) {
    return {
      statusCode: 404,
      code: 's3/object-not-found',
      message: 'Requested attachment object does not exist in storage (HTTP 404).',
    };
  }

  if (
    rawCode === 'InvalidAccessKeyId' ||
    rawCode === 'SignatureDoesNotMatch' ||
    rawCode === 'AccessDenied' ||
    httpStatus === 401 ||
    httpStatus === 403
  ) {
    return {
      statusCode: 502,
      code: 's3/auth-or-permission-failed',
      message: `Altare U3 rejected the server S3 request (${rawCode}, HTTP ${httpStatus}${
        err?.message ? `: ${err.message}` : ''
      }). Check ALTARE_S3_ACCESS_KEY_ID, ALTARE_S3_SECRET_ACCESS_KEY, and bucket permissions.`,
    };
  }

  if (rawCode === 'ENOTFOUND' || rawCode === 'ECONNREFUSED' || rawCode === 'TimeoutError' || rawCode === 'AbortError') {
    return {
      statusCode: 502,
      code: 's3/unreachable',
      message: `Unable to reach Altare U3 endpoint (${rawCode}). Verify ALTARE_S3_ENDPOINT and network connectivity.`,
    };
  }

  return {
    statusCode: httpStatus >= 400 && httpStatus < 600 ? httpStatus : 500,
    code: `s3/${String(rawCode).toLowerCase()}`,
    message: `Storage ${context.operation} failed (${rawCode}, HTTP ${httpStatus}): ${err?.message || 'Unexpected error'}`,
  };
}

export async function checkS3BucketHealth(): Promise<{
  reachable: boolean;
  httpStatus: number | null;
  code: string;
  message: string;
  addressingStyle?: string;
}> {
  const status = getPublicS3EnvStatus();
  if (!status.configured) {
    return {
      reachable: false,
      httpStatus: null,
      code: 's3/not-configured',
      message: `Missing server environment variables: ${status.missingVars.join(', ')}`,
    };
  }

  const cfg = readS3Config();
  const regionsToTry = Array.from(new Set([cfg.region, 'us-east-1']));

  for (const region of regionsToTry) {
    for (const pathStyle of [cachedPathStyle, !cachedPathStyle]) {
      const styleLabel = pathStyle ? 'path' : 'virtual-hosted';
      const { client, bucket } = createS3Client(pathStyle, region);
      try {
        await client.send(new HeadBucketCommand({ Bucket: bucket }));
        cachedPathStyle = pathStyle;
        cachedRegionOverride = region === cfg.region ? null : region;
        cachedClient = null;
        return {
          reachable: true,
          httpStatus: 200,
          code: 's3/ok',
          addressingStyle: styleLabel,
          message: `Connected to bucket "${bucket}" via ${status.endpointHost} (region=${region}).`,
        };
      } catch {
        // Fallback to ListObjectsV2 in case token is scoped without HeadBucket
      }

      try {
        await client.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }));
        cachedPathStyle = pathStyle;
        cachedRegionOverride = region === cfg.region ? null : region;
        cachedClient = null;
        return {
          reachable: true,
          httpStatus: 200,
          code: 's3/ok',
          addressingStyle: styleLabel,
          message: `Connected to bucket "${bucket}" via ListObjectsV2 (${status.endpointHost}, region=${region}).`,
        };
      } catch {
        // Try next style/region
      }
    }
  }

  return {
    reachable: false,
    httpStatus: 502,
    code: 's3/auth-or-permission-failed',
    message: `Altare U3 rejected bucket access for "${status.bucket}" with AccessDenied/403.`,
  };
}

function isNoSuchKeyError(err: unknown): boolean {
  const e = err as { Code?: string; code?: string; name?: string } | null;
  return e?.Code === 'NoSuchKey' || e?.code === 'NoSuchKey' || e?.name === 'NoSuchKey';
}

export async function uploadObjectToS3(params: {
  key: string;
  body: Buffer;
  contentType: string;
  metadata?: Record<string, string>;
}): Promise<{ bucket: string; etag?: string }> {
  const cfg = readS3Config();
  const tryPut = async (forcePathStyle: boolean, regionOverride?: string, includeMetadata = true) => {
    const { client, bucket } = createS3Client(forcePathStyle, regionOverride);
    const res = await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: params.key,
        Body: params.body,
        ContentType: params.contentType,
        ContentLength: params.body.byteLength,
        ...(includeMetadata && params.metadata ? { Metadata: params.metadata } : {}),
      }),
    );
    cachedPathStyle = forcePathStyle;
    cachedRegionOverride = regionOverride && regionOverride !== cfg.region ? regionOverride : null;
    cachedClient = null;
    return { bucket, etag: res.ETag };
  };

  const combos: Array<[boolean, string | undefined, boolean]> = [
    [cachedPathStyle, undefined, true],
    [!cachedPathStyle, undefined, true],
    [cachedPathStyle, undefined, false],
    [!cachedPathStyle, undefined, false],
  ];
  if (cfg.region !== 'us-east-1') {
    combos.push([true, 'us-east-1', true], [false, 'us-east-1', true]);
  }

  let lastErr: unknown;
  for (const [pathStyle, region, withMeta] of combos) {
    try {
      return await tryPut(pathStyle, region, withMeta);
    } catch (err) {
      lastErr = err;
      const http = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
      if (http !== 403 && http !== 404 && http !== 400) {
        throw err;
      }
    }
  }
  throw lastErr;
}

export async function createPresignedUploadUrl(params: {
  key: string;
  contentType: string;
  expiresInSeconds?: number;
}): Promise<{ url: string; expiresIn: number; bucket: string }> {
  const ttl = params.expiresInSeconds ?? 300;
  const { client, bucket } = getS3ClientOrThrow(cachedPathStyle);
  const cmd = new PutObjectCommand({
    Bucket: bucket,
    Key: params.key,
    ContentType: params.contentType,
  });
  const url = await getSignedUrl(client, cmd, { expiresIn: ttl });
  return { url, expiresIn: ttl, bucket };
}

export async function configureBucketCors(allowedOrigins: string[]): Promise<{
  applied: boolean;
  code: string;
  message: string;
  rules?: unknown[];
}> {
  const cfg = readS3Config();
  if (!cfg.configured) {
    return {
      applied: false,
      code: 's3/not-configured',
      message: `Missing S3 environment variables: ${cfg.missingVars.join(', ')}`,
    };
  }

  const normalizedOrigins = Array.from(new Set(allowedOrigins.filter(Boolean)));
  const desiredRules = [
    {
      AllowedOrigins: normalizedOrigins,
      AllowedMethods: ['GET', 'PUT', 'POST', 'DELETE', 'HEAD'],
      AllowedHeaders: ['*'],
      ExposeHeaders: ['ETag', 'Content-Length', 'Content-Type', 'x-amz-request-id'],
      MaxAgeSeconds: 3600,
    },
  ];

  const { client, bucket } = getS3ClientOrThrow(cachedPathStyle);
  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: {
          CORSRules: desiredRules,
        },
      }),
    );
    const verifyRes = await client.send(new GetBucketCorsCommand({ Bucket: bucket })).catch(() => null);
    return {
      applied: true,
      code: 's3/cors-configured',
      message: `Configured S3 CORS rules on bucket "${bucket}".`,
      rules: verifyRes?.CORSRules || desiredRules,
    };
  } catch (err) {
    const diagnosed = diagnoseS3Error(err, { operation: 'configure-cors', bucket });
    let existingRules: unknown[] | undefined;
    try {
      const current = await client.send(new GetBucketCorsCommand({ Bucket: bucket }));
      existingRules = current.CORSRules;
    } catch {
      // ignore if GetBucketCors is also restricted
    }
    return {
      applied: false,
      code: diagnosed.code,
      message: diagnosed.message,
      rules: existingRules,
    };
  }
}

export async function createPresignedDownloadUrl(
  key: string,
  expiresInSeconds = 120,
): Promise<{ url: string; expiresIn: number; bucket: string }> {
  const { client, bucket } = getS3ClientOrThrow(cachedPathStyle);
  const cmd = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
  });
  const url = await getSignedUrl(client, cmd, { expiresIn: expiresInSeconds });
  return { url, expiresIn: expiresInSeconds, bucket };
}

export async function getObjectFromS3(key: string): Promise<{
  stream: Readable;
  contentType: string;
  contentLength?: number;
}> {
  const tryGet = async (forcePathStyle: boolean) => {
    const { client, bucket } = getS3ClientOrThrow(forcePathStyle);
    const res = await client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );
    cachedPathStyle = forcePathStyle;
    return res;
  };

  let res;
  try {
    res = await tryGet(cachedPathStyle);
  } catch (err) {
    if (isNoSuchKeyError(err)) {
      throw err;
    }
    const http = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    if (http === 403 || http === 404) {
      res = await tryGet(!cachedPathStyle);
    } else {
      throw err;
    }
  }

  if (!res.Body) {
    const err = new Error('Empty body returned from S3 GetObject.') as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }
  return {
    stream: res.Body as Readable,
    contentType: res.ContentType || 'application/octet-stream',
    contentLength: res.ContentLength,
  };
}

export async function deleteObjectFromS3(key: string): Promise<void> {
  const tryDel = async (forcePathStyle: boolean) => {
    const { client, bucket } = getS3ClientOrThrow(forcePathStyle);
    await client.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );
    cachedPathStyle = forcePathStyle;
  };

  try {
    await tryDel(cachedPathStyle);
  } catch (err) {
    if (isNoSuchKeyError(err)) {
      return;
    }
    const http = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    if (http === 403 || http === 404) {
      await tryDel(!cachedPathStyle);
    } else {
      throw err;
    }
  }
}
