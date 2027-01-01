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

function extractFileSafe(asar, asarPath, entryPath) {
  const clean = entryPath.replace(/^[\\/]+/, '');
  const variations = [
    clean.replace(/\//g, path.sep), // native platform separator (e.g. dist\assets\... on Windows)
    clean, // posix format (dist/assets/...)
    clean.replace(/\\/g, '/'),
    clean.replace(/\//g, '\\'),
    `/${clean.replace(/\\/g, '/')}`,
  ];

  for (const v of variations) {
    try {
      const buf = asar.extractFile(asarPath, v);
      if (buf && buf.length > 0) return buf;
    } catch {
      // try next variation
    }
  }

  // Cross-platform fallback: traverse ASAR filesystem header directly
  try {
    const asarDir = path.dirname(require.resolve('@electron/asar', { paths: [rootDir] }));
    const disk = require(path.join(asarDir, 'disk.js'));
    const fsObj = disk.readFilesystemSync(asarPath);
    const segments = clean.split(/[\\/]+/).filter(Boolean);
    let curr = fsObj.header;
    for (let i = 0; i < segments.length - 1; i++) {
      if (!curr.files || !curr.files[segments[i]]) {
        curr = null;
        break;
      }
      curr = curr.files[segments[i]];
    }
    const fileName = segments[segments.length - 1];
    if (curr && curr.files && curr.files[fileName]) {
      const fileInfo = curr.files[fileName];
      return disk.readFileSync(fsObj, clean, fileInfo);
    }
  } catch (headerErr) {
    // continue to assert fail
  }

  assert.fail(`[app.asar] "${entryPath}" was not found in archive.`);
}

function resolvePackagedAsarPath() {
  const candidates = [
    path.join(rootDir, 'release', 'win-unpacked', 'resources', 'app.asar'),
    path.join(rootDir, 'release', 'linux-unpacked', 'resources', 'app.asar'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return path.join(rootDir, 'release', 'win-unpacked', 'resources', 'app.asar');
}

function verifyPackagedAsar() {
  const asar = resolveAsarModule();
  const asarPath = resolvePackagedAsarPath();
  assert.equal(fs.existsSync(asarPath), true, `Missing packaged app.asar at ${asarPath}`);

  const entries = asar.listPackage(asarPath).map((p) => p.replace(/^[\\/]+/, '').replace(/\\/g, '/'));
  
  // Diagnostic listing of archive entries
  console.log(`[Diagnostic] Total entries in app.asar: ${entries.length} (at ${path.relative(rootDir, asarPath)})`);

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
      `[app.asar] Missing required packaged entry: ${reqEntry}. Available entries matching dist/ or electron/: ${entries.filter(e => e.startsWith('dist/') || e.startsWith('electron/')).join(', ')}`,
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

  // Locate HTML entry point dynamically (supporting dist/index.html or root index.html)
  const htmlCandidates = ['dist/index.html', 'index.html'];
  let htmlEntryPath = '';
  let indexHtmlText = '';

  for (const candidate of htmlCandidates) {
    if (entries.includes(candidate)) {
      htmlEntryPath = candidate;
      try {
        indexHtmlText = extractFileSafe(asar, asarPath, candidate).toString('utf8');
        break;
      } catch (err) {
        console.warn(`[Diagnostic] Failed to extract ${candidate}: ${err.message}`);
      }
    }
  }

  assert.ok(
    htmlEntryPath && indexHtmlText,
    `[app.asar] Could not locate or extract HTML entry point (dist/index.html or index.html) in app.asar. Available HTML/dist entries: ${entries.filter(e => e.endsWith('.html') || e.startsWith('dist/')).join(', ')}`,
  );

  console.log(`[Diagnostic] Renderer HTML entry point located at: ${htmlEntryPath}`);

  // 1. Dynamically resolve script references from HTML
  const scriptSrcMatches = Array.from(indexHtmlText.matchAll(/src=["']([^"']+\.js)["']/g)).map((m) => m[1]);
  
  if (scriptSrcMatches.length === 0) {
    // Fallback: discover any .js files inside dist/assets/ or root if HTML regex missed them
    console.log('[Diagnostic] No script src found via HTML regex; scanning archive for all packaged JS assets.');
    const allJsEntries = entries.filter((e) => e.endsWith('.js') && (e.startsWith('dist/') || e.includes('assets/')));
    scriptSrcMatches.push(...allJsEntries);
  }

  assert.ok(
    scriptSrcMatches.length >= 1,
    `[app.asar] No JavaScript assets discovered in ${htmlEntryPath} or app.asar. Entries: ${entries.join(', ')}`,
  );

  const resolvedJsEntries = scriptSrcMatches.map((srcPath) => {
    const cleanSrc = srcPath.replace(/^\.\//, '').replace(/^[\\/]+/, '');
    const htmlDir = path.dirname(htmlEntryPath);
    
    // Test multiple possible resolution paths inside the asar archive
    const possiblePaths = [
      cleanSrc,
      path.posix.join(htmlDir, cleanSrc),
      cleanSrc.startsWith('dist/') ? cleanSrc : `dist/${cleanSrc}`,
      `dist/assets/${path.basename(cleanSrc)}`,
    ];

    let foundPath = '';
    for (const p of possiblePaths) {
      const normalized = p.replace(/\\/g, '/');
      if (entries.includes(normalized)) {
        foundPath = normalized;
        break;
      }
    }

    if (!foundPath) {
      assert.fail(
        `[app.asar] Packaged script asset reference "${srcPath}" could not be resolved in archive entries. Tried: ${possiblePaths.join(', ')}. Available entries: ${entries.filter(e => e.endsWith('.js')).join(', ')}`,
      );
    }
    return foundPath;
  });

  console.log(`[Diagnostic] Successfully resolved JavaScript asset paths: ${resolvedJsEntries.join(', ')}`);

  // 2. Dynamically resolve and verify stylesheet references from HTML
  const linkMatches = Array.from(indexHtmlText.matchAll(/<link\b[^>]*>/gi)).map((m) => m[0]);
  const cssHrefs = [];
  for (const tag of linkMatches) {
    if (/rel=["']stylesheet["']/i.test(tag)) {
      const hrefMatch = tag.match(/href=["']([^"']+\.css)["']/i);
      if (hrefMatch) {
        cssHrefs.push(hrefMatch[1]);
      }
    }
  }

  for (const cssRef of cssHrefs) {
    const cleanCss = cssRef.replace(/^\.\//, '').replace(/^[\\/]+/, '');
    const possibleCssPaths = [
      cleanCss,
      path.posix.join(path.dirname(htmlEntryPath), cleanCss),
      cleanCss.startsWith('dist/') ? cleanCss : `dist/${cleanCss}`,
      `dist/assets/${path.basename(cleanCss)}`,
    ];
    let foundCss = '';
    for (const p of possibleCssPaths) {
      const norm = p.replace(/\\/g, '/');
      if (entries.includes(norm)) {
        foundCss = norm;
        break;
      }
    }
    assert.ok(foundCss, `[app.asar] Packaged stylesheet reference "${cssRef}" could not be resolved in archive entries.`);
    const cssBuf = extractFileSafe(asar, asarPath, foundCss);
    assert.ok(cssBuf && cssBuf.length > 0, `[app.asar] Packaged CSS file "${foundCss}" is empty.`);
    console.log(`[Diagnostic] Verified packaged stylesheet: ${foundCss} (${cssBuf.length} bytes)`);
  }

  const combinedAsarJs = resolvedJsEntries
    .map((entry) => {
      try {
        const buf = extractFileSafe(asar, asarPath, entry);
        assert.ok(buf && buf.length > 0, `Packaged JS file ${entry} is empty.`);
        return buf.toString('utf8');
      } catch (err) {
        assert.fail(`Failed to extract packaged JS asset ${entry}: ${err.message}`);
      }
    })
    .join('\n');

  assertBundleContents(combinedAsarJs, 'app.asar');

  const mainInAsar = extractFileSafe(asar, asarPath, 'electron/main.cjs').toString('utf8');
  const s3InAsar = extractFileSafe(asar, asarPath, 'electron/s3Desktop.cjs').toString('utf8');
  assert.equal(mainInAsar.includes('safeStorage'), true, '[app.asar] electron/main.cjs missing safeStorage');
  assert.equal(
    s3InAsar.includes('safeStorage.encryptString') || s3InAsar.includes('safeStorageEncrypt'),
    true,
    '[app.asar] electron/s3Desktop.cjs missing safeStorage encryption',
  );
  assert.equal(s3InAsar.includes('altare-s3.json'), false, '[app.asar] electron/s3Desktop.cjs contains plaintext JSON reference');

  console.log(`PASS: Verified packaged app.asar (${entries.length} entries, HTML: ${htmlEntryPath}, Scripts: ${resolvedJsEntries.join(', ')}) for both NSIS & Portable Windows builds.`);
}

verifyDistAndElectronSource();
if (!distOnly) {
  verifyPackagedAsar();
}
