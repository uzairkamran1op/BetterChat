const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const distOnly = process.argv.includes('--dist-only');
const rootDir = path.resolve(__dirname, '..');

function findJsFilesInDir(dirPath) {
  const out = [];
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...findJsFilesInDir(full));
    } else if (entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

function assertBundleContents(rendererBundleText, sourceLabel) {
  const requiredMarkers = [
    'Windows Attachment Storage Setup',
    'Verify & Save Locally',
    'Windows Attachment Storage (Altare U3)',
    'Encrypted (Windows DPAPI)',
    'altare-key:',
    'AES-GCM',
  ];

  for (const marker of requiredMarkers) {
    assert.equal(
      rendererBundleText.includes(marker),
      true,
      `[${sourceLabel}] Packaged renderer bundle is missing expected feature marker: "${marker}"`,
    );
  }

  const forbiddenSecrets = [
    'ALTARE_S3_ACCESS_KEY_ID',
    'ALTARE_S3_SECRET_ACCESS_KEY',
    'altare-s3.json',
    'VITE_API_BASE_URL',
  ];

  for (const forbidden of forbiddenSecrets) {
    assert.equal(
      rendererBundleText.includes(forbidden),
      false,
      `[${sourceLabel}] Forbidden secret or obsolete identifier found in renderer bundle: "${forbidden}"`,
    );
  }
}

function verifyDistAndElectronSource() {
  const distDir = path.join(rootDir, 'dist');
  assert.equal(fs.existsSync(path.join(distDir, 'index.html')), true, 'Missing dist/index.html');
  const jsFiles = findJsFilesInDir(path.join(distDir, 'assets'));
  assert.ok(jsFiles.length >= 1, 'Expected at least one JS asset in dist/assets');
  const combinedJs = jsFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  assertBundleContents(combinedJs, 'dist/assets');

  for (const rel of [
    'electron/main.cjs',
    'electron/preload.cjs',
    'electron/s3Desktop.cjs',
    'electron/updater.cjs',
    'electron/desktopSmoke.cjs',
    'build/icon.ico',
    'firebase-applet-config.json',
  ]) {
    const full = path.join(rootDir, rel);
    assert.equal(fs.existsSync(full), true, `Missing required packaging file: ${rel}`);
  }

  const s3DesktopCode = fs.readFileSync(path.join(rootDir, 'electron/s3Desktop.cjs'), 'utf8');
  assert.equal(s3DesktopCode.includes('safeStorage'), true, 'electron/s3Desktop.cjs must use safeStorage');
  assert.equal(s3DesktopCode.includes('altare-s3.json'), false, 'electron/s3Desktop.cjs must not reference plaintext altare-s3.json');

  console.log('PASS: Verified Electron renderer bundle (Setup Modal + Settings->Security + E2EE) and zero embedded S3 secrets.');
}

function resolveAsarModule() {
  const candidates = [
    rootDir,
    path.join(rootDir, 'node_modules', 'electron-builder', 'node_modules'),
    path.join(rootDir, 'node_modules', 'app-builder-lib', 'node_modules'),
  ];
  const resolved = require.resolve('@electron/asar', { paths: candidates });
  return require(resolved);
}

function verifyPackagedAsar() {
  const asar = resolveAsarModule();
  const asarPath = path.join(rootDir, 'release', 'win-unpacked', 'resources', 'app.asar');
  assert.equal(fs.existsSync(asarPath), true, `Missing packaged app.asar at ${asarPath}`);

  const entries = asar.listPackage(asarPath).map((p) => p.replace(/^[\\/]+/, '').replace(/\\/g, '/'));
  const requiredEntries = [
    'dist/index.html',
    'electron/main.cjs',
    'electron/preload.cjs',
    'electron/s3Desktop.cjs',
    'electron/updater.cjs',
    'electron/desktopSmoke.cjs',
    'build/icon.ico',
    'firebase-applet-config.json',
    'package.json',
  ];

  for (const reqEntry of requiredEntries) {
    assert.equal(
      entries.includes(reqEntry),
      true,
      `[app.asar] Missing required packaged entry: ${reqEntry}`,
    );
  }

  const forbiddenPrefixes = [
    'server.ts',
    'server.js',
    'server/',
    'scripts/',
    '.env',
    'node_modules/@aws-sdk/',
    'node_modules/express/',
  ];
  for (const entry of entries) {
    for (const bad of forbiddenPrefixes) {
      assert.equal(
        entry === bad || entry.startsWith(bad),
        false,
        `[app.asar] Unexpected non-desktop or server entry packaged into app.asar: ${entry}`,
      );
    }
  }

  const jsEntries = entries.filter((e) => e.startsWith('dist/assets/') && e.endsWith('.js'));
  assert.ok(jsEntries.length >= 1, '[app.asar] No renderer JS bundle found inside app.asar');

  const combinedAsarJs = jsEntries
    .map((entry) => asar.extractFile(asarPath, entry).toString('utf8'))
    .join('\n');
  assertBundleContents(combinedAsarJs, 'app.asar');

  const mainInAsar = asar.extractFile(asarPath, 'electron/main.cjs').toString('utf8');
  const s3InAsar = asar.extractFile(asarPath, 'electron/s3Desktop.cjs').toString('utf8');
  assert.equal(mainInAsar.includes('safeStorage'), true, '[app.asar] electron/main.cjs missing safeStorage');
  assert.equal(s3InAsar.includes('safeStorage.encryptString'), true, '[app.asar] electron/s3Desktop.cjs missing safeStorage.encryptString');
  assert.equal(s3InAsar.includes('altare-s3.json'), false, '[app.asar] electron/s3Desktop.cjs contains plaintext JSON reference');

  console.log(`PASS: Verified packaged app.asar (${entries.length} entries) for both NSIS & Portable Windows builds.`);
}

verifyDistAndElectronSource();
if (!distOnly) {
  verifyPackagedAsar();
}
