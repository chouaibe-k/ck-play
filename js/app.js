/**
 * CK Play — Personal Play Store SPA Engine
 * Features: Storefront, Hero Spotlight, Live Search, Deep-Link App Pages,
 * Offline QR Sharing, Installed/Update Tracker, PWA Install, and Built-in Publisher Console.
 */
(function () {
  'use strict';

  const INSTALLED_KEY = 'ck_play_installed_v1';
  const THEME_KEY = 'ck_play_theme';
  const STRIP_DISMISSED_KEY = 'ck_play_strip_dismissed';

  const state = {
    store: {},
    apps: [],
    route: 'apps',      // 'apps' | 'windows' | 'updates' | 'console' | 'detail'
    activeAppId: null,
    category: 'All',
    searchQuery: '',
    heroIndex: 0,
    heroTimer: null,
    deferredPwaPrompt: null,
    qrMode: 'page',     // 'page' | 'apk'
    droppedApkFile: null,
    consoleEditingId: null,
  };

  /* ---------- Helpers ---------- */
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function resolveUrl(pathOrUrl) {
    if (!pathOrUrl) return '';
    if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
    const base = window.location.href.split('#')[0].split('?')[0];
    const dir = base.endsWith('/') ? base : base.substring(0, base.lastIndexOf('/') + 1);
    return dir + pathOrUrl.replace(/^\.?\//, '');
  }

  function getShareBaseUrl() {
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      if (!/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname)) {
        return window.location.origin + window.location.pathname;
      }
    }
    return state.store.storeUrl || 'https://chouaibe-k.github.io/ck-play/';
  }

  function getAppShareUrl(app) {
    const base = getShareBaseUrl();
    return `${base}#app/${encodeURIComponent(app.id)}`;
  }

  function getAppPublicApkUrl(app) {
    if (/^https?:\/\//i.test(app.downloadUrl)) return app.downloadUrl;
    const base = getShareBaseUrl();
    const dir = base.endsWith('/') ? base : base.substring(0, base.lastIndexOf('/') + 1);
    return dir + app.downloadUrl.replace(/^\.?\//, '');
  }

  function getInstalledMap() {
    try {
      return JSON.parse(localStorage.getItem(INSTALLED_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function recordInstall(app) {
    const map = getInstalledMap();
    map[app.id] = {
      version: app.version,
      installedAt: new Date().toISOString(),
    };
    try {
      localStorage.setItem(INSTALLED_KEY, JSON.stringify(map));
    } catch {
      // ignore storage errors
    }
    updateUpdatesBadge();
  }

  function compareSemver(a, b) {
    const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const diff = (pa[i] || 0) - (pb[i] || 0);
      if (diff !== 0) return diff;
    }
    return 0;
  }

  function getPendingUpdates() {
    const installed = getInstalledMap();
    return state.apps.filter((app) => getEffectiveInstallState(app, installed).hasUpdate);
  }

  function updateUpdatesBadge() {
    const count = getPendingUpdates().length;
    const badge = document.getElementById('updates-badge');
    if (!badge) return;
    if (count > 0) {
      badge.textContent = String(count);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  let toastTimer = null;
  function showToast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
  }

  async function copyToClipboard(text, label = 'Copied to clipboard') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(label);
    }
  }

  function formatDate(iso) {
    if (!iso) return 'Recent';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  /* ---------- Native Android App Bridge (CK-Play.apk) ---------- */
  function isNativeAndroidApp() {
    try {
      return Boolean(window.CKPlayNative && window.CKPlayNative.isNativeApp());
    } catch {
      return false;
    }
  }

  function getNativeInstalledInfo(app) {
    if (!isNativeAndroidApp() || app.platform !== 'android' || !app.packageId) {
      return null;
    }
    try {
      const raw = window.CKPlayNative.getInstalledInfo(app.packageId);
      const parsed = JSON.parse(raw);
      return parsed && parsed.installed ? parsed : null;
    } catch {
      return null;
    }
  }

  function launchNativeApp(app) {
    if (!isNativeAndroidApp() || !app.packageId) return false;
    try {
      const ok = window.CKPlayNative.launchApp(app.packageId);
      if (!ok) showToast(`Could not launch ${app.name}`);
      return ok;
    } catch {
      return false;
    }
  }

  function getEffectiveInstallState(app, installedMap) {
    const nativeInfo = getNativeInstalledInfo(app);
    if (nativeInfo) {
      const hasUpdate = compareSemver(app.version, nativeInfo.versionName) > 0;
      return {
        installed: true,
        nativeDetected: true,
        installedVersion: nativeInfo.versionName,
        hasUpdate,
      };
    }
    const rec = installedMap[app.id];
    if (rec) {
      const hasUpdate = compareSemver(app.version, rec.version) > 0;
      return {
        installed: true,
        nativeDetected: false,
        installedVersion: rec.version,
        installedAt: rec.installedAt,
        hasUpdate,
      };
    }
    return { installed: false, nativeDetected: false, hasUpdate: false };
  }

  /* ---------- Direct APK / File Download ---------- */
  function triggerInstall(app) {
    const url = resolveUrl(app.downloadUrl);
    recordInstall(app);

    // Inside native CK Play Android APK: download natively with live progress bar + auto-launch PackageInstaller!
    if (isNativeAndroidApp() && app.platform === 'android') {
      window.CKPlayNative.downloadAndInstall(
        url,
        app.fileName || `${app.id}.apk`,
        app.name
      );
      render();
      return;
    }

    // Browser fallback: direct HTTPS anchor download (zero zips)
    const a = document.createElement('a');
    a.href = url;
    if (app.fileName && app.downloadUrl.startsWith('apks/')) {
      a.download = app.fileName;
    } else {
      a.target = '_blank';
      a.rel = 'noopener';
    }
    document.body.appendChild(a);
    a.click();
    a.remove();

    if (app.platform === 'android') {
      showToast(`Downloading ${app.fileName || app.name + '.apk'} — tap Open to install!`);
    } else {
      showToast(`Opening ${app.name} download...`);
    }
    render();
  }

  /* ---------- Theme ---------- */
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.setAttribute('data-theme', saved);
      if (isNativeAndroidApp()) {
        try { window.CKPlayNative.setTheme(saved); } catch {}
      }
    }
    document.getElementById('btn-theme')?.addEventListener('click', () => {
      const curr = document.documentElement.getAttribute('data-theme');
      const next = curr === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem(THEME_KEY, next);
      if (isNativeAndroidApp()) {
        try { window.CKPlayNative.setTheme(next); } catch {}
      }
    });

    // Auto-refresh installed badges whenever user returns from Android PackageInstaller
    window.onCKPlayNativeResume = () => {
      updateUpdatesBadge();
      render();
    };
  }

  /* ---------- Modals ---------- */
  function openShareModal(title, url, subtitle) {
    const modal = document.getElementById('share-modal');
    const titleEl = document.getElementById('share-modal-title');
    const bodyEl = document.getElementById('share-modal-body');
    if (!modal || !bodyEl) return;

    titleEl.textContent = title;
    const qrSvg = window.CKQR ? window.CKQR.toSVG(url, { size: 210 }) : '';
    const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(`${title} — Download directly from CK Play: ${url}`)}`;

    bodyEl.innerHTML = `
      <div style="text-align:center;">
        <p style="margin:0 0 16px;font-size:14px;color:var(--text-secondary);">${esc(subtitle)}</p>
        <div class="qr-box">${qrSvg}</div>
        <div class="code-box" style="margin:12px 0 16px;text-align:left;">
          <code>${esc(url)}</code>
          <button class="btn btn-soft btn-sm" id="modal-copy-link">Copy</button>
        </div>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <a href="${esc(whatsappUrl)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">
            Share via WhatsApp
          </a>
          ${navigator.share ? `<button class="btn btn-secondary btn-sm" id="modal-native-share">More Share Options</button>` : ''}
        </div>
      </div>
    `;

    modal.classList.remove('hidden');

    bodyEl.querySelector('#modal-copy-link')?.addEventListener('click', () => {
      copyToClipboard(url, 'Link copied! Ready to send to friends.');
    });
    bodyEl.querySelector('#modal-native-share')?.addEventListener('click', async () => {
      try {
        await navigator.share({ title, text: subtitle, url });
      } catch {
        // user cancelled
      }
    });
  }

  function openInstallGuideModal() {
    const modal = document.getElementById('install-modal');
    const bodyEl = document.getElementById('install-modal-body');
    if (!modal || !bodyEl) return;

    bodyEl.innerHTML = `
      <p style="margin:0 0 16px;font-size:14px;color:var(--text-secondary);">
        Every Android app on <strong>CK Play</strong> is hosted as a clean, direct <code>.apk</code> file — no zip extraction needed.
      </p>
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div class="step-box">
          <div class="step-num">1</div>
          <h3>Tap "Install APK"</h3>
          <p>Your phone downloads the APK directly over HTTPS in a few seconds.</p>
        </div>
        <div class="step-box">
          <div class="step-num">2</div>
          <h3>Tap "Open" when finished</h3>
          <p>Tap the download notification or open your browser's Downloads list and tap the <code>.apk</code> file.</p>
        </div>
        <div class="step-box">
          <div class="step-num">3</div>
          <h3>Allow "Install unknown apps" once</h3>
          <p>Android asks permission the first time for your browser (Chrome/Samsung Internet). Toggle Allow, then tap <strong>Install</strong> — done!</p>
        </div>
      </div>
      <div style="margin-top:16px;padding:12px 14px;border-radius:10px;background:var(--brand-soft);font-size:13px;color:var(--brand-soft-text);">
        <strong>Pro Tip:</strong> Tap Chrome menu (⋮) → <strong>Add to Home screen</strong> so CK Play sits right next to Google Play on your phone!
      </div>
    `;
    modal.classList.remove('hidden');
  }

  function bindModals() {
    ['share-modal', 'install-modal'].forEach((id) => {
      const modal = document.getElementById(id);
      const closeBtn = document.getElementById(`${id}-close`);
      closeBtn?.addEventListener('click', () => modal?.classList.add('hidden'));
      modal?.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.add('hidden');
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.getElementById('share-modal')?.classList.add('hidden');
        document.getElementById('install-modal')?.classList.add('hidden');
      }
    });
  }

  /* ---------- Routing ---------- */
  function parseHash() {
    const raw = (window.location.hash || '#apps').replace(/^#/, '');
    if (raw.startsWith('app/')) {
      const id = decodeURIComponent(raw.slice(4));
      state.route = 'detail';
      state.activeAppId = id;
      state.qrMode = 'page';
    } else if (['apps', 'windows', 'updates', 'console'].includes(raw)) {
      state.route = raw;
      state.activeAppId = null;
    } else {
      state.route = 'apps';
      state.activeAppId = null;
    }
    syncNavActiveState();
  }

  function navigate(hash) {
    window.location.hash = hash;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function syncNavActiveState() {
    const activeTab = state.route === 'detail' ? (getActiveApp()?.platform === 'windows' ? 'windows' : 'apps') : state.route;
    document.querySelectorAll('.nav-tab, .mobile-nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.route === activeTab);
    });
  }

  function getActiveApp() {
    return state.apps.find((a) => a.id === state.activeAppId) || null;
  }

  /* ---------- SVG Icons ---------- */
  const ICON_STAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
  const ICON_VERIFIED = `<svg class="verified-tick" viewBox="0 0 24 24" fill="currentColor" aria-label="Verified Direct APK"><path d="M12 2L9.19 4.26 5.66 4.1 4.65 7.49 2 9.81l1.22 3.31-.85 3.43 3.24 1.38 1.65 3.13 3.5-.46L12 22l2.74-1.4 3.5.46 1.65-3.13 3.24-1.38-.85-3.43L23.5 9.81l-2.65-2.32-1.01-3.39-3.53.16L12 2zm-1.15 14.55l-3.6-3.6 1.41-1.41 2.19 2.18 5.2-5.2 1.41 1.42-6.61 6.61z"/></svg>`;
  const ICON_DOWNLOAD = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
  const ICON_CHECK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
  const ICON_SHARE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`;

  /* ---------- Renderers ---------- */
  function render() {
    clearInterval(state.heroTimer);
    const root = document.getElementById('app-root');
    if (!root) return;

    if (state.route === 'detail') {
      renderDetail(root);
    } else if (state.route === 'updates') {
      renderUpdates(root);
    } else if (state.route === 'console') {
      renderConsole(root);
    } else {
      renderStorefront(root, state.route === 'windows' ? 'windows' : 'android');
    }
  }

  function renderStorefront(root, platform) {
    const isSearching = state.searchQuery.trim().length > 0;
    const q = state.searchQuery.trim().toLowerCase();

    const platformApps = isSearching
      ? state.apps
      : state.apps.filter((a) => a.platform === platform);

    const categories = ['All', ...Array.from(new Set(platformApps.map((a) => a.category)))];
    if (!categories.includes(state.category)) state.category = 'All';

    const filtered = platformApps.filter((app) => {
      const catOk = state.category === 'All' || app.category === state.category;
      if (!catOk) return false;
      if (!isSearching) return true;
      const hay = [
        app.name,
        app.subtitle,
        app.category,
        app.description,
        app.platform,
        ...(app.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    const featuredApps = state.apps.filter((a) => a.platform === 'android' && a.featured && a.banner);
    const installedMap = getInstalledMap();
    const stripDismissed = sessionStorage.getItem(STRIP_DISMISSED_KEY) === '1';

    let html = '';

    // 1. Native Android CK Play APK Download Strip (shown in browsers, hidden when already inside CK-Play.apk)
    if (platform === 'android' && !isSearching && !stripDismissed && !isNativeAndroidApp()) {
      const ckApkHref = state.store.nativeApkUrl || 'apks/CK-Play.apk';
      const ckApkSize = state.store.nativeApkSize || '122 KB';
      html += `
        <section class="install-strip" aria-label="Get CK Play Android App">
          <div class="install-strip-left">
            <img src="assets/icons/ck-play-192.png" alt="CK Play" class="install-strip-icon" />
            <div>
              <h2 class="install-strip-title">Get the CK Play Android App (${esc(ckApkSize)} APK)</h2>
              <p class="install-strip-desc">Install CK Play directly on your phone for 1-tap in-app APK installs, automatic update detection, and native Open buttons.</p>
            </div>
          </div>
          <div class="install-strip-actions">
            <a href="${esc(ckApkHref)}" download="CK-Play.apk" class="btn btn-primary btn-sm" id="btn-download-ckplay-apk">
              ${ICON_DOWNLOAD} Download CK Play APK
            </a>
            <button class="btn btn-secondary btn-sm" id="btn-ckplay-apk-qr">APK QR</button>
            <button class="btn btn-ghost btn-sm" id="btn-dismiss-strip" aria-label="Dismiss">&times;</button>
          </div>
        </section>
      `;
    }

    // 2. Editorial Featured Hero Carousel (Android tab, when not searching)
    if (platform === 'android' && !isSearching && featuredApps.length > 0) {
      if (state.heroIndex >= featuredApps.length) state.heroIndex = 0;
      html += `
        <section class="hero-carousel" aria-label="Featured Apps Spotlight">
          <div class="hero-slides" id="hero-slides" style="transform:translateX(-${state.heroIndex * 100}%)">
            ${featuredApps
              .map(
                (app) => `
              <div class="hero-slide" style="background-image:url('${esc(app.banner)}')">
                <div class="hero-content">
                  <div class="hero-kicker">${esc(app.featuredBadge || 'Featured')} · Direct Android APK</div>
                  <div class="hero-app-row">
                    <img src="${esc(app.icon)}" alt="${esc(app.name)}" class="hero-app-icon" />
                    <h1 class="hero-title">${esc(app.name)}</h1>
                  </div>
                  <p class="hero-subtitle">${esc(app.subtitle)}</p>
                  <div class="hero-meta">
                    <span class="hero-meta-chip">v${esc(app.version)}</span>
                    <span>${esc(app.sizeLabel)}</span>
                    <span>·</span>
                    <span>${esc(app.minOs)}</span>
                    <span>·</span>
                    <span>★ ${esc(app.rating)}</span>
                  </div>
                  <div class="hero-actions">
                    <button class="btn btn-primary" data-install-id="${esc(app.id)}">
                      ${ICON_DOWNLOAD} Install APK
                    </button>
                    <button class="btn hero-btn-outline" data-open-id="${esc(app.id)}">
                      View Details
                    </button>
                  </div>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
          <div class="hero-controls" role="tablist" aria-label="Spotlight slides">
            ${featuredApps
              .map(
                (app, i) => `
              <button class="hero-dot ${i === state.heroIndex ? 'active' : ''}" data-slide="${i}" aria-label="Show ${esc(app.name)}"></button>
            `
              )
              .join('')}
          </div>
        </section>
      `;
    }

    // 3. Section Header + Category Chips
    const headingTitle = isSearching
      ? `Search results for "${state.searchQuery.trim()}"`
      : platform === 'windows'
      ? 'Windows & Desktop Tools'
      : 'Android Apps & Direct APKs';

    const headingSub = isSearching
      ? `${filtered.length} matching ${filtered.length === 1 ? 'app' : 'apps'} across Android & Windows`
      : platform === 'windows'
      ? 'Native utilities & OS builders crafted by Chouaibe with Antigravity'
      : 'Verified direct .apk downloads — tap Install on your phone, zero zips';

    html += `
      <div class="section-header">
        <div>
          ${platform === 'windows' || isSearching ? `<h1 class="section-title">${esc(headingTitle)}</h1>` : `<h2 class="section-title">${esc(headingTitle)}</h2>`}
          <p class="section-sub">${esc(headingSub)}</p>
        </div>
        <button class="btn btn-soft btn-sm" id="btn-go-console">+ Publish App</button>
      </div>

      <div class="chip-bar" role="tablist" aria-label="Filter by category">
        ${categories
          .map(
            (cat) => `
          <button class="chip ${cat === state.category ? 'active' : ''}" data-category="${esc(cat)}">${esc(cat)}</button>
        `
          )
          .join('')}
      </div>
    `;

    // 4. App Cards Grid
    if (filtered.length === 0) {
      html += `
        <div class="empty-state">
          <h3>No apps found</h3>
          <p>Try a different keyword or clear your category filter.</p>
          <button class="btn btn-secondary btn-sm" id="btn-reset-filters">Show all apps</button>
        </div>
      `;
    } else {
      html += `<section class="app-grid" aria-label="App Catalog">`;
      html += filtered
        .map((app) => {
          const eff = getEffectiveInstallState(app, installedMap);
          const hasUpdate = eff.hasUpdate;
          const canOpenNative = eff.nativeDetected && !hasUpdate;
          const isInstalledSame = eff.installed && !hasUpdate;
          const ctaLabel =
            app.platform === 'android'
              ? hasUpdate
                ? 'Update'
                : canOpenNative
                ? 'Open'
                : isInstalledSame
                ? 'Reinstall'
                : 'Install'
              : 'Get Tool';

          return `
            <article class="app-card" data-open-id="${esc(app.id)}" tabindex="0" role="button" aria-label="Open ${esc(app.name)} details">
              <div class="app-card-top">
                <div class="app-icon-wrap">
                  <img src="${esc(app.icon)}" alt="${esc(app.name)} icon" class="app-icon" loading="lazy" />
                </div>
                <div class="app-card-info">
                  <div class="app-card-title-row">
                    <h3 class="app-card-name">${esc(app.name)}</h3>
                    ${ICON_VERIFIED}
                  </div>
                  <p class="app-card-cat">${esc(app.category)}</p>
                  <div class="app-card-stats">
                    <span class="stat-star">${esc(app.rating)} ${ICON_STAR}</span>
                    <span class="stat-pill">v${esc(app.version)}</span>
                    <span class="stat-pill">${esc(app.sizeLabel)}</span>
                    ${hasUpdate ? `<span class="stat-pill stat-pill-update">Update!</span>` : ''}
                    ${canOpenNative ? `<span class="stat-pill stat-pill-update">Installed</span>` : ''}
                  </div>
                </div>
              </div>

              <p class="app-card-desc">${esc(app.subtitle)}</p>

              <div class="app-card-footer">
                <span class="app-card-platform">
                  <span class="platform-dot ${app.platform === 'windows' ? 'win' : ''}"></span>
                  ${app.platform === 'android' ? 'Direct APK' : 'Windows / PC'}
                </span>
                <div class="app-card-btns">
                  <button class="btn btn-ghost btn-sm" data-share-id="${esc(app.id)}" title="Share app link & QR">
                    ${ICON_SHARE}
                  </button>
                  ${
                    canOpenNative
                      ? `<button class="btn btn-soft btn-sm" data-launch-id="${esc(app.id)}">Open</button>`
                      : `<button class="btn ${isInstalledSame ? 'btn-soft' : 'btn-primary'} btn-sm" data-install-id="${esc(app.id)}">${ctaLabel}</button>`
                  }
                </div>
              </div>
            </article>
          `;
        })
        .join('');
      html += `</section>`;
    }

    // 5. Share with Friends Banner
    if (!isSearching) {
      html += `
        <section class="share-friends-card" aria-label="Share CK Play with Friends">
          <div class="share-friends-text">
            <h2>Share CK Play with friends</h2>
            <p>Send one permanent link on WhatsApp or scan the QR code — your friends can browse and install your latest Android apps directly without zip files.</p>
          </div>
          <div class="share-friends-actions">
            <button class="btn btn-secondary" id="btn-copy-store-url">Copy Store Link</button>
            <button class="btn btn-primary" id="btn-show-store-qr">Show QR Code</button>
          </div>
        </section>
      `;
    }

    root.innerHTML = html;

    // Bind Storefront events
    root.querySelector('#btn-ckplay-apk-qr')?.addEventListener('click', () => {
      const apkUrl = `${getShareBaseUrl().replace(/\/?$/, '/')}${state.store.nativeApkUrl || 'apks/CK-Play.apk'}`;
      openShareModal(
        'Install CK Play Android App',
        apkUrl,
        'Scan with your Android camera to download CK-Play.apk (122 KB) directly to your phone.'
      );
    });

    root.querySelector('#btn-dismiss-strip')?.addEventListener('click', () => {
      sessionStorage.setItem(STRIP_DISMISSED_KEY, '1');
      render();
    });

    root.querySelector('#btn-go-console')?.addEventListener('click', () => navigate('#console'));
    root.querySelector('#btn-reset-filters')?.addEventListener('click', () => {
      state.category = 'All';
      state.searchQuery = '';
      const input = document.getElementById('search-input');
      if (input) input.value = '';
      document.getElementById('search-clear')?.classList.add('hidden');
      render();
    });

    root.querySelector('#btn-copy-store-url')?.addEventListener('click', () => {
      copyToClipboard(getShareBaseUrl(), 'Store link copied! Send it to friends.');
    });
    root.querySelector('#btn-show-store-qr')?.addEventListener('click', () => {
      openShareModal(
        'Share CK Play Store',
        getShareBaseUrl(),
        'Friends can scan this QR code with their phone camera to open CK Play and install apps directly.'
      );
    });

    root.querySelectorAll('[data-category]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.category = btn.dataset.category;
        render();
      });
    });

    root.querySelectorAll('[data-slide]').forEach((dot) => {
      dot.addEventListener('click', () => {
        state.heroIndex = Number(dot.dataset.slide);
        updateHeroSlide(featuredApps.length);
      });
    });

    if (featuredApps.length > 1 && platform === 'android' && !isSearching) {
      state.heroTimer = setInterval(() => {
        state.heroIndex = (state.heroIndex + 1) % featuredApps.length;
        updateHeroSlide(featuredApps.length);
      }, 6500);
    }

    bindCardActions(root);
  }

  function updateHeroSlide(total) {
    const slides = document.getElementById('hero-slides');
    if (slides) {
      slides.style.transform = `translateX(-${(state.heroIndex % total) * 100}%)`;
    }
    document.querySelectorAll('.hero-dot').forEach((d, idx) => {
      d.classList.toggle('active', idx === state.heroIndex % total);
    });
  }

  function bindCardActions(container) {
    container.querySelectorAll('[data-install-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const app = state.apps.find((a) => a.id === btn.dataset.installId);
        if (app) triggerInstall(app);
      });
    });

    container.querySelectorAll('[data-launch-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const app = state.apps.find((a) => a.id === btn.dataset.launchId);
        if (app) launchNativeApp(app);
      });
    });

    container.querySelectorAll('[data-share-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const app = state.apps.find((a) => a.id === btn.dataset.shareId);
        if (app) {
          if (isNativeAndroidApp()) {
            window.CKPlayNative.shareText(
              `Install ${app.name} on CK Play`,
              `Download ${app.name} v${app.version} directly on Android (no zip): ${getAppShareUrl(app)}`
            );
          } else {
            openShareModal(
              `Share ${app.name}`,
              getAppShareUrl(app),
              `Direct CK Play link for ${app.name} v${app.version} (${app.sizeLabel})`
            );
          }
        }
      });
    });

    container.querySelectorAll('[data-open-id]').forEach((el) => {
      el.addEventListener('click', () => {
        navigate(`#app/${encodeURIComponent(el.dataset.openId)}`);
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          navigate(`#app/${encodeURIComponent(el.dataset.openId)}`);
        }
      });
    });
  }

  /* ---------- App Detail Page ---------- */
  function renderDetail(root) {
    const app = getActiveApp();
    if (!app) {
      root.innerHTML = `
        <div class="empty-state">
          <h3>App not found</h3>
          <p>This app listing doesn't exist or was moved.</p>
          <button class="btn btn-primary btn-sm" id="btn-back-home">Back to CK Play</button>
        </div>
      `;
      root.querySelector('#btn-back-home')?.addEventListener('click', () => navigate('#apps'));
      return;
    }

    const installedMap = getInstalledMap();
    const eff = getEffectiveInstallState(app, installedMap);
    const hasUpdate = eff.hasUpdate;
    const canOpenNative = eff.nativeDetected && !hasUpdate;
    const isAndroid = app.platform === 'android';

    const qrTargetUrl = state.qrMode === 'apk' ? getAppPublicApkUrl(app) : getAppShareUrl(app);
    const qrSvg = window.CKQR ? window.CKQR.toSVG(qrTargetUrl, { size: 196 }) : '';

    root.innerHTML = `
      <div class="back-bar">
        <button class="btn btn-ghost btn-sm" id="btn-detail-back">
          &larr; Back to ${isAndroid ? 'Android Apps' : 'Windows Tools'}
        </button>
        <button class="btn btn-soft btn-sm" id="btn-detail-edit-console">Edit / Push Update</button>
      </div>

      <section class="detail-hero">
        <div>
          <h1 class="detail-title">${esc(app.name)}</h1>
          <div class="detail-dev">
            <span>${esc(app.developer || 'Chouaibe · Antigravity')}</span>
            <span class="detail-dev-pill">${isAndroid ? 'Verified Direct APK' : 'Windows Utility'}</span>
            ${app.liveSynced ? `<span class="detail-dev-pill">Live GitHub Synced</span>` : ''}
          </div>

          <div class="detail-metrics">
            <div class="metric-item">
              <div class="metric-val">${esc(app.rating)} ${ICON_STAR}</div>
              <div class="metric-label">Store Rating</div>
            </div>
            <div class="metric-item">
              <div class="metric-val">v${esc(app.version)}</div>
              <div class="metric-label">Latest Version</div>
            </div>
            <div class="metric-item">
              <div class="metric-val">${esc(app.sizeLabel)}</div>
              <div class="metric-label">${isAndroid ? 'Direct APK' : 'Footprint'}</div>
            </div>
            <div class="metric-item">
              <div class="metric-val">${esc(app.downloads || 1)}+</div>
              <div class="metric-label">Installs</div>
            </div>
            <div class="metric-item">
              <div class="metric-val">${esc(app.minOs)}</div>
              <div class="metric-label">Requires</div>
            </div>
          </div>

          <div class="detail-actions">
            ${
              canOpenNative
                ? `<button class="btn btn-primary btn-lg" id="btn-detail-launch">Open App</button>
                   <button class="btn btn-soft" id="btn-detail-install">${ICON_DOWNLOAD} Reinstall APK</button>`
                : `<button class="btn btn-primary btn-lg" id="btn-detail-install">
                    ${ICON_DOWNLOAD}
                    ${
                      isAndroid
                        ? hasUpdate
                          ? `Update to v${esc(app.version)} APK`
                          : `Install APK (${esc(app.sizeLabel)})`
                        : `Download ${esc(app.fileName || app.name)}`
                    }
                  </button>`
            }
            <button class="btn btn-secondary" id="btn-detail-share">
              ${ICON_SHARE} Share with Friends
            </button>
            ${
              app.sourceUrl
                ? `<a href="${esc(app.sourceUrl)}" target="_blank" rel="noopener" class="btn btn-ghost">GitHub Source ↗</a>`
                : ''
            }
          </div>
          ${
            eff.installed
              ? `<p style="margin:12px 0 0;font-size:13px;color:var(--text-secondary);">${eff.nativeDetected ? 'Installed on this Android device:' : 'Last downloaded on this device:'} <strong>v${esc(eff.installedVersion)}</strong>${eff.installedAt ? ` (${formatDate(eff.installedAt)})` : ''}</p>`
              : ''
          }
        </div>

        <img src="${esc(app.icon)}" alt="${esc(app.name)}" class="detail-icon-large" />
      </section>

      <div class="detail-grid">
        <div>
          ${
            isAndroid
              ? `
            <section class="detail-card">
              <h2>Quick 1-Tap Android Install <span class="detail-card-date">No zip file needed</span></h2>
              <div class="steps-grid">
                <div class="step-box">
                  <div class="step-num">1</div>
                  <h3>Tap Install APK</h3>
                  <p>Downloads <code>${esc(app.fileName)}</code> directly over HTTPS.</p>
                </div>
                <div class="step-box">
                  <div class="step-num">2</div>
                  <h3>Open File</h3>
                  <p>Tap "Open" on the download banner once finished.</p>
                </div>
                <div class="step-box">
                  <div class="step-num">3</div>
                  <h3>Tap Install</h3>
                  <p>Allow browser installs once if asked, then enjoy!</p>
                </div>
              </div>
            </section>
          `
              : ''
          }

          ${
            app.installCommand
              ? `
            <section class="detail-card">
              <h2>One-Line Quick Install Command</h2>
              <p style="margin:0 0 10px;font-size:13.5px;color:var(--text-secondary);">Paste directly into PowerShell or Terminal:</p>
              <div class="code-box">
                <code>${esc(app.installCommand)}</code>
                <button class="btn btn-soft btn-sm" id="btn-copy-cmd">Copy</button>
              </div>
            </section>
          `
              : ''
          }

          <section class="detail-card">
            <h2>What's new <span class="detail-card-date">v${esc(app.version)} · ${formatDate(app.releaseDate)}</span></h2>
            <ul class="bullet-list">
              ${(app.whatsNew || ['Initial release on CK Play.']).map((item) => `<li>${esc(item)}</li>`).join('')}
            </ul>
          </section>

          <section class="detail-card">
            <h2>About this app</h2>
            <p style="margin:0;color:var(--text-secondary);font-size:14.5px;line-height:1.65;">${esc(app.description)}</p>
            ${
              app.highlights && app.highlights.length
                ? `
              <div class="highlight-grid">
                ${app.highlights
                  .map(
                    (h) => `
                  <div class="highlight-item">
                    ${ICON_CHECK}
                    <span>${esc(h)}</span>
                  </div>
                `
                  )
                  .join('')}
              </div>
            `
                : ''
            }
            ${
              app.tags && app.tags.length
                ? `<div class="tag-row">${app.tags.map((t) => `<span class="tag-pill">${esc(t)}</span>`).join('')}</div>`
                : ''
            }
          </section>

          ${
            app.releaseHistory && app.releaseHistory.length > 1
              ? `
            <section class="detail-card">
              <h2>Version History <span class="detail-card-date">GitHub Releases</span></h2>
              ${app.releaseHistory
                .map(
                  (rel) => `
                <div class="release-row">
                  <div>
                    <strong>${esc(rel.name)}</strong>
                    <div style="font-size:12.5px;color:var(--text-secondary);">
                      ${esc(rel.tag)} · ${formatDate(rel.date)} ${rel.sizeLabel ? `· ${esc(rel.sizeLabel)}` : ''}
                    </div>
                  </div>
                  <a href="${esc(rel.downloadUrl)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Download</a>
                </div>
              `
                )
                .join('')}
            </section>
          `
              : ''
          }
        </div>

        <aside>
          <section class="detail-card qr-card">
            <h2 style="justify-content:center;">Scan on Phone</h2>
            <div class="qr-mode-tabs">
              <button class="qr-mode-btn ${state.qrMode === 'page' ? 'active' : ''}" data-qrmode="page">App Page</button>
              <button class="qr-mode-btn ${state.qrMode === 'apk' ? 'active' : ''}" data-qrmode="apk">Direct ${isAndroid ? 'APK' : 'File'}</button>
            </div>
            <div class="qr-box">${qrSvg}</div>
            <p class="qr-caption">
              ${
                state.qrMode === 'apk'
                  ? `Point your Android camera here to download <strong>${esc(app.fileName)}</strong> straight to your phone.`
                  : `Scan to open <strong>${esc(app.name)}</strong> on CK Play or share with a friend.`
              }
            </p>
            <button class="btn btn-soft btn-sm" id="btn-copy-qr-url">Copy ${state.qrMode === 'apk' ? 'Direct Download' : 'App Page'} URL</button>
          </section>

          <section class="detail-card">
            <h2>App Info &amp; Verification</h2>
            <div class="info-table">
              <div class="info-row">
                <span class="info-key">Category</span>
                <span class="info-val">${esc(app.category)}</span>
              </div>
              <div class="info-row">
                <span class="info-key">File</span>
                <span class="info-val" style="font-family:var(--font-mono);font-size:12px;">${esc(app.fileName || '—')}</span>
              </div>
              ${
                app.packageId
                  ? `
                <div class="info-row">
                  <span class="info-key">Package ID</span>
                  <span class="info-val" style="font-family:var(--font-mono);font-size:12px;">${esc(app.packageId)}</span>
                </div>
              `
                  : ''
              }
              <div class="info-row">
                <span class="info-key">Updated</span>
                <span class="info-val">${formatDate(app.releaseDate)}</span>
              </div>
              <div class="info-row">
                <span class="info-key">Distribution</span>
                <span class="info-val">${app.githubRepo ? 'GitHub Releases' : 'CK Play CDN'}</span>
              </div>
            </div>

            ${
              app.sha256
                ? `
              <div style="margin-top:14px;">
                <div style="font-size:12px;color:var(--text-secondary);margin-bottom:6px;font-weight:600;">SHA-256 Checksum</div>
                <div class="code-box">
                  <code>${esc(app.sha256)}</code>
                  <button class="btn btn-ghost btn-sm" id="btn-copy-sha">Copy</button>
                </div>
              </div>
            `
                : ''
            }
          </section>
        </aside>
      </div>
    `;

    root.querySelector('#btn-detail-back')?.addEventListener('click', () => {
      navigate(isAndroid ? '#apps' : '#windows');
    });
    root.querySelector('#btn-detail-launch')?.addEventListener('click', () => launchNativeApp(app));
    root.querySelector('#btn-detail-install')?.addEventListener('click', () => triggerInstall(app));
    root.querySelector('#btn-detail-share')?.addEventListener('click', () => {
      if (isNativeAndroidApp()) {
        window.CKPlayNative.shareText(
          `Install ${app.name} on CK Play`,
          `Download ${app.name} v${app.version} directly on Android (no zip): ${getAppShareUrl(app)}`
        );
      } else {
        openShareModal(
          `Share ${app.name}`,
          getAppShareUrl(app),
          `Send this link to friends so they can install ${app.name} v${app.version} directly.`
        );
      }
    });
    root.querySelector('#btn-detail-edit-console')?.addEventListener('click', () => {
      state.consoleEditingId = app.id;
      navigate('#console');
    });
    root.querySelector('#btn-copy-cmd')?.addEventListener('click', () => {
      copyToClipboard(app.installCommand, 'Install command copied!');
    });
    root.querySelector('#btn-copy-sha')?.addEventListener('click', () => {
      copyToClipboard(app.sha256, 'SHA-256 checksum copied!');
    });
    root.querySelector('#btn-copy-qr-url')?.addEventListener('click', () => {
      copyToClipboard(qrTargetUrl, 'URL copied!');
    });
    root.querySelectorAll('[data-qrmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.qrMode = btn.dataset.qrmode;
        render();
      });
    });
  }

  /* ---------- Updates & Installed Tracker ---------- */
  function renderUpdates(root) {
    const installedMap = getInstalledMap();
    const pending = getPendingUpdates();
    const installedIds = Object.keys(installedMap);
    const recentApps = [...state.apps].sort((a, b) =>
      String(b.releaseDate || '').localeCompare(String(a.releaseDate || ''))
    );

    root.innerHTML = `
      <div class="section-header">
        <div>
          <h1 class="section-title">Installed &amp; Updates</h1>
          <p class="section-sub">Tracks apps installed on this device and alerts you when a newer GitHub release drops.</p>
        </div>
        <button class="btn btn-soft btn-sm" id="btn-check-updates">Check for Updates</button>
      </div>

      ${
        pending.length > 0
          ? `
        <h2 style="font-family:var(--font-display);font-size:17px;margin:0 0 12px;color:var(--brand);">
          Updates Available (${pending.length})
        </h2>
        <div class="updates-list">
          ${pending
            .map(
              (app) => `
            <div class="update-item">
              <div class="update-item-left" style="cursor:pointer;" data-open-id="${esc(app.id)}">
                <img src="${esc(app.icon)}" alt="${esc(app.name)}" />
                <div>
                  <strong>${esc(app.name)}</strong>
                  <div style="font-size:13px;color:var(--text-secondary);">
                    Installed v${esc(installedMap[app.id].version)} &rarr; <strong style="color:var(--brand);">v${esc(app.version)}</strong> · ${esc(app.sizeLabel)}
                  </div>
                </div>
              </div>
              <button class="btn btn-primary btn-sm" data-install-id="${esc(app.id)}">Update</button>
            </div>
          `
            )
            .join('')}
        </div>
      `
          : `
        <div class="install-strip" style="margin-bottom:28px;">
          <div class="install-strip-left">
            <div>
              <h2 class="install-strip-title">${installedIds.length > 0 ? 'All your apps are up to date' : 'No installs tracked on this device yet'}</h2>
              <p class="install-strip-desc">${installedIds.length > 0 ? `Tracking ${installedIds.length} downloaded app(s) on this browser.` : 'Once you tap Install on any app, CK Play remembers your version and alerts you here when updates arrive.'}</p>
            </div>
          </div>
          <button class="btn btn-soft btn-sm" id="btn-browse-apps">Browse Apps</button>
        </div>
      `
      }

      <h2 style="font-family:var(--font-display);font-size:18px;margin:0 0 14px;">Recent Store Releases</h2>
      <div class="updates-list">
        ${recentApps
          .map(
            (app) => `
          <div class="update-item">
            <div class="update-item-left" style="cursor:pointer;" data-open-id="${esc(app.id)}">
              <img src="${esc(app.icon)}" alt="${esc(app.name)}" />
              <div>
                <strong>${esc(app.name)}</strong>
                <span class="stat-pill" style="margin-left:6px;">v${esc(app.version)}</span>
                <div style="font-size:13px;color:var(--text-secondary);margin-top:2px;">
                  ${formatDate(app.releaseDate)} · ${esc(app.sizeLabel)} · ${app.platform === 'android' ? 'Android APK' : 'Windows'}
                </div>
              </div>
            </div>
            <button class="btn btn-secondary btn-sm" data-install-id="${esc(app.id)}">
              ${app.platform === 'android' ? 'Install APK' : 'Download'}
            </button>
          </div>
        `
          )
          .join('')}
      </div>
    `;

    root.querySelector('#btn-check-updates')?.addEventListener('click', () => runGitHubSync(true));
    root.querySelector('#btn-browse-apps')?.addEventListener('click', () => navigate('#apps'));
    bindCardActions(root);
  }

  /* ---------- Publisher Console (Google Play Console inside CK Play) ---------- */
  function renderConsole(root) {
    const editingApp = state.consoleEditingId
      ? state.apps.find((a) => a.id === state.consoleEditingId)
      : null;

    const hasToken = Boolean(window.CKGitHub?.getSavedToken());

    root.innerHTML = `
      <div class="section-header">
        <div>
          <h1 class="section-title">CK Play Publisher Console</h1>
          <p class="section-sub">Publish new Android APKs or push version updates directly to your live store — or tell Antigravity "publish this app to CK Play".</p>
        </div>
        ${editingApp ? `<button class="btn btn-ghost btn-sm" id="btn-console-new">+ New App Instead</button>` : ''}
      </div>

      <div class="console-layout">
        <section class="console-panel">
          <h2>${editingApp ? `Update ${esc(editingApp.name)}` : 'Publish New App or APK'}</h2>
          <p class="console-lead">Drop an <code>.apk</code> file below to auto-detect size &amp; SHA-256, or paste a direct GitHub Release APK link.</p>

          <div class="dropzone" id="apk-dropzone">
            <input type="file" id="apk-file-input" accept=".apk,.exe,.bat,.zip" class="hidden" />
            <p class="dropzone-title" id="dropzone-title">
              ${
                state.droppedApkFile
                  ? `Selected: ${esc(state.droppedApkFile.name)} (${window.CKGitHub.formatBytes(state.droppedApkFile.size)})`
                  : 'Drop your .apk file here or click to browse'
              }
            </p>
            <p class="dropzone-sub">Uploaded directly to <code>chouaibe-k/ck-play/apks/</code> when publishing live (up to 48 MB).</p>
          </div>

          <form id="publish-form" class="form-grid">
            <div class="form-field">
              <label for="f-name">App Name *</label>
              <input class="form-control" id="f-name" required placeholder="e.g. IslamFlow" value="${esc(editingApp?.name || '')}" />
            </div>

            <div class="form-field">
              <label for="f-version">Version *</label>
              <input class="form-control" id="f-version" required placeholder="1.0.0" value="${esc(editingApp?.version || '1.0.0')}" />
            </div>

            <div class="form-field">
              <label for="f-platform">Platform</label>
              <select class="form-control" id="f-platform">
                <option value="android" ${editingApp?.platform !== 'windows' ? 'selected' : ''}>Android APK</option>
                <option value="windows" ${editingApp?.platform === 'windows' ? 'selected' : ''}>Windows / Desktop</option>
              </select>
            </div>

            <div class="form-field">
              <label for="f-category">Category</label>
              <select class="form-control" id="f-category">
                ${['Tools & Utilities', 'Media & Video', 'Security', 'Productivity', 'System & OS', 'Lifestyle']
                  .map((c) => `<option value="${c}" ${editingApp?.category === c ? 'selected' : ''}>${c}</option>`)
                  .join('')}
              </select>
            </div>

            <div class="form-field full">
              <label for="f-subtitle">Short Tagline *</label>
              <input class="form-control" id="f-subtitle" required placeholder="One-line pitch shown on store cards" value="${esc(editingApp?.subtitle || '')}" />
            </div>

            <div class="form-field full">
              <label for="f-download-url">Direct APK / Download URL (optional if dropping file above)</label>
              <input class="form-control" id="f-download-url" placeholder="https://github.com/chouaibe-k/.../releases/download/v1.0.0/app.apk" value="${esc(editingApp?.downloadUrl || '')}" />
            </div>

            <div class="form-field">
              <label for="f-github-repo">Auto-Sync GitHub Repo (optional)</label>
              <input class="form-control" id="f-github-repo" placeholder="chouaibe-k/my-app" value="${esc(editingApp?.githubRepo || '')}" />
            </div>

            <div class="form-field">
              <label for="f-icon">Icon Path or URL</label>
              <input class="form-control" id="f-icon" placeholder="assets/icons/ck-play-192.png" value="${esc(editingApp?.icon || 'assets/icons/ck-play-192.png')}" />
            </div>

            <div class="form-field full">
              <label for="f-description">About This App</label>
              <textarea class="form-control" id="f-description" placeholder="Describe features, permissions, and how it helps users...">${esc(editingApp?.description || '')}</textarea>
            </div>

            <div class="form-field full">
              <label for="f-whats-new">What's New (one bullet per line)</label>
              <textarea class="form-control" id="f-whats-new" placeholder="Initial direct APK release on CK Play&#10;Performance improvements">${esc((editingApp?.whatsNew || []).join('\n'))}</textarea>
            </div>

            <div class="form-field full">
              <div class="console-actions">
                <button type="submit" class="btn btn-primary" id="btn-publish-live">
                  Publish Live to GitHub Pages
                </button>
                <button type="button" class="btn btn-secondary" id="btn-preview-local">
                  Preview in Storefront
                </button>
                <button type="button" class="btn btn-ghost" id="btn-export-json">
                  Export apps.json
                </button>
              </div>
              <div id="console-status" class="console-status hidden"></div>
            </div>
          </form>
        </section>

        <aside style="display:flex;flex-direction:column;gap:18px;">
          <section class="console-panel">
            <h2 style="font-size:17px;">GitHub Live Publish Key</h2>
            <p class="console-lead" style="margin-bottom:14px;">
              Stored <strong>only in your browser's localStorage</strong> (never uploaded). Create a fine-grained GitHub token with <code>Contents: Read &amp; Write</code> on <code>chouaibe-k/ck-play</code>.
            </p>
            <div class="form-field">
              <input type="password" class="form-control" id="f-gh-token" placeholder="github_pat_..." value="${esc(window.CKGitHub.getSavedToken())}" />
            </div>
            <div style="display:flex;gap:8px;margin-top:10px;">
              <button class="btn btn-soft btn-sm" id="btn-save-token">${hasToken ? 'Update Token' : 'Save Token'}</button>
              ${hasToken ? `<button class="btn btn-ghost btn-sm" id="btn-clear-token">Remove</button>` : ''}
            </div>
          </section>

          <section class="console-panel">
            <h2 style="font-size:17px;">Push Update to Existing App</h2>
            <p class="console-lead" style="margin-bottom:12px;">Click any app to pre-fill the publisher form:</p>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${state.apps
                .map(
                  (a) => `
                <div class="quick-edit-item" data-edit-id="${esc(a.id)}">
                  <div class="quick-edit-left">
                    <img src="${esc(a.icon)}" alt="" />
                    <div style="min-width:0;">
                      <div style="font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(a.name)}</div>
                      <div style="font-size:12px;color:var(--text-secondary);">v${esc(a.version)} · ${esc(a.sizeLabel)}</div>
                    </div>
                  </div>
                  <span style="font-size:12px;color:var(--brand);font-weight:600;">Edit</span>
                </div>
              `
                )
                .join('')}
            </div>
          </section>

          <section class="console-panel">
            <h2 style="font-size:17px;">Zero-Touch Antigravity Publish</h2>
            <p class="console-lead" style="margin-bottom:10px;">
              Whenever Antigravity builds a new Android app for you, just say:
            </p>
            <div class="code-box">
              <code>Publish this APK to my CK Play store</code>
              <button class="btn btn-ghost btn-sm" id="btn-copy-prompt">Copy</button>
            </div>
          </section>
        </aside>
      </div>
    `;

    // Bind Console events
    const dropzone = root.querySelector('#apk-dropzone');
    const fileInput = root.querySelector('#apk-file-input');

    const handleFile = (file) => {
      if (!file) return;
      state.droppedApkFile = file;
      const title = root.querySelector('#dropzone-title');
      if (title) {
        title.textContent = `Selected: ${file.name} (${window.CKGitHub.formatBytes(file.size)})`;
      }
      const nameInput = root.querySelector('#f-name');
      if (nameInput && !nameInput.value.trim()) {
        nameInput.value = file.name.replace(/\.apk$/i, '').replace(/[-_]+/g, ' ');
      }
      showToast(`Loaded ${file.name} (${window.CKGitHub.formatBytes(file.size)})`);
    };

    dropzone?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', (e) => handleFile(e.target.files?.[0]));
    dropzone?.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone?.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      handleFile(e.dataTransfer?.files?.[0]);
    });

    root.querySelector('#btn-console-new')?.addEventListener('click', () => {
      state.consoleEditingId = null;
      state.droppedApkFile = null;
      render();
    });

    root.querySelectorAll('[data-edit-id]').forEach((item) => {
      item.addEventListener('click', () => {
        state.consoleEditingId = item.dataset.editId;
        state.droppedApkFile = null;
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    root.querySelector('#btn-save-token')?.addEventListener('click', () => {
      const val = root.querySelector('#f-gh-token')?.value || '';
      window.CKGitHub.saveToken(val);
      showToast('GitHub token saved locally in this browser.');
      render();
    });

    root.querySelector('#btn-clear-token')?.addEventListener('click', () => {
      window.CKGitHub.saveToken('');
      showToast('GitHub token removed.');
      render();
    });

    root.querySelector('#btn-copy-prompt')?.addEventListener('click', () => {
      copyToClipboard('Publish this APK to my CK Play store', 'Prompt copied!');
    });

    const buildAppFromForm = () => {
      const name = root.querySelector('#f-name').value.trim();
      const version = root.querySelector('#f-version').value.trim() || '1.0.0';
      const platform = root.querySelector('#f-platform').value;
      const category = root.querySelector('#f-category').value;
      const subtitle = root.querySelector('#f-subtitle').value.trim();
      const downloadUrl = root.querySelector('#f-download-url').value.trim();
      const githubRepo = root.querySelector('#f-github-repo').value.trim();
      const icon = root.querySelector('#f-icon').value.trim() || 'assets/icons/ck-play-192.png';
      const description = root.querySelector('#f-description').value.trim() || subtitle;
      const whatsNew = root
        .querySelector('#f-whats-new')
        .value.split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      const id =
        editingApp?.id ||
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') ||
        `app-${Date.now()}`;

      const fileName =
        state.droppedApkFile?.name ||
        downloadUrl.split('/').pop() ||
        `${id}-v${version}.${platform === 'android' ? 'apk' : 'exe'}`;

      return {
        ...(editingApp || {}),
        id,
        name,
        subtitle,
        developer: 'Chouaibe · Antigravity',
        platform,
        category,
        version,
        releaseDate: new Date().toISOString().slice(0, 10),
        sizeBytes: state.droppedApkFile?.size || editingApp?.sizeBytes || 0,
        sizeLabel: state.droppedApkFile
          ? window.CKGitHub.formatBytes(state.droppedApkFile.size)
          : editingApp?.sizeLabel || 'Direct',
        minOs: platform === 'android' ? 'Android 8.0+' : 'Windows 10 / 11',
        rating: editingApp?.rating || 5.0,
        downloads: editingApp?.downloads || 1,
        icon,
        downloadUrl: downloadUrl || `apks/${fileName}`,
        fileName,
        githubRepo: githubRepo || undefined,
        sourceUrl: githubRepo ? `https://github.com/${githubRepo}` : editingApp?.sourceUrl,
        whatsNew: whatsNew.length ? whatsNew : [`Released v${version} on CK Play.`],
        description,
      };
    };

    const setStatus = (msg, isError = false) => {
      const box = root.querySelector('#console-status');
      if (!box) return;
      box.textContent = msg;
      box.classList.toggle('error', isError);
      box.classList.remove('hidden');
    };

    root.querySelector('#btn-preview-local')?.addEventListener('click', () => {
      const form = root.querySelector('#publish-form');
      if (!form.reportValidity()) return;
      const appObj = buildAppFromForm();
      const idx = state.apps.findIndex((a) => a.id === appObj.id);
      if (idx >= 0) state.apps[idx] = appObj;
      else state.apps.unshift(appObj);
      showToast(`Previewing ${appObj.name} in storefront!`);
      navigate(`#app/${encodeURIComponent(appObj.id)}`);
    });

    root.querySelector('#btn-export-json')?.addEventListener('click', () => {
      const form = root.querySelector('#publish-form');
      if (root.querySelector('#f-name').value.trim()) {
        if (!form.reportValidity()) return;
        const appObj = buildAppFromForm();
        const idx = state.apps.findIndex((a) => a.id === appObj.id);
        if (idx >= 0) state.apps[idx] = appObj;
        else state.apps.unshift(appObj);
      }
      const cleanApps = state.apps.map(({ releaseHistory, liveSynced, ...rest }) => rest);
      const blob = new Blob(
        [JSON.stringify({ store: { ...state.store, updatedAt: new Date().toISOString() }, apps: cleanApps }, null, 2)],
        { type: 'application/json' }
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'apps.json';
      a.click();
      URL.revokeObjectURL(url);
      showToast('Downloaded updated apps.json!');
    });

    root.querySelector('#publish-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const newApp = buildAppFromForm();
      const btn = root.querySelector('#btn-publish-live');
      if (btn) btn.disabled = true;

      try {
        const { updatedPayload } = await window.CKGitHub.publishAppToGitHub({
          storeMeta: state.store,
          catalogApps: state.apps,
          newApp,
          apkFile: state.droppedApkFile,
          onProgress: (msg) => setStatus(msg, false),
        });
        state.store = updatedPayload.store;
        state.apps = updatedPayload.apps;
        state.droppedApkFile = null;
        state.consoleEditingId = null;
        showToast(`${newApp.name} v${newApp.version} published live!`);
      } catch (err) {
        setStatus(err.message || 'Publish failed.', true);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  /* ---------- GitHub Live Sync ---------- */
  async function runGitHubSync(force = false) {
    const btn = document.getElementById('btn-sync');
    const footerStatus = document.getElementById('sync-status-text');
    btn?.classList.add('spinning');
    try {
      state.apps = await window.CKGitHub.syncCatalogReleases(state.apps, force);
      updateUpdatesBadge();
      const syncedCount = state.apps.filter((a) => a.liveSynced).length;
      if (footerStatus && syncedCount > 0) {
        footerStatus.textContent = `Live GitHub Releases synced (${syncedCount} repos)`;
      }
      if (force) showToast('Synced latest GitHub Releases!');
      render();
    } catch {
      if (force) showToast('Offline — showing cached catalog.');
    } finally {
      btn?.classList.remove('spinning');
    }
  }

  /* ---------- Global Chrome Bindings ---------- */
  function bindHeaderControls() {
    document.querySelectorAll('.nav-tab, .mobile-nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const route = btn.dataset.route;
        if (route) navigate(`#${route}`);
      });
    });

    const searchInput = document.getElementById('search-input');
    const searchClear = document.getElementById('search-clear');

    searchInput?.addEventListener('input', () => {
      state.searchQuery = searchInput.value;
      searchClear?.classList.toggle('hidden', !state.searchQuery);
      if (state.route !== 'apps' && state.route !== 'windows') {
        state.route = 'apps';
        syncNavActiveState();
      }
      render();
    });

    searchClear?.addEventListener('click', () => {
      state.searchQuery = '';
      if (searchInput) searchInput.value = '';
      searchClear.classList.add('hidden');
      render();
    });

    document.addEventListener('keydown', (e) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchInput?.focus();
      }
    });

    document.getElementById('btn-sync')?.addEventListener('click', () => runGitHubSync(true));

    document.getElementById('btn-share-store')?.addEventListener('click', () => {
      openShareModal(
        'Share CK Play Store',
        getShareBaseUrl(),
        'Share this link or QR code with friends so they can install your apps directly on Android.'
      );
    });

    document.getElementById('footer-install-help')?.addEventListener('click', openInstallGuideModal);
  }

  /* ---------- PWA Registration ---------- */
  function initPWA() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredPwaPrompt = e;
      if (state.route === 'apps') render();
    });

    if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // ignore SW registration failures on local previews
      });
    }
  }

  /* ---------- Boot ---------- */
  async function boot() {
    initTheme();
    bindModals();
    bindHeaderControls();
    initPWA();

    window.addEventListener('hashchange', () => {
      parseHash();
      render();
    });

    try {
      const res = await fetch('data/apps.json', { cache: 'no-cache' });
      const data = await res.json();
      state.store = data.store || {};
      state.apps = data.apps || [];
    } catch (err) {
      document.getElementById('app-root').innerHTML = `
        <div class="empty-state">
          <h3>Could not load app catalog</h3>
          <p>${esc(err.message)}</p>
        </div>
      `;
      return;
    }

    parseHash();
    updateUpdatesBadge();
    render();

    // Background sync latest GitHub releases
    runGitHubSync(false);
  }

  boot();
})();
