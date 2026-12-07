/**
 * CK Play — Live GitHub Releases Auto-Sync & Direct Publisher Console API
 */
(function (global) {
  'use strict';

  const API_BASE = 'https://api.github.com';
  const TOKEN_KEY = 'ck_play_github_pat';
  const CACHE_KEY = 'ck_play_release_cache_v1';
  const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '—';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function cleanVersion(tag) {
    return (tag || '').replace(/^v/i, '').trim() || '1.0.0';
  }

  function parseBulletNotes(body) {
    if (!body) return [];
    const lines = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.replace(/^[-*•]\s*/, '').replace(/\*\*(.*?)\*\*/g, '$1').trim())
      .filter(Boolean);
    return lines.slice(0, 5);
  }

  function getSavedToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }

  function saveToken(token) {
    try {
      if (token && token.trim()) {
        localStorage.setItem(TOKEN_KEY, token.trim());
      } else {
        localStorage.removeItem(TOKEN_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }

  function getHeaders(useAuth = false) {
    const headers = {
      Accept: 'application/vnd.github+json',
    };
    const token = getSavedToken();
    if (useAuth && token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  /**
   * Live-syncs latest GitHub Releases for all catalog apps that have a `githubRepo`.
   * Automatically discovers newer APK releases, updated sizes, live download counts, and release history.
   */
  async function syncCatalogReleases(apps, forceRefresh = false) {
    const now = Date.now();
    let cache = {};
    if (!forceRefresh) {
      try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && now - parsed.ts < CACHE_TTL_MS) {
            cache = parsed.repos || {};
          }
        }
      } catch {
        cache = {};
      }
    }

    const reposToSync = apps.filter((a) => a.githubRepo);
    const results = {};

    await Promise.all(
      reposToSync.map(async (app) => {
        const repo = app.githubRepo;
        if (!forceRefresh && cache[repo]) {
          results[repo] = cache[repo];
          return;
        }
        try {
          const res = await fetch(`${API_BASE}/repos/${repo}/releases?per_page=5`, {
            headers: getHeaders(false),
          });
          if (!res.ok) return;
          const releases = await res.json();
          if (!Array.isArray(releases) || releases.length === 0) return;

          const latest = releases[0];
          const apkAsset =
            (latest.assets || []).find((a) => a.name.toLowerCase().endsWith('.apk')) ||
            (latest.assets || [])[0] ||
            null;

          const totalDownloads = releases.reduce(
            (sum, rel) =>
              sum +
              (rel.assets || []).reduce((s, asset) => s + (asset.download_count || 0), 0),
            0
          );

          const history = releases.map((rel) => {
            const relApk =
              (rel.assets || []).find((a) => a.name.toLowerCase().endsWith('.apk')) ||
              (rel.assets || [])[0];
            return {
              tag: rel.tag_name,
              version: cleanVersion(rel.tag_name),
              name: rel.name || rel.tag_name,
              date: (rel.published_at || '').slice(0, 10),
              downloadUrl: relApk ? relApk.browser_download_url : rel.html_url,
              sizeLabel: relApk ? formatBytes(relApk.size) : '',
              downloads: relApk ? relApk.download_count : 0,
            };
          });

          results[repo] = {
            version: cleanVersion(latest.tag_name),
            releaseDate: (latest.published_at || '').slice(0, 10),
            downloadUrl: apkAsset ? apkAsset.browser_download_url : app.downloadUrl,
            fileName: apkAsset ? apkAsset.name : app.fileName,
            sizeBytes: apkAsset ? apkAsset.size : app.sizeBytes,
            sizeLabel: apkAsset ? formatBytes(apkAsset.size) : app.sizeLabel,
            downloads: totalDownloads,
            whatsNew: parseBulletNotes(latest.body),
            history,
          };
        } catch {
          // Graceful fallback to static apps.json data when offline or rate-limited
        }
      })
    );

    if (Object.keys(results).length > 0) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: now, repos: results }));
      } catch {
        // ignore quota errors
      }
    }

    return apps.map((app) => {
      const live = app.githubRepo ? results[app.githubRepo] : null;
      if (!live) return app;
      return {
        ...app,
        version: live.version || app.version,
        releaseDate: live.releaseDate || app.releaseDate,
        downloadUrl: live.downloadUrl || app.downloadUrl,
        fileName: live.fileName || app.fileName,
        sizeBytes: live.sizeBytes || app.sizeBytes,
        sizeLabel: live.sizeLabel || app.sizeLabel,
        downloads: Math.max(app.downloads || 0, live.downloads || 0),
        whatsNew: live.whatsNew && live.whatsNew.length > 0 ? live.whatsNew : app.whatsNew,
        releaseHistory: live.history || [],
        liveSynced: true,
      };
    });
  }

  /**
   * Converts an ArrayBuffer to base64 safely in chunks for GitHub Contents API
   */
  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunk = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function computeSha256(arrayBuffer) {
    const hashBuf = await crypto.subtle.digest('SHA-256', arrayBuffer);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  /**
   * Pushes a file (APK binary or data/apps.json) directly to chouaibe-k/ck-play via GitHub Contents API.
   */
  async function putRepoFile({ owner, repo, path, base64Content, message, token }) {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // Check if file already exists to obtain its SHA
    let sha = undefined;
    const getRes = await fetch(`${API_BASE}/repos/${owner}/${repo}/contents/${path}`, {
      headers,
    });
    if (getRes.ok) {
      const existing = await getRes.json();
      sha = existing.sha;
    }

    const body = {
      message,
      content: base64Content,
      branch: 'main',
    };
    if (sha) body.sha = sha;

    const putRes = await fetch(`${API_BASE}/repos/${owner}/${repo}/contents/${path}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(body),
    });

    if (!putRes.ok) {
      const err = await putRes.json().catch(() => ({}));
      throw new Error(err.message || `GitHub API error (${putRes.status})`);
    }
    return putRes.json();
  }

  /**
   * End-to-end publisher: optionally uploads dropped APK into apks/<filename> and updates data/apps.json
   */
  async function publishAppToGitHub({ storeMeta, catalogApps, newApp, apkFile, onProgress }) {
    const token = getSavedToken();
    if (!token) {
      throw new Error('Add a GitHub Personal Access Token (repo scope) in Console Settings to publish live.');
    }

    const owner = storeMeta.githubOwner || 'chouaibe-k';
    const repo = storeMeta.storeRepo || 'ck-play';
    const appEntry = { ...newApp };

    if (apkFile) {
      if (apkFile.size > 48 * 1024 * 1024) {
        throw new Error('APK is over 48 MB. Upload it to a GitHub Release and paste its direct .apk URL instead.');
      }
      onProgress?.(`Hashing & uploading ${apkFile.name} (${formatBytes(apkFile.size)})...`);
      const buf = await apkFile.arrayBuffer();
      const sha256 = await computeSha256(buf);
      const safeName = apkFile.name.replace(/[^a-zA-Z0-9._-]/g, '-');
      const apkPath = `apks/${safeName}`;

      await putRepoFile({
        owner,
        repo,
        path: apkPath,
        base64Content: arrayBufferToBase64(buf),
        message: `Publish APK ${appEntry.name} v${appEntry.version} (${safeName})`,
        token,
      });

      appEntry.downloadUrl = apkPath;
      appEntry.fileName = safeName;
      appEntry.sizeBytes = apkFile.size;
      appEntry.sizeLabel = formatBytes(apkFile.size);
      appEntry.sha256 = sha256;
    }

    onProgress?.('Updating CK Play store catalog (data/apps.json)...');

    // Merge into catalog (update existing ID or prepend new app)
    const cleanApps = catalogApps.map(({ releaseHistory, liveSynced, ...rest }) => rest);
    const idx = cleanApps.findIndex((a) => a.id === appEntry.id);
    if (idx >= 0) {
      cleanApps[idx] = { ...cleanApps[idx], ...appEntry };
    } else {
      cleanApps.unshift(appEntry);
    }

    const updatedPayload = {
      store: {
        ...storeMeta,
        updatedAt: new Date().toISOString(),
      },
      apps: cleanApps,
    };

    const jsonBytes = new TextEncoder().encode(JSON.stringify(updatedPayload, null, 2) + '\n');
    await putRepoFile({
      owner,
      repo,
      path: 'data/apps.json',
      base64Content: arrayBufferToBase64(jsonBytes.buffer),
      message: `Update CK Play catalog: ${appEntry.name} v${appEntry.version}`,
      token,
    });

    onProgress?.('Published! GitHub Pages will reflect your update in ~30 seconds.');
    return { updatedPayload, appEntry };
  }

  global.CKGitHub = {
    syncCatalogReleases,
    publishAppToGitHub,
    getSavedToken,
    saveToken,
    formatBytes,
    computeSha256,
  };
})(window);
