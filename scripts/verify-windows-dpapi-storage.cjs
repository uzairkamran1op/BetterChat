const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, safeStorage } = require('electron');

if (process.platform !== 'win32' && !process.argv.includes('--allow-non-win')) {
  console.error('Refusing to run Windows DPAPI verification on non-Windows platform:', process.platform);
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-win-dpapi-verify-'));
app.setPath('userData', tmpDir);

async function safeRemoveDir(dirPath, maxAttempts = 10, delayMs = 200) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (fs.existsSync(dirPath)) {
        fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      }
      return;
    } catch (err) {
      if (attempt === maxAttempts) {
        console.warn(`[Cleanup Warning] Non-fatal: temporary directory ${dirPath} could not be completely removed (${err.message}).`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function runVerification() {
  const prevEndpoint = process.env.ALTARE_S3_ENDPOINT;
  const prevAk = process.env.ALTARE_S3_ACCESS_KEY_ID;
  const prevSk = process.env.ALTARE_S3_SECRET_ACCESS_KEY;
  delete process.env.ALTARE_S3_ACCESS_KEY_ID;
  delete process.env.ALTARE_S3_SECRET_ACCESS_KEY;

  const objects = new Map();
  let rejectAuth = false;
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1');
    const authHeader = String(req.headers.authorization || '');
    const isPresigned = parsed.searchParams.has('X-Amz-Signature');

    if (!authHeader.startsWith('AWS4-HMAC-SHA256 ') && !isPresigned) {
      res.writeHead(403, { 'Content-Type': 'application/xml' });
      res.end('<Error><Code>AccessDenied</Code><Message>Missing SigV4 auth</Message></Error>');
      return;
    }
    if (rejectAuth) {
      res.writeHead(403, { 'Content-Type': 'application/xml' });
      res.end('<Error><Code>AccessDenied</Code><Message>Simulated invalid credentials</Message></Error>');
      return;
    }
    if (parsed.pathname === '/betterchat-attachments') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(
        req.method === 'HEAD'
          ? ''
          : '<ListBucketResult><Name>betterchat-attachments</Name></ListBucketResult>',
      );
      return;
    }
    const key = parsed.pathname.replace(/^\/betterchat-attachments\//, '');
    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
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
        res.end('<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>');
        return;
      }
      res.writeHead(200);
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

  let exitCode = 1;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    process.env.ALTARE_S3_ENDPOINT = `http://127.0.0.1:${port}`;

    // 1. Assert Windows DPAPI safeStorage is actually available
    const encryptionAvailable =
      typeof safeStorage.isAsyncEncryptionAvailable === 'function'
        ? await safeStorage.isAsyncEncryptionAvailable()
        : safeStorage.isEncryptionAvailable();
    assert.equal(
      encryptionAvailable,
      true,
      'Electron safeStorage encryption returned false on Windows!',
    );

    const dpapiProbe = 'BetterChat-DPAPI-Probe-String';
    const dpapiCiphertext =
      typeof safeStorage.encryptStringAsync === 'function'
        ? await safeStorage.encryptStringAsync(dpapiProbe)
        : safeStorage.encryptString(dpapiProbe);
    assert.equal(Buffer.isBuffer(dpapiCiphertext), true);
    assert.equal(dpapiCiphertext.includes(Buffer.from(dpapiProbe)), false);

    let decryptedProbe;
    if (typeof safeStorage.decryptStringAsync === 'function') {
      const decRes = await safeStorage.decryptStringAsync(dpapiCiphertext);
      decryptedProbe = decRes && typeof decRes === 'object' && 'result' in decRes ? decRes.result : String(decRes);
    } else {
      decryptedProbe = safeStorage.decryptString(dpapiCiphertext);
    }
    assert.equal(decryptedProbe, dpapiProbe);
    console.log('PASS [Windows DPAPI]: safeStorage encryption/decryption verified.');

    // 2. Register real s3Desktop handlers and reject unvalidated keys
    const s3ModulePath = path.resolve(__dirname, '../electron/s3Desktop.cjs');
    const handlers1 = new Map();
    const ipcMock1 = { handle: (ch, fn) => handlers1.set(ch, fn) };
    require(s3ModulePath).registerDesktopS3Handlers(app, ipcMock1, safeStorage);

    rejectAuth = true;
    const rejectedSave = await handlers1.get('bc:s3:save-credentials')(null, {
      accessKeyId: 'INVALID_ACCESS_KEY_DPAPI_TEST',
      secretAccessKey: 'INVALID_SECRET_KEY_DPAPI_TEST',
    });
    assert.equal(rejectedSave.ok, false);
    assert.equal(rejectedSave.connection.code, 's3/auth-or-permission-failed');
    assert.equal(fs.existsSync(path.join(tmpDir, 'altare-s3-vault.bin')), false);

    // 3. Save valid synthetic credentials encrypted via real Windows DPAPI
    rejectAuth = false;
    const testAccessKey = 'ALTARE_DPAPI_VERIFY_ACCESS_KEY';
    const testSecretKey = 'ALTARE_DPAPI_VERIFY_SECRET_KEY_XYZ';
    const saved = await handlers1.get('bc:s3:save-credentials')(null, {
      accessKeyId: testAccessKey,
      secretAccessKey: testSecretKey,
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.status.configured, true);
    assert.equal(saved.status.source, 'safeStorage');
    assert.equal('accessKeyId' in saved.status, false);
    assert.equal('secretAccessKey' in saved.status, false);

    const vaultPath = path.join(tmpDir, 'altare-s3-vault.bin');
    assert.equal(fs.existsSync(vaultPath), true, 'Encrypted altare-s3-vault.bin missing on Windows userData.');
    assert.equal(fs.existsSync(path.join(tmpDir, 'altare-s3.json')), false, 'Plaintext altare-s3.json must never exist.');

    const rawVault = fs.readFileSync(vaultPath);
    assert.equal(rawVault.includes(Buffer.from(testAccessKey)), false, 'Plaintext Access Key found in vault!');
    assert.equal(rawVault.includes(Buffer.from(testSecretKey)), false, 'Plaintext Secret Key found in vault!');
    assert.equal(rawVault.includes(Buffer.from('accessKeyId')), false, 'Plaintext JSON field found in vault!');
    console.log('PASS [Vault Security]: Windows DPAPI altare-s3-vault.bin contains zero plaintext credentials.');

    // 4. Simulate cold restart: wipe module cache and re-initialize s3Desktop from encrypted vault on disk
    delete require.cache[s3ModulePath];
    const handlers2 = new Map();
    const ipcMock2 = { handle: (ch, fn) => handlers2.set(ch, fn) };
    require(s3ModulePath).registerDesktopS3Handlers(app, ipcMock2, safeStorage);

    const coldStatus = await handlers2.get('bc:s3:get-status')();
    assert.equal(coldStatus.configured, true);
    assert.equal(coldStatus.source, 'safeStorage');
    assert.equal(coldStatus.encryptionAvailable, true);
    assert.equal('accessKeyId' in coldStatus, false);
    assert.equal('secretAccessKey' in coldStatus, false);

    const coldConn = await handlers2.get('bc:s3:test-connection')();
    assert.equal(coldConn.ok, true);
    assert.equal(coldConn.code, 's3/ok');
    console.log('PASS [Cold Start S3 Init]: Initialized S3 client cleanly from Windows DPAPI vault.');

    // 5. Verify E2EE AES-256-GCM attachment upload, presigned URL, download, decrypt, and delete
    const aesKey = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const originalData = Buffer.from('BetterChat Windows Production DPAPI + E2EE Verification Bytes');
    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    const encryptedData = Buffer.concat([cipher.update(originalData), cipher.final(), cipher.getAuthTag()]);

    const fakeEvent = { sender: { send: () => {} } };
    const storageKey = 'dm/winProdCheck/user1/attachment.enc';
    const upRes = await handlers2.get('bc:s3:upload')(fakeEvent, {
      uploadId: 'dpapi-up-1',
      storageKey,
      bytes: new Uint8Array(encryptedData),
      contentType: 'application/octet-stream',
    });
    assert.equal(upRes.storageKey, storageKey);

    const presigned = await handlers2.get('bc:s3:presign-download')(null, storageKey);
    assert.equal(presigned.includes('X-Amz-Signature='), true);

    const dlBytes = Buffer.from(await handlers2.get('bc:s3:download')(null, storageKey));
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
    decipher.setAuthTag(dlBytes.subarray(dlBytes.length - 16));
    const decryptedData = Buffer.concat([decipher.update(dlBytes.subarray(0, dlBytes.length - 16)), decipher.final()]);
    assert.equal(decryptedData.equals(originalData), true);

    await handlers2.get('bc:s3:delete')(null, storageKey);
    const cleared = await handlers2.get('bc:s3:clear-credentials')();
    assert.equal(cleared.configured, false);
    assert.equal(fs.existsSync(vaultPath), false);
    console.log('PASS [E2EE Round-Trip]: Encrypted upload, presign, download, decrypt, and cleanup verified.');

    exitCode = 0;
  } catch (err) {
    console.error('FAIL [Windows DPAPI Verification]:', err);
    exitCode = 1;
  } finally {
    try {
      await new Promise((resolve) => server.close(() => resolve()));
    } catch {
      // server already closed
    }
    if (prevEndpoint !== undefined) process.env.ALTARE_S3_ENDPOINT = prevEndpoint;
    else delete process.env.ALTARE_S3_ENDPOINT;
    if (prevAk !== undefined) process.env.ALTARE_S3_ACCESS_KEY_ID = prevAk;
    if (prevSk !== undefined) process.env.ALTARE_S3_SECRET_ACCESS_KEY = prevSk;

    await new Promise((resolve) => setTimeout(resolve, 150));
    await safeRemoveDir(tmpDir);
    app.exit(exitCode);
  }
}

app.whenReady().then(async () => {
  try {
    await runVerification();
  } catch (fatal) {
    console.error('Fatal unhandled error in DPAPI verification:', fatal);
    app.exit(1);
  }
});
