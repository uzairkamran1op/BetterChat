const { app, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const REPO_OWNER = 'uzairkamran1op';
const REPO_NAME = 'BetterChat';
const RELEASES_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`;
const LATEST_RELEASE_URL = `${RELEASES_URL}/latest`;
const LATEST_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;

function stripHtmlToPlainText(value) {
  if (!value) return '';
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (!entry) return '';
        if (typeof entry === 'string') return stripHtmlToPlainText(entry);
        const heading = entry.version ? `v${String(entry.version).replace(/^v/i, '')}\n` : '';
        return `${heading}${stripHtmlToPlainText(entry.note || '')}`;
      })
      .filter(Boolean)
      .join('\n\n')
      .trim();
  }
  return String(value)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 6000);
}

function parseSemver(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '').split('-')[0];
  const parts = cleaned.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return [parts[0], parts[1], parts[2]];
}

function isNewerVersion(candidate, current) {
  const a = parseSemver(candidate);
  const b = parseSemver(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

function sanitizeErrorMessage(err) {
  const raw = err && typeof err.message === 'string' ? err.message : String(err || 'Unknown update error');
  if (/ERR_INTERNET_DISCONNECTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|network/i.test(raw)) {
    return 'Unable to reach GitHub Releases. Check your internet connection and try again.';
  }
  if (/404|Cannot find latest\.yml|no published versions/i.test(raw)) {
    return 'No published Windows update metadata (latest.yml) was found on GitHub Releases yet.';
  }
  if (/sha512|checksum|integrity|hash/i.test(raw)) {
    return 'Update integrity verification failed. Installation was aborted for your safety.';
  }
  return raw.replace(/\s+/g, ' ').trim().slice(0, 220);
}

class BetterChatUpdater {
  constructor() {
    this.window = null;
    this.autoUpdater = null;
    this.initialized = false;
    this.startupCheckRan = false;
    this.checking = false;
    this.downloading = false;
    this.updateDownloaded = false;
    this.downloadCancellationToken = null;
    this.downloadCanceledByUser = false;

    const isPortable = Boolean(
      process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE,
    );
    const isPackaged = app.isPackaged;
    const mode = isPortable ? 'portable' : isPackaged ? 'installed' : 'development';
    const canAutoUpdate = isPackaged && !isPortable;

    this.settingsPath = path.join(app.getPath('userData'), 'updater-settings.json');
    const saved = this.readSettings();

    this.state = {
      mode,
      isPackaged,
      isPortable,
      canAutoUpdate,
      currentVersion: app.getVersion(),
      latestVersion: null,
      releaseDate: null,
      releaseNotes: '',
      status: 'idle',
      statusMessage: canAutoUpdate
        ? 'Ready to check for updates.'
        : isPortable
          ? 'Portable mode uses manual updates from GitHub Releases.'
          : 'Automatic updates run in the installed Windows app.',
      downloadSize: null,
      downloadedBytes: 0,
      percent: 0,
      bytesPerSecond: 0,
      lastCheckedAt: saved.lastCheckedAt,
      autoCheckEnabled: saved.autoCheckEnabled,
      releaseUrl: LATEST_RELEASE_URL,
      error: null,
    };
  }

  readSettings() {
    try {
      if (!fs.existsSync(this.settingsPath)) {
        return { autoCheckEnabled: true, lastCheckedAt: null };
      }
      const parsed = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
      return {
        autoCheckEnabled: typeof parsed.autoCheckEnabled === 'boolean' ? parsed.autoCheckEnabled : true,
        lastCheckedAt: typeof parsed.lastCheckedAt === 'string' ? parsed.lastCheckedAt : null,
      };
    } catch {
      return { autoCheckEnabled: true, lastCheckedAt: null };
    }
  }

  saveSettings() {
    try {
      const dir = path.dirname(this.settingsPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.settingsPath,
        JSON.stringify(
          {
            autoCheckEnabled: this.state.autoCheckEnabled,
            lastCheckedAt: this.state.lastCheckedAt,
          },
          null,
          2,
        ),
        'utf8',
      );
    } catch {
      // Never block app startup if userData write temporarily fails
    }
  }

  getState() {
    return { ...this.state };
  }

  emitState(patch = {}) {
    this.state = { ...this.state, ...patch };
    if (this.window && !this.window.isDestroyed() && this.window.webContents) {
      this.window.webContents.send('bc:updater:state', this.getState());
    }
  }

  init(mainWindow) {
    this.window = mainWindow;
    if (this.initialized) {
      this.emitState();
      return;
    }
    this.initialized = true;

    if (!this.state.canAutoUpdate) {
      return;
    }

    try {
      const updaterPkg = require('electron-updater');
      const { autoUpdater, CancellationToken } = updaterPkg;
      this.autoUpdater = autoUpdater;
      this.CancellationToken = typeof CancellationToken === 'function' ? CancellationToken : null;

      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = false;
      autoUpdater.allowPrerelease = false;
      autoUpdater.allowDowngrade = false;
      autoUpdater.channel = 'latest';
      autoUpdater.setFeedURL({
        provider: 'github',
        owner: REPO_OWNER,
        repo: REPO_NAME,
        releaseType: 'release',
        channel: 'latest',
      });

      autoUpdater.on('checking-for-update', () => {
        this.checking = true;
        this.emitState({
          status: 'checking',
          statusMessage: 'Checking for updates...',
          error: null,
        });
      });

      autoUpdater.on('update-available', (info) => {
        this.checking = false;
        this.updateDownloaded = false;
        const checkedAt = new Date().toISOString();
        const files = Array.isArray(info?.files) ? info.files : [];
        const totalSize = files.reduce((sum, f) => sum + (Number(f?.size) || 0), 0) || null;
        const version = String(info?.version || '').replace(/^v/i, '');
        this.state.lastCheckedAt = checkedAt;
        this.saveSettings();

        this.emitState({
          status: 'available',
          statusMessage: 'New version found.',
          latestVersion: version || null,
          releaseDate: info?.releaseDate ? String(info.releaseDate) : null,
          releaseNotes: stripHtmlToPlainText(info?.releaseNotes),
          downloadSize: totalSize,
          downloadedBytes: 0,
          percent: 0,
          bytesPerSecond: 0,
          lastCheckedAt: checkedAt,
          releaseUrl: version ? `${RELEASES_URL}/tag/v${version}` : LATEST_RELEASE_URL,
          error: null,
        });
      });

      autoUpdater.on('update-not-available', (info) => {
        this.checking = false;
        const checkedAt = new Date().toISOString();
        this.state.lastCheckedAt = checkedAt;
        this.saveSettings();
        this.emitState({
          status: 'not-available',
          statusMessage: 'BetterChat is up to date.',
          latestVersion: info?.version ? String(info.version).replace(/^v/i, '') : this.state.currentVersion,
          lastCheckedAt: checkedAt,
          error: null,
        });
      });

      autoUpdater.on('download-progress', (progress) => {
        this.downloading = true;
        const pct = Math.max(0, Math.min(100, Number(progress?.percent) || 0));
        const transferred = Math.max(0, Number(progress?.transferred) || 0);
        const total = Math.max(0, Number(progress?.total) || 0) || this.state.downloadSize;
        this.emitState({
          status: pct >= 99.9 ? 'verifying' : 'downloading',
          statusMessage: pct >= 99.9 ? 'Verifying update...' : 'Downloading update...',
          percent: pct,
          downloadedBytes: transferred,
          downloadSize: total,
          bytesPerSecond: Math.max(0, Number(progress?.bytesPerSecond) || 0),
          error: null,
        });
      });

      autoUpdater.on('update-downloaded', (info) => {
        this.downloading = false;
        this.downloadCancellationToken = null;
        this.downloadCanceledByUser = false;
        this.updateDownloaded = true;
        this.emitState({
          status: 'verifying',
          statusMessage: 'Preparing installation...',
          percent: 100,
        });
        setTimeout(() => {
          this.emitState({
            status: 'downloaded',
            statusMessage: 'Update ready to install.',
            latestVersion: info?.version ? String(info.version).replace(/^v/i, '') : this.state.latestVersion,
            releaseNotes: stripHtmlToPlainText(info?.releaseNotes) || this.state.releaseNotes,
            percent: 100,
            error: null,
          });
        }, 250);
      });

      autoUpdater.on('error', (err) => {
        this.checking = false;
        this.downloading = false;
        this.downloadCancellationToken = null;
        const msg = err && typeof err.message === 'string' ? err.message : '';
        if (this.downloadCanceledByUser || /cancel(l)?ed/i.test(msg)) {
          this.downloadCanceledByUser = false;
          this.emitState({
            status: 'available',
            statusMessage: 'Update download canceled.',
            downloadedBytes: 0,
            percent: 0,
            bytesPerSecond: 0,
            error: null,
          });
          return;
        }
        const checkedAt = new Date().toISOString();
        this.state.lastCheckedAt = checkedAt;
        this.saveSettings();
        this.emitState({
          status: 'error',
          statusMessage: 'Update check failed.',
          lastCheckedAt: checkedAt,
          error: sanitizeErrorMessage(err),
        });
      });
    } catch (err) {
      this.emitState({
        status: 'error',
        statusMessage: 'Updater initialization failed.',
        error: sanitizeErrorMessage(err),
      });
    }
  }

  async performStartupCheck() {
    if (this.startupCheckRan) return this.getState();
    this.startupCheckRan = true;
    if (!this.state.autoCheckEnabled) {
      return this.getState();
    }
    return this.checkForUpdates();
  }

  async checkPublicGitHubRelease() {
    this.checking = true;
    this.emitState({
      status: 'checking',
      statusMessage: 'Checking for updates...',
      error: null,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const response = await fetch(LATEST_API_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `BetterChat/${this.state.currentVersion}`,
        },
        signal: controller.signal,
      });

      const checkedAt = new Date().toISOString();
      this.state.lastCheckedAt = checkedAt;
      this.saveSettings();

      if (response.status === 404) {
        this.emitState({
          status: 'not-available',
          statusMessage: 'No newer published release found.',
          latestVersion: this.state.currentVersion,
          lastCheckedAt: checkedAt,
          error: null,
        });
        return this.getState();
      }
      if (!response.ok) {
        throw new Error(`GitHub API responded with status ${response.status}`);
      }

      const data = await response.json();
      const latestTag = String(data?.tag_name || '').trim();
      const latestVersion = latestTag.replace(/^v/i, '');
      const assets = Array.isArray(data?.assets) ? data.assets : [];
      const matchingAsset = this.state.isPortable
        ? assets.find((a) => /portable/i.test(String(a?.name || '')) && /\.exe$/i.test(String(a?.name || '')))
        : assets.find((a) => !/portable/i.test(String(a?.name || '')) && /\.exe$/i.test(String(a?.name || '')));
      const releaseUrl =
        typeof data?.html_url === 'string' && data.html_url.startsWith(RELEASES_URL)
          ? data.html_url
          : LATEST_RELEASE_URL;

      if (latestVersion && isNewerVersion(latestVersion, this.state.currentVersion)) {
        this.emitState({
          status: 'available',
          statusMessage: this.state.isPortable
            ? 'New portable version available for manual download.'
            : 'New version found.',
          latestVersion,
          releaseDate: data?.published_at ? String(data.published_at) : null,
          releaseNotes: stripHtmlToPlainText(data?.body || ''),
          downloadSize: matchingAsset && Number(matchingAsset.size) > 0 ? Number(matchingAsset.size) : null,
          releaseUrl,
          lastCheckedAt: checkedAt,
          error: null,
        });
      } else {
        this.emitState({
          status: 'not-available',
          statusMessage: 'BetterChat is up to date.',
          latestVersion: latestVersion || this.state.currentVersion,
          releaseNotes: stripHtmlToPlainText(data?.body || ''),
          releaseUrl,
          lastCheckedAt: checkedAt,
          error: null,
        });
      }
    } catch (err) {
      const checkedAt = new Date().toISOString();
      this.state.lastCheckedAt = checkedAt;
      this.saveSettings();
      this.emitState({
        status: 'error',
        statusMessage: 'Unable to check for updates.',
        lastCheckedAt: checkedAt,
        error: sanitizeErrorMessage(err),
      });
    } finally {
      clearTimeout(timer);
      this.checking = false;
    }
    return this.getState();
  }

  async checkForUpdates() {
    if (this.checking || this.downloading) return this.getState();
    if (!this.state.canAutoUpdate || !this.autoUpdater) {
      return this.checkPublicGitHubRelease();
    }

    try {
      this.checking = true;
      await this.autoUpdater.checkForUpdates();
    } catch (err) {
      this.checking = false;
      const checkedAt = new Date().toISOString();
      this.state.lastCheckedAt = checkedAt;
      this.saveSettings();
      this.emitState({
        status: 'error',
        statusMessage: 'Update check failed.',
        lastCheckedAt: checkedAt,
        error: sanitizeErrorMessage(err),
      });
    }
    return this.getState();
  }

  async downloadUpdate() {
    if (!this.state.canAutoUpdate || !this.autoUpdater) {
      await this.openReleasesPage();
      return this.getState();
    }
    if (this.downloading || this.updateDownloaded) return this.getState();
    if (this.state.status !== 'available' && this.state.status !== 'error') {
      return this.getState();
    }

    try {
      this.downloading = true;
      this.downloadCanceledByUser = false;
      this.downloadCancellationToken = this.CancellationToken ? new this.CancellationToken() : null;
      this.emitState({
        status: 'downloading',
        statusMessage: 'Downloading update...',
        percent: 0,
        downloadedBytes: 0,
        bytesPerSecond: 0,
        error: null,
      });
      await (this.downloadCancellationToken
        ? this.autoUpdater.downloadUpdate(this.downloadCancellationToken)
        : this.autoUpdater.downloadUpdate());
    } catch (err) {
      this.downloading = false;
      this.downloadCancellationToken = null;
      const msg = err && typeof err.message === 'string' ? err.message : '';
      if (this.downloadCanceledByUser || /cancel(l)?ed/i.test(msg)) {
        this.downloadCanceledByUser = false;
        this.emitState({
          status: 'available',
          statusMessage: 'Update download canceled.',
          downloadedBytes: 0,
          percent: 0,
          bytesPerSecond: 0,
          error: null,
        });
        return this.getState();
      }
      this.emitState({
        status: 'error',
        statusMessage: 'Download failed.',
        error: sanitizeErrorMessage(err),
      });
    }
    return this.getState();
  }

  cancelDownload() {
    if (!this.downloading || !this.downloadCancellationToken) {
      return { ok: false, reason: 'No active update download to cancel.' };
    }
    this.downloadCanceledByUser = true;
    try {
      this.downloadCancellationToken.cancel();
    } catch {
      // ignore cancellation token errors
    }
    this.downloading = false;
    this.downloadCancellationToken = null;
    this.emitState({
      status: 'available',
      statusMessage: 'Update download canceled.',
      downloadedBytes: 0,
      percent: 0,
      bytesPerSecond: 0,
      error: null,
    });
    return { ok: true };
  }

  quitAndInstall() {
    if (!this.state.canAutoUpdate || !this.autoUpdater) {
      return { ok: false, reason: 'Automatic installation is only supported in the installed Windows app.' };
    }
    if (!this.updateDownloaded) {
      return { ok: false, reason: 'Update has not finished downloading and verifying yet.' };
    }

    this.emitState({
      status: 'installing',
      statusMessage: 'Restarting BetterChat...',
    });

    setImmediate(() => {
      try {
        this.autoUpdater.quitAndInstall(false, true);
      } catch (err) {
        this.emitState({
          status: 'error',
          statusMessage: 'Installation failed.',
          error: sanitizeErrorMessage(err),
        });
      }
    });
    return { ok: true };
  }

  setAutoCheckEnabled(enabled) {
    const next = Boolean(enabled);
    this.state.autoCheckEnabled = next;
    this.saveSettings();
    this.emitState({ autoCheckEnabled: next });
    return this.getState();
  }

  async openReleasesPage(requestedUrl) {
    const target =
      typeof requestedUrl === 'string' && requestedUrl.startsWith(RELEASES_URL)
        ? requestedUrl
        : this.state.releaseUrl && this.state.releaseUrl.startsWith(RELEASES_URL)
          ? this.state.releaseUrl
          : LATEST_RELEASE_URL;
    await shell.openExternal(target);
    return { ok: true, url: target };
  }
}

module.exports = {
  BetterChatUpdater,
  RELEASES_URL,
  LATEST_RELEASE_URL,
};
