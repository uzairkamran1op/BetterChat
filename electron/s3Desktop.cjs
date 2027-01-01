const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');

const FIXED_ENDPOINT = 'https://u3.altare.global';
const FIXED_REGION = 'auto';
const FIXED_BUCKET = 'betterchat-attachments';
const VAULT_FILENAME = 'altare-s3-vault.bin';

const activeUploads = new Map();

function cleanVal(val) {
  return String(val || '')
    .trim()
    .replace(/^[`"'“”‘’]+|[`"'“”‘’]+$/g, '')
    .trim();
}

function getVaultPath(app) {
  try {
    return path.join(app.getPath('userData'), VAULT_FILENAME);
  } catch {
    return '';
  }
}

function buildConfigObject(accessKeyId, secretAccessKey, source) {
  const endpointRaw = cleanVal(process.env.ALTARE_S3_ENDPOINT || FIXED_ENDPOINT).replace(/\/+$/, '');
  const region = cleanVal(process.env.ALTARE_S3_REGION || FIXED_REGION);
  const bucket = cleanVal(process.env.ALTARE_S3_BUCKET || FIXED_BUCKET);

  const parsed = new URL(endpointRaw);
  const basePath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  return {
    source,
    endpoint: `${parsed.origin}${basePath}`,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : parsed.protocol === 'http:' ? 80 : 443,
    hostHeader: parsed.host,
    basePath,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
  };
}

async function checkSafeStorageAvailable(safeStorage) {
  if (!safeStorage) return false;
  if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
    try {
      const res = await safeStorage.isAsyncEncryptionAvailable();
      return Boolean(res);
    } catch {
      // Fallback to sync check
    }
  }
  if (typeof safeStorage.isEncryptionAvailable === 'function') {
    return Boolean(safeStorage.isEncryptionAvailable());
  }
  return false;
}

async function safeStorageEncrypt(safeStorage, plainText) {
  if (!safeStorage) {
    throw new Error('Electron safeStorage is unavailable');
  }
  if (typeof safeStorage.encryptStringAsync === 'function') {
    try {
      return await safeStorage.encryptStringAsync(plainText);
    } catch {
      // Fallback to sync safeStorage.encryptString
    }
  }
  if (typeof safeStorage.encryptString === 'function') {
    return safeStorage.encryptString(plainText);
  }
  throw new Error('No safeStorage encryption method available');
}

async function safeStorageDecrypt(safeStorage, encryptedBuf) {
  if (!safeStorage) {
    throw new Error('Electron safeStorage is unavailable');
  }
  if (typeof safeStorage.decryptStringAsync === 'function') {
    try {
      const res = await safeStorage.decryptStringAsync(encryptedBuf);
      if (res && typeof res === 'object' && 'result' in res) {
        return res.result;
      }
      return String(res);
    } catch {
      // Fallback to sync safeStorage.decryptString
    }
  }
  if (typeof safeStorage.decryptString === 'function') {
    return safeStorage.decryptString(encryptedBuf);
  }
  throw new Error('No safeStorage decryption method available');
}

async function readStoredVaultSecrets(app, safeStorage) {
  const vaultPath = getVaultPath(app);
  if (!vaultPath || !fs.existsSync(vaultPath)) {
    return null;
  }
  const available = await checkSafeStorageAvailable(safeStorage);
  if (!available) {
    const err = new Error(
      'Windows DPAPI / Electron safeStorage is unavailable on this system to decrypt saved Altare U3 credentials. [desktop/safestorage-unavailable]',
    );
    err.code = 'desktop/safestorage-unavailable';
    throw err;
  }

  const encryptedBuf = fs.readFileSync(vaultPath);
  const decryptedJson = await safeStorageDecrypt(safeStorage, encryptedBuf);
  const parsed = JSON.parse(decryptedJson);
  const accessKeyId = cleanVal(parsed?.accessKeyId).replace(/\s+/g, '');
  const secretAccessKey = cleanVal(parsed?.secretAccessKey).replace(/\s+/g, '');
  if (!accessKeyId || !secretAccessKey) {
    return null;
  }
  return { accessKeyId, secretAccessKey };
}

async function tryGetDesktopS3Config(app, safeStorage) {
  const envAccess = cleanVal(process.env.ALTARE_S3_ACCESS_KEY_ID || '').replace(/\s+/g, '');
  const envSecret = cleanVal(process.env.ALTARE_S3_SECRET_ACCESS_KEY || '').replace(/\s+/g, '');
  if (envAccess && envSecret) {
    return buildConfigObject(envAccess, envSecret, 'env');
  }

  const vault = await readStoredVaultSecrets(app, safeStorage);
  if (vault) {
    return buildConfigObject(vault.accessKeyId, vault.secretAccessKey, 'safeStorage');
  }

  return null;
}

async function readDesktopS3Config(app, safeStorage) {
  const cfg = await tryGetDesktopS3Config(app, safeStorage);
  if (!cfg) {
    const err = new Error(
      'Altare U3 storage credentials are not configured on this Windows device. Open BetterChat Storage Setup to configure your Access Key ID and Secret Access Key. [desktop/s3-not-configured]',
    );
    err.code = 'desktop/s3-not-configured';
    throw err;
  }
  return cfg;
}

async function getDesktopS3Status(app, safeStorage) {
  const endpointRaw = cleanVal(process.env.ALTARE_S3_ENDPOINT || FIXED_ENDPOINT).replace(/\/+$/, '');
  const region = cleanVal(process.env.ALTARE_S3_REGION || FIXED_REGION);
  const bucket = cleanVal(process.env.ALTARE_S3_BUCKET || FIXED_BUCKET);
  const encryptionAvailable = await checkSafeStorageAvailable(safeStorage);

  let source = 'none';
  let configured = false;
  let error = null;

  try {
    const cfg = await tryGetDesktopS3Config(app, safeStorage);
    if (cfg) {
      configured = true;
      source = cfg.source;
    }
  } catch (err) {
    error = err instanceof Error ? err.message : 'Unable to unlock credential vault.';
  }

  return {
    configured,
    source,
    encryptionAvailable,
    endpoint: endpointRaw,
    region,
    bucket,
    error,
  };
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeS3Path(basePath, bucket, key) {
  const cleanKey = String(key || '').replace(/^\/+/, '');
  if (!cleanKey) {
    return `${basePath}/${encodeRfc3986(bucket)}`;
  }
  const encodedKey = cleanKey
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
  return `${basePath}/${encodeRfc3986(bucket)}/${encodedKey}`;
}

function sha256Hex(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

function hmac(key, msg) {
  return crypto.createHmac('sha256', key).update(msg).digest();
}

function getSigningKey(secretAccessKey, dateStamp, region, service = 's3') {
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

function formatAmzDate(date = new Date()) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

function parseS3XmlError(statusCode, bodyText) {
  const codeMatch = bodyText.match(/<Code>([^<]+)<\/Code>/i);
  const msgMatch = bodyText.match(/<Message>([^<]+)<\/Message>/i);
  const code = codeMatch ? codeMatch[1] : `HTTP_${statusCode}`;
  const msg = msgMatch ? msgMatch[1] : bodyText.slice(0, 200) || `HTTP ${statusCode}`;
  return { code, msg };
}

function buildCanonicalQueryString(queryObj) {
  if (!queryObj) return '';
  return Object.keys(queryObj)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(String(queryObj[k]))}`)
    .join('&');
}

function buildSignedHeaders(cfg, method, canonicalUri, payloadHash, extraHeaders = {}, canonicalQueryString = '') {
  const { amzDate, dateStamp } = formatAmzDate();
  const headers = {
    host: cfg.hostHeader,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  for (const [k, v] of Object.entries(extraHeaders)) {
    if (v !== undefined && v !== null) {
      headers[k.toLowerCase()] = String(v).trim();
    }
  }

  const sortedKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSigningKey(cfg.secretAccessKey, dateStamp, cfg.region, 's3');
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  const reqHeaders = {};
  for (const k of sortedKeys) {
    reqHeaders[k] = headers[k];
  }
  reqHeaders.Authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return reqHeaders;
}

function createPresignedGetUrl(cfg, key, expiresInSeconds = 120) {
  const { amzDate, dateStamp } = formatAmzDate();
  const canonicalUri = encodeS3Path(cfg.basePath, cfg.bucket, key);
  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const queryParams = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${cfg.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresInSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const canonicalHeaders = `host:${cfg.hostHeader}\n`;
  const canonicalRequest = [
    'GET',
    canonicalUri,
    queryParams,
    canonicalHeaders,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSigningKey(cfg.secretAccessKey, dateStamp, cfg.region, 's3');
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return `${cfg.protocol}//${cfg.hostHeader}${canonicalUri}?${queryParams}&X-Amz-Signature=${signature}`;
}

function validateSafeKey(storageKey) {
  const key = String(storageKey || '').trim();
  if (!key || key.includes('..') || key.startsWith('/') || key.includes('\\')) {
    throw new Error('Invalid attachment storage key. [storage/invalid-key]');
  }
  if (!/^(dm|groups|servers|users)\/[a-zA-Z0-9._\-\/]{3,280}$/.test(key)) {
    throw new Error('Disallowed attachment storage key prefix. [storage/invalid-key]');
  }
  return key;
}

function executeRawSignedRequest(cfg, { method, key = '', queryObj = null, timeoutMs = 10000 }) {
  return new Promise((resolve, reject) => {
    const canonicalUri = encodeS3Path(cfg.basePath, cfg.bucket, key);
    const canonicalQuery = buildCanonicalQueryString(queryObj);
    const emptyHash = sha256Hex('');
    const headers = buildSignedHeaders(cfg, method, canonicalUri, emptyHash, {}, canonicalQuery);
    const requestPath = canonicalQuery ? `${canonicalUri}?${canonicalQuery}` : canonicalUri;
    const transport = cfg.protocol === 'http:' ? http : https;

    const req = transport.request(
      {
        protocol: cfg.protocol,
        hostname: cfg.hostname,
        port: cfg.port,
        path: requestPath,
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 500,
            body: Buffer.concat(chunks),
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('Request timed out'), { code: 'ETIMEDOUT' }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function testS3ConnectionWithConfig(cfg) {
  try {
    const headRes = await executeRawSignedRequest(cfg, { method: 'HEAD' });
    if (headRes.statusCode >= 200 && headRes.statusCode < 300) {
      return {
        ok: true,
        httpStatus: headRes.statusCode,
        code: 's3/ok',
        message: `Connected to private bucket "${cfg.bucket}" via ${cfg.hostHeader}.`,
      };
    }

    const listRes = await executeRawSignedRequest(cfg, {
      method: 'GET',
      queryObj: { 'list-type': 2, 'max-keys': 1 },
    });
    if (listRes.statusCode >= 200 && listRes.statusCode < 300) {
      return {
        ok: true,
        httpStatus: listRes.statusCode,
        code: 's3/ok',
        message: `Connected to private bucket "${cfg.bucket}" via ${cfg.hostHeader}.`,
      };
    }

    const { code, msg } = parseS3XmlError(listRes.statusCode, listRes.body.toString('utf8'));
    if (listRes.statusCode === 404 || code === 'NoSuchBucket') {
      return {
        ok: false,
        httpStatus: 404,
        code: 's3/bucket-not-found',
        message: `Bucket "${cfg.bucket}" was not found at ${cfg.hostHeader} (HTTP 404).`,
      };
    }
    if (
      listRes.statusCode === 401 ||
      listRes.statusCode === 403 ||
      code === 'AccessDenied' ||
      code === 'InvalidAccessKeyId' ||
      code === 'SignatureDoesNotMatch'
    ) {
      return {
        ok: false,
        httpStatus: listRes.statusCode,
        code: 's3/auth-or-permission-failed',
        message: `Altare U3 rejected the credentials or bucket permissions (${code}, HTTP ${listRes.statusCode}: ${msg}).`,
      };
    }
    return {
      ok: false,
      httpStatus: listRes.statusCode,
      code: 's3/connection-failed',
      message: `Altare U3 returned HTTP ${listRes.statusCode} (${code}: ${msg}).`,
    };
  } catch (err) {
    const code = err?.code || 'NETWORK_ERROR';
    const message = err instanceof Error ? err.message : 'Network error';
    return {
      ok: false,
      httpStatus: 0,
      code: 's3/unreachable',
      message: `Unable to reach ${cfg.hostHeader} (${code}: ${message}). Check your internet connection.`,
    };
  }
}

async function saveCredentials(app, safeStorage, payload) {
  const available = await checkSafeStorageAvailable(safeStorage);
  if (!available) {
    throw new Error(
      'Windows DPAPI / Electron safeStorage is unavailable on this device. Refusing to store credentials without OS encryption. [desktop/safestorage-unavailable]',
    );
  }

  const accessKeyId = cleanVal(payload?.accessKeyId).replace(/\s+/g, '');
  const secretAccessKey = cleanVal(payload?.secretAccessKey).replace(/\s+/g, '');
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('Both Altare U3 Access Key ID and Secret Access Key are required.');
  }

  const candidateCfg = buildConfigObject(accessKeyId, secretAccessKey, 'safeStorage');
  const testResult = await testS3ConnectionWithConfig(candidateCfg);
  if (!testResult.ok) {
    return {
      ok: false,
      connection: testResult,
      status: await getDesktopS3Status(app, safeStorage),
    };
  }

  const vaultPath = getVaultPath(app);
  const vaultDir = path.dirname(vaultPath);
  if (!fs.existsSync(vaultDir)) {
    fs.mkdirSync(vaultDir, { recursive: true });
  }

  const encrypted = await safeStorageEncrypt(
    safeStorage,
    JSON.stringify({ accessKeyId, secretAccessKey }),
  );
  fs.writeFileSync(vaultPath, encrypted, { mode: 0o600 });

  return {
    ok: true,
    connection: testResult,
    status: await getDesktopS3Status(app, safeStorage),
  };
}

async function clearCredentials(app, safeStorage) {
  const vaultPath = getVaultPath(app);
  if (vaultPath && fs.existsSync(vaultPath)) {
    fs.unlinkSync(vaultPath);
  }
  return await getDesktopS3Status(app, safeStorage);
}

function uploadDirect(cfg, params, onProgress) {
  return new Promise((resolve, reject) => {
    const key = validateSafeKey(params.storageKey);
    const buf = Buffer.isBuffer(params.bytes) ? params.bytes : Buffer.from(params.bytes);
    const canonicalUri = encodeS3Path(cfg.basePath, cfg.bucket, key);
    const payloadHash = sha256Hex(buf);
    const contentType = String(params.contentType || 'application/octet-stream').split(';')[0].trim();
    const headers = buildSignedHeaders(cfg, 'PUT', canonicalUri, payloadHash, {
      'content-type': contentType,
      'content-length': buf.byteLength,
    });

    const transport = cfg.protocol === 'http:' ? http : https;
    let canceled = false;

    const req = transport.request(
      {
        protocol: cfg.protocol,
        hostname: cfg.hostname,
        port: cfg.port,
        path: canonicalUri,
        method: 'PUT',
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => {
          activeUploads.delete(params.uploadId);
          const bodyStr = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode >= 200 && res.statusCode < 300) {
            onProgress(buf.byteLength, buf.byteLength);
            resolve({
              provider: 'altare-s3',
              storageKey: key,
              size: buf.byteLength,
              sha256: payloadHash,
            });
            return;
          }
          const { code, msg } = parseS3XmlError(res.statusCode || 500, bodyStr);
          if (res.statusCode === 403 || res.statusCode === 401 || code === 'AccessDenied') {
            reject(
              new Error(
                `Altare U3 rejected the upload (${code}, HTTP ${res.statusCode}: ${msg}). Update your Altare U3 credentials in Settings -> Security. [s3/auth-or-permission-failed]`,
              ),
            );
            return;
          }
          reject(new Error(`Altare U3 upload failed (${code}, HTTP ${res.statusCode}: ${msg}). [s3/upload-failed]`));
        });
      },
    );

    if (params.uploadId) {
      activeUploads.set(params.uploadId, () => {
        canceled = true;
        req.destroy(new Error('Upload canceled.'));
      });
    }

    req.on('error', (err) => {
      activeUploads.delete(params.uploadId);
      if (canceled) {
        const cancelErr = new Error('Upload canceled.');
        cancelErr.code = 'storage/canceled';
        reject(cancelErr);
        return;
      }
      reject(
        new Error(
          `Network error reaching Altare U3 (${err.code || err.message}). Check internet connectivity. [s3/unreachable]`,
        ),
      );
    });

    const chunkSize = 64 * 1024;
    let offset = 0;
    const writeNext = () => {
      while (offset < buf.byteLength && !canceled) {
        const end = Math.min(offset + chunkSize, buf.byteLength);
        const ok = req.write(buf.subarray(offset, end));
        offset = end;
        onProgress(offset, buf.byteLength);
        if (!ok) {
          req.once('drain', writeNext);
          return;
        }
      }
      if (!canceled) {
        req.end();
      }
    };
    writeNext();
  });
}

async function sendSignedRequest(cfg, method, key) {
  const safeKey = validateSafeKey(key);
  let res;
  try {
    res = await executeRawSignedRequest(cfg, { method, key: safeKey, timeoutMs: 30000 });
  } catch (err) {
    throw new Error(
      `Network error reaching Altare U3 (${err?.code || err?.message || 'failed'}). [s3/unreachable]`,
    );
  }

  if (res.statusCode >= 200 && res.statusCode < 300) {
    return res.body;
  }

  const { code, msg } = parseS3XmlError(res.statusCode, res.body.toString('utf8'));
  if (res.statusCode === 404 || code === 'NoSuchKey') {
    throw new Error('Attachment object not found in Altare U3 storage (HTTP 404). [s3/object-not-found]');
  }
  if (res.statusCode === 403 || res.statusCode === 401 || code === 'AccessDenied') {
    throw new Error(
      `Altare U3 rejected the request (${code}, HTTP ${res.statusCode}: ${msg}). [s3/auth-or-permission-failed]`,
    );
  }
  throw new Error(`Altare U3 ${method} failed (${code}, HTTP ${res.statusCode}: ${msg}).`);
}

function registerDesktopS3Handlers(app, ipcMain, safeStorageArg) {
  const safeStorage =
    safeStorageArg !== undefined
      ? safeStorageArg
      : (() => {
          try {
            return require('electron').safeStorage;
          } catch {
            return null;
          }
        })();

  ipcMain.handle('bc:s3:get-status', () => getDesktopS3Status(app, safeStorage));

  ipcMain.handle('bc:s3:test-connection', async (_event, candidate) => {
    if (candidate && (candidate.accessKeyId || candidate.secretAccessKey)) {
      const accessKeyId = cleanVal(candidate.accessKeyId).replace(/\s+/g, '');
      const secretAccessKey = cleanVal(candidate.secretAccessKey).replace(/\s+/g, '');
      if (!accessKeyId || !secretAccessKey) {
        return {
          ok: false,
          httpStatus: 0,
          code: 'desktop/invalid-input',
          message: 'Enter both Access Key ID and Secret Access Key before testing.',
        };
      }
      return testS3ConnectionWithConfig(buildConfigObject(accessKeyId, secretAccessKey, 'candidate'));
    }

    const cfg = await tryGetDesktopS3Config(app, safeStorage);
    if (!cfg) {
      return {
        ok: false,
        httpStatus: 0,
        code: 'desktop/s3-not-configured',
        message: 'No Altare U3 credentials are saved on this Windows device yet.',
      };
    }
    return testS3ConnectionWithConfig(cfg);
  });

  ipcMain.handle('bc:s3:save-credentials', (_event, payload) =>
    saveCredentials(app, safeStorage, payload),
  );

  ipcMain.handle('bc:s3:clear-credentials', () => clearCredentials(app, safeStorage));

  ipcMain.handle('bc:s3:upload', async (event, payload) => {
    const cfg = await readDesktopS3Config(app, safeStorage);
    return uploadDirect(cfg, payload, (bytesTransferred, totalBytes) => {
      try {
        event.sender.send('bc:s3:upload-progress', {
          uploadId: payload.uploadId,
          bytesTransferred,
          totalBytes,
        });
      } catch {
        // ignore closed window
      }
    });
  });

  ipcMain.handle('bc:s3:upload-cancel', (_event, uploadId) => {
    const cancelFn = activeUploads.get(uploadId);
    if (cancelFn) {
      cancelFn();
      return true;
    }
    return false;
  });

  ipcMain.handle('bc:s3:presign-download', async (_event, storageKey) => {
    const cfg = await readDesktopS3Config(app, safeStorage);
    const key = validateSafeKey(storageKey);
    return createPresignedGetUrl(cfg, key, 120);
  });

  ipcMain.handle('bc:s3:download', async (_event, storageKey) => {
    const cfg = await readDesktopS3Config(app, safeStorage);
    const data = await sendSignedRequest(cfg, 'GET', storageKey);
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  });

  ipcMain.handle('bc:s3:delete', async (_event, storageKey) => {
    const cfg = await readDesktopS3Config(app, safeStorage);
    await sendSignedRequest(cfg, 'DELETE', storageKey);
    return true;
  });
}

module.exports = {
  registerDesktopS3Handlers,
};
