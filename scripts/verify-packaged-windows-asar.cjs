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

  // Dynamically resolve actual JS and CSS bundle paths from packaged dist/index.html inside app.asar
  let indexHtmlText = '';
  try {
    indexHtmlText = asar.extractFile(asarPath, 'dist/index.html').toString('utf8');
  } catch (err) {
    assert.fail(`[app.asar] Failed to extract dist/index.html: ${err.message}`);
  }

  const scriptSrcMatches = Array.from(indexHtmlText.matchAll(/src=["']([^"']+\.js)["']/g)).map((m) => m[1]);
  assert.ok(scriptSrcMatches.length >= 1, '[app.asar] No <script src="..."> tags found in packaged dist/index.html');

  const resolvedJsEntries = scriptSrcMatches.map((srcPath) => {
    const cleanSrc = srcPath.replace(/^\.\//, '').replace(/^[\\/]+/, '');
    const candidate = cleanSrc.startsWith('dist/') ? cleanSrc : `dist/${cleanSrc}`;
    const normalized = candidate.replace(/\\/g, '/');
    assert.equal(
      entries.includes(normalized),
      true,
      `[app.asar] Packaged script asset "${normalized}" referenced in index.html was not found in app.asar entries.`,
    );
    return normalized;
  });

  const combinedAsarJs = resolvedJsEntries
    .map((entry) => {
      try {
        const buf = asar.extractFile(asarPath, entry);
        assert.ok(buf && buf.length > 0, `Packaged JS file ${entry} is empty.`);
        return buf.toString('utf8');
      } catch (err) {
        assert.fail(`Failed to extract packaged JS asset ${entry}: ${err.message}`);
      }
    })
    .join('\n');

  assertBundleContents(combinedAsarJs, 'app.asar');

  const mainInAsar = asar.extractFile(asarPath, 'electron/main.cjs').toString('utf8');
  const s3InAsar = asar.extractFile(asarPath, 'electron/s3Desktop.cjs').toString('utf8');
  assert.equal(mainInAsar.includes('safeStorage'), true, '[app.asar] electron/main.cjs missing safeStorage');
  assert.equal(s3InAsar.includes('safeStorage.encryptString'), true, '[app.asar] electron/s3Desktop.cjs missing safeStorage.encryptString');
  assert.equal(s3InAsar.includes('altare-s3.json'), false, '[app.asar] electron/s3Desktop.cjs contains plaintext JSON reference');

  console.log(`PASS: Verified packaged app.asar (${entries.length} entries, resolved scripts: ${resolvedJsEntries.join(', ')}) for both NSIS & Portable Windows builds.`);
}

verifyDistAndElectronSource();
if (!distOnly) {
  verifyPackagedAsar();
}
