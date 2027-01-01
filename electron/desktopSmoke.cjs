const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

function createLoopbackS3Server() {
  const objects = new Map();
  const requests = [];

  const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const authHeader = String(req.headers.authorization || '');
    const isPresigned = parsedUrl.searchParams.has('X-Amz-Signature');
    requests.push({ method: req.method, path: parsedUrl.pathname, isPresigned });

    if (!authHeader.startsWith('AWS4-HMAC-SHA256 ') && !isPresigned) {
      res.writeHead(403, { 'Content-Type': 'application/xml' });
      res.end('<Error><Code>AccessDenied</Code><Message>Missing AWS SigV4 signature</Message></Error>');
      return;
    }

    if (parsedUrl.pathname === '/betterchat-attachments') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(
        req.method === 'HEAD'
          ? ''
          : '<ListBucketResult><Name>betterchat-attachments</Name></ListBucketResult>',
      );
      return;
    }

    const key = parsedUrl.pathname.replace(/^\/betterchat-attachments\//, '');
    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        objects.set(key, Buffer.concat(chunks));
        res.writeHead(200);
        res.end();
      });
      return;
    }

    if (req.method === 'GET') {
      const buf = objects.get(key);
      if (!buf) {
        res.writeHead(404, { 'Content-Type': 'application/xml' });
        res.end('<Error><Code>NoSuchKey</Code><Message>Object not found</Message></Error>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(buf);
      return;
    }

    if (req.method === 'DELETE') {
      objects.delete(key);
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(405);
    res.end();
  });

  return {
    requests,
    start: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : 0);
        });
      }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function runDesktopSmokeCheck({ app, BrowserWindow, safeStorage, smokeOutPath, smokeUserDataDir }) {
  const timer = setTimeout(() => {
    console.error('Timed out during BetterChat desktop smoke verification.');
    app.exit(2);
  }, 45000);

  const mockS3 = createLoopbackS3Server();
  const prevEndpoint = process.env.ALTARE_S3_ENDPOINT;
  const prevAccess = process.env.ALTARE_S3_ACCESS_KEY_ID;
  const prevSecret = process.env.ALTARE_S3_SECRET_ACCESS_KEY;

  delete process.env.ALTARE_S3_ACCESS_KEY_ID;
  delete process.env.ALTARE_S3_SECRET_ACCESS_KEY;

  let win = null;
  try {
    const port = await mockS3.start();
    process.env.ALTARE_S3_ENDPOINT = `http://127.0.0.1:${port}`;

    win = new BrowserWindow({
      show: false,
      width: 1024,
      height: 768,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    await win.loadFile(path.join(__dirname, '../dist/index.html'));

    const syntheticAk = 'SMOKE_TEST_KEY_ID_VALUE';
    const syntheticSk = 'SMOKE_TEST_SECRET_VALUE_987654321';

    const rendererResult = await win.webContents.executeJavaScript(`
      (async () => {
        const storage = window.betterchatDesktop && window.betterchatDesktop.storage;
        if (!storage) throw new Error('betterchatDesktop.storage bridge is missing from preload.');
        for (const fn of ['getStatus', 'testConnection', 'saveCredentials', 'clearCredentials', 'upload', 'cancelUpload', 'presignDownload', 'downloadBytes', 'deleteObject', 'onUploadProgress']) {
          if (typeof storage[fn] !== 'function') {
            throw new Error('Missing bridge method: ' + fn);
          }
        }

        const initialStatus = await storage.getStatus();
        if (!initialStatus.encryptionAvailable) {
          throw new Error('Electron safeStorage encryption is unavailable on this OS session.');
        }
        if (initialStatus.configured) {
          throw new Error('Expected clean initial vault state in isolated smoke userData.');
        }

        const saved = await storage.saveCredentials({
          accessKeyId: ${JSON.stringify(syntheticAk)},
          secretAccessKey: ${JSON.stringify(syntheticSk)},
        });
        if (!saved.ok || !saved.connection || !saved.connection.ok) {
          throw new Error('saveCredentials failed: ' + JSON.stringify(saved));
        }
        if (saved.status.source !== 'safeStorage') {
          throw new Error('Expected credential source safeStorage, got: ' + saved.status.source);
        }
        if ('accessKeyId' in saved.status || 'secretAccessKey' in saved.status) {
          throw new Error('Secret fields leaked in getStatus response.');
        }

        const retest = await storage.testConnection();
        if (!retest.ok || retest.code !== 's3/ok') {
          throw new Error('Stored safeStorage testConnection failed: ' + JSON.stringify(retest));
        }

        // AES-256-GCM E2EE round-trip inside packaged Chromium renderer + Node s3Desktop IPC
        const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const plaintext = new TextEncoder().encode('BetterChat Windows Packaged E2EE Smoke Payload');
        const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext));

        const storageKey = 'dm/smokeConv/smokeUser/smoke.enc';
        const uploadRes = await storage.upload({
          uploadId: 'smoke-up-1',
          storageKey,
          bytes: ciphertext,
          contentType: 'application/octet-stream',
        });
        if (uploadRes.storageKey !== storageKey || uploadRes.size !== ciphertext.byteLength) {
          throw new Error('Unexpected upload result: ' + JSON.stringify(uploadRes));
        }

        const presignedUrl = await storage.presignDownload(storageKey);
        if (!presignedUrl.includes('X-Amz-Signature=')) {
          throw new Error('Invalid presigned download URL returned.');
        }

        const downloadedBytes = await storage.downloadBytes(storageKey);
        const decryptedBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, downloadedBytes);
        const decodedText = new TextDecoder().decode(decryptedBuf);
        if (decodedText !== 'BetterChat Windows Packaged E2EE Smoke Payload') {
          throw new Error('E2EE decrypted payload mismatch: ' + decodedText);
        }

        const deleted = await storage.deleteObject(storageKey);
        if (!deleted) throw new Error('deleteObject returned false.');

        return {
          bridgeOk: true,
          encryptionAvailable: initialStatus.encryptionAvailable,
          savedSource: saved.status.source,
          retestCode: retest.code,
          e2eeRoundtripOk: true,
          presignedOk: true,
        };
      })()
    `);

    const vaultPath = path.join(smokeUserDataDir, 'altare-s3-vault.bin');
    const legacyJsonPath = path.join(smokeUserDataDir, 'altare-s3.json');
    assert.equal(fs.existsSync(vaultPath), true, 'Expected encrypted altare-s3-vault.bin on disk.');
    assert.equal(fs.existsSync(legacyJsonPath), false, 'Plaintext altare-s3.json must never exist.');

    const vaultBytes = fs.readFileSync(vaultPath);
    assert.equal(vaultBytes.length > 0, true, 'Vault file must not be empty.');
    assert.equal(vaultBytes.includes(Buffer.from(syntheticAk)), false, 'Vault contained plaintext Access Key ID.');
    assert.equal(vaultBytes.includes(Buffer.from(syntheticSk)), false, 'Vault contained plaintext Secret Access Key.');
    assert.equal(vaultBytes.includes(Buffer.from('"accessKeyId"')), false, 'Vault contained plaintext JSON field names.');

    const cleared = await win.webContents.executeJavaScript('window.betterchatDesktop.storage.clearCredentials()');
    assert.equal(cleared.configured, false);
    assert.equal(fs.existsSync(vaultPath), false, 'Vault file must be removed after clearCredentials.');

    const report = {
      ok: true,
      platform: process.platform,
      arch: process.arch,
      isPackaged: app.isPackaged,
      isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE),
      safeStorageAvailable: safeStorage.isEncryptionAvailable(),
      vaultContainsPlaintext: false,
      s3ClientInitFromEncryptedVaultOk: rendererResult.retestCode === 's3/ok',
      e2eeRoundtripOk: rendererResult.e2eeRoundtripOk,
      presignedOk: rendererResult.presignedOk,
      sigv4RequestsObserved: mockS3.requests.length,
    };

    const outDir = path.dirname(path.resolve(smokeOutPath));
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.resolve(smokeOutPath), JSON.stringify(report, null, 2), 'utf8');
    clearTimeout(timer);
    if (win && !win.isDestroyed()) win.close();
    await mockS3.close();
    app.exit(0);
  } catch (err) {
    clearTimeout(timer);
    const outDir = path.dirname(path.resolve(smokeOutPath));
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.resolve(smokeOutPath),
      JSON.stringify(
        {
          ok: false,
          platform: process.platform,
          isPackaged: app.isPackaged,
          isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE),
          error: err instanceof Error ? err.stack || err.message : String(err),
        },
        null,
        2,
      ),
      'utf8',
    );
    if (win && !win.isDestroyed()) win.close();
    await mockS3.close().catch(() => {});
    app.exit(1);
  } finally {
    if (prevEndpoint !== undefined) process.env.ALTARE_S3_ENDPOINT = prevEndpoint;
    else delete process.env.ALTARE_S3_ENDPOINT;
    if (prevAccess !== undefined) process.env.ALTARE_S3_ACCESS_KEY_ID = prevAccess;
    if (prevSecret !== undefined) process.env.ALTARE_S3_SECRET_ACCESS_KEY = prevSecret;
    try {
      fs.rmSync(smokeUserDataDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup lock
    }
  }
}

module.exports = {
  runDesktopSmokeCheck,
};
