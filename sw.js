// Villicus — Service Worker (the cache name below is its version)
// ─────────────────────────────────────────────────────────────────────────────
// FIX v2.8:
//   • Removed external CDN URLs from SHELL.
//     cache.add() on CDN URLs during install caused PWABuilder's test runner
//     to hang forever because the audit environment blocks or delays external
//     fetches, and the SW install event never settled cleanly.
//     External libs (xlsx, jsPDF, html2canvas, Leaflet) are now cached lazily
//     on first real network fetch via the stale-while-revalidate handler below.
//   • Added plans-v2.js to SHELL (was missing — app broke offline).
//   • Bumped cache name so old broken SW is evicted on first load.
//   • tests/sw-shell.test.js checks that every local script and stylesheet in index.html is listed in SHELL,
//     so a new file cannot be forgotten again. Bump CACHE whenever SHELL or any listed file changes.
// ─────────────────────────────────────────────────────────────────────────────

const CACHE = 'villicus-shell-v58';

// Inside the Capacitor Android app the page is served from https://localhost
// (no port). The APK already contains every file, so a service worker there
// only causes harm: its cache-first strategy keeps serving the OLD app.js /
// index.html from before an app update, so fixes never reach the phone.
// In that environment this worker removes every cache, unregisters itself and
// reloads the page once. (A plain website / PWA keeps the normal behaviour.)
const IS_NATIVE_APP = self.location.hostname === 'localhost' && !self.location.port;

// Local app-shell assets ONLY — NO external CDN URLs.
const SHELL = [
  '/',
  '/index.html',
  '/style.css',
  '/theme-adapter.js',
  '/app.js',
  '/khata.js',
  '/bank-statement.js',
  '/personal-expenses.js',
  '/harvest-flow.js',
  '/seed-grain.js',
  '/partner-reconciliation.js',
  '/engine.js',
  '/plans-v2.js',
  '/lazy-libs.js',
  '/a11y.js',
  '/crop-tracker.js',
  '/settings.js',
  '/units.js',
  '/cloud-merge.js',
  '/cloud-sync.js',
  '/live-updates.js',
  '/reports.js',
  '/analytics-insights.js',
  '/live-update-config.js',
  '/vendor/capacitor.js',
  '/vendor/capacitor-live-update.js',
  '/price-book.js',
  '/input-purchases.js',
  '/farm-knowledge-data.js',
  '/farm-knowledge.js',
  '/climate-timing.js',
  '/farm-operations.js',
  '/livestock-core.js',
  '/livestock.js',
  '/livestock-intelligence.js',
  '/farm-advisor.js',
  '/crop-calendar.js',
  '/knowledge/crop-intelligence-database/villicus-crop-knowledge.json',
  '/knowledge/crop-intelligence-database/crop-operation-library.json',
  '/geomeasure.html',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/leaflet.js',
  '/vendor/exports/xlsx.full.min.js',
  '/vendor/exports/jspdf.umd.min.js',
  '/vendor/exports/html2canvas.min.js',
  '/manifest.json',
  '/geomeasure-manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/icons/villicus-mark-light.svg',
  '/icons/icon-72.png',
  '/icons/icon-96.png',
  '/icons/icon-128.png',
  '/icons/icon-144.png',
  '/icons/icon-152.png',
  '/icons/icon-384.png',
  '/icons/geo-icon-96.png',
  '/icons/geo-icon-192.png',
  '/icons/geo-icon-512.png',
  '/icons/favicon.png',
];

// ── Install ───────────────────────────────────────────────────────────────────
self.addEventListener('install', e => {
  // skipWaiting FIRST — audit tools check for immediate activation.
  // Cache population continues in background; failures are non-fatal.
  self.skipWaiting();
  if (IS_NATIVE_APP) return;

  e.waitUntil(
    caches.open(CACHE).then(c =>
      Promise.allSettled(
        SHELL.map(url =>
          c.add(url).catch(err =>
            console.warn('[SW ' + CACHE + '] Could not cache:', url, err)
          )
        )
      )
    )
  );
});

// ── Activate ─────────────────────────────────────────────────────────────────
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    if (IS_NATIVE_APP) {
      await Promise.all(keys.map(k => caches.delete(k)));
      await self.registration.unregister();
      const wins = await self.clients.matchAll({ type: 'window' });
      for (const c of wins) {
        if (c.frameType === 'top-level') { try { await c.navigate(c.url); } catch (_) { /* non-critical: ignored */ } }
      }
      return;
    }
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// ── Fetch strategy ────────────────────────────────────────────────────────────
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // Native app: never intercept — always use the files packaged in the APK
  if (IS_NATIVE_APP) return;

  // Only handle GET
  if (e.request.method !== 'GET') return;

  // Only handle http/https
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // ── Map tiles: network-first (tile providers change URLs constantly) ────────
  const isTile =
    url.hostname.includes('google.com') ||
    url.hostname.includes('arcgisonline.com') ||
    url.hostname.includes('arcgis.com') ||
    url.hostname.includes('tile.openstreetmap.org') ||
    url.hostname.includes('opentopomap.org') ||
    url.hostname.includes('cartocdn.com');

  if (isTile) {
    e.respondWith(
      fetch(e.request).catch(() => caches.match(e.request))
    );
    return;
  }

  // ── Weather API: network-only with offline JSON fallback ────────────────────
  if (url.hostname.includes('open-meteo.com')) {
    e.respondWith(
      fetch(e.request).catch(() =>
        new Response(
          JSON.stringify({ error: 'offline' }),
          { headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
    return;
  }

  // Knowledge data is versioned independently of the app shell. Always ask
  // GitHub for the current database; the app keeps its own validated offline
  // copy in local storage and must not be pinned to a stale service-worker hit.
  if (url.hostname === 'raw.githubusercontent.com' && /\/knowledge\/crop-intelligence-database\/(villicus-crop-knowledge|crop-operation-library)\.json$/.test(url.pathname)) {
    e.respondWith(fetch(e.request, {cache:'no-store'}).catch(() => caches.match(e.request)));
    return;
  }

  // ── App code (html/js/css/json): network-first so updates always arrive ─────
  if (
    url.origin === self.location.origin &&
    !url.pathname.startsWith('/vendor/') &&
    !url.pathname.startsWith('/icons/')
  ) {
    e.respondWith(
      fetch(e.request).then(response => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return response;
      }).catch(() =>
        caches.match(e.request, { ignoreSearch: true }).then(hit =>
          hit || (e.request.destination === 'document'
            ? caches.match('/index.html', { ignoreSearch: true })
            : undefined)
        )
      )
    );
    return;
  }

  // ── Everything else (shell + CDN libs): cache-first, populate on miss ───────
  // This is where external CDN libs (xlsx, jsPDF, Leaflet, etc.) get cached
  // on their FIRST real network fetch, with no risk of hanging SW install.
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(cached => {
      if (cached) return cached;

      return fetch(e.request).then(response => {
        // Cache valid, non-opaque responses (opaque = cross-origin no-cors)
        if (
          response &&
          response.status === 200 &&
          response.type !== 'opaque'
        ) {
          const clone = response.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return response;
      }).catch(() => {
        // Offline fallback: serve index.html for navigation requests
        if (e.request.destination === 'document') {
          return caches.match('/index.html', { ignoreSearch: true });
        }
        // For other assets (fonts, images) just fail gracefully
      });
    })
  );
});

// Background sync placeholder (future enhancement)
self.addEventListener('sync', () => {
  // No background sync needed — all data is localStorage
});
