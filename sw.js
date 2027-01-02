/* Timekeeper service worker — the app shell held offline, Web Push, and a new
   version offered rather than imposed.

   PRECACHE is rewritten at build time with the hashed filenames Vite emits,
   which is also what makes this file differ between builds — the only signal a
   browser uses to decide a worker has changed. */
const BUILD = '2f9cc7729898';
const PRECACHE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png",
  "./apple-touch-icon.png",
  "./assets/Ads-DARWYss1.js",
  "./assets/AssignTasks-ChvR6PTz.js",
  "./assets/Attendance-Bt16MCvm.js",
  "./assets/ClientAds-BOCSP_rV.js",
  "./assets/Crm-Bk8Md8at.js",
  "./assets/CrudModule-BOU5FIEy.js",
  "./assets/Financials-78zoP9_5.js",
  "./assets/FollowUps-CivT_Ttt.js",
  "./assets/HistoryLog-LHfNbDnj.js",
  "./assets/Inbox-CmsKdk9t.js",
  "./assets/InfluencerProfile-MV5vc_DQ.js",
  "./assets/Instagram-DoUkRNZh.js",
  "./assets/Leave-8q3Ypga8.js",
  "./assets/MarketingOverview-C5Th2PJF.js",
  "./assets/MetaHealth-BoPsHAzH.js",
  "./assets/MyPortal-CiA3tckP.js",
  "./assets/NotificationSettings-DI8XSFKS.js",
  "./assets/Notifications-CjPxp50W.js",
  "./assets/OpenShifts-B3B6Bc8J.js",
  "./assets/Payroll-VM94DyRo.js",
  "./assets/Performance-BlQqrOMe.js",
  "./assets/PurchaseOrders-DFY39XzW.js",
  "./assets/Sales-B18zdde4.js",
  "./assets/Settings-BqlXmr1b.js",
  "./assets/Stock-DpAnwP_0.js",
  "./assets/TillSales-Dm8F7Nvp.js",
  "./assets/Valuation-Bhz6PX0z.js",
  "./assets/WhatsAppSheet-Dld-Lo-K.js",
  "./assets/calendar-days-DY87sZl5.js",
  "./assets/check-circle-2-DI6BP-W3.js",
  "./assets/chevron-up-NugJt5HF.js",
  "./assets/chevrons-up-down-CeANtetl.js",
  "./assets/file-text-Bxxw1Hgw.js",
  "./assets/getDay-7ZmLVFzg.js",
  "./assets/index-BuqJsLXQ.css",
  "./assets/index-CNIfbQbC.js",
  "./assets/labourLaw-lh5nGiqv.js",
  "./assets/locationType-BrsEIYXO.js",
  "./assets/lock-BYrycCVt.js",
  "./assets/log-in-C-UGfq6G.js",
  "./assets/map-pin-BvSJFhLH.js",
  "./assets/message-circle-BqMwkYdf.js",
  "./assets/modules-CZL8SrgR.js",
  "./assets/pencil-BnDfvO-O.js",
  "./assets/phoneRules-g-3eP6Si.js",
  "./assets/portal-xuz0BzKx.js",
  "./assets/refresh-cw-Ct2sPFhr.js",
  "./assets/roles-Dj3F5JJE.js",
  "./assets/search-Of3lA1W0.js",
  "./assets/star-DMB4gjHX.js",
  "./assets/subMonths-BgFIbjUc.js",
  "./assets/timeAway-2DUrclv-.js",
  "./assets/trash-2-D5xaonxl.js",
  "./assets/user-plus-Cp3dA0lw.js"
];
const CACHE = 'tk-' + BUILD;

/* How long a navigation waits for the server before falling back to the copy on
   the device. Long enough for a phone on a shop's connection, short enough that
   nobody is left looking at nothing. */
const SHELL_TIMEOUT_MS = 3500;

/* The files without which the app is not an app. Icons and the manifest are
   nice to have offline; the HTML and Vite's hashed JavaScript and CSS are the
   difference between a working install and a blank screen. */
const essential = (u) => u === './' || u === './index.html' || /\.(js|css)$/.test(u);

function withTimeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

self.addEventListener('install', (event) => {
  /* Deliberately no skipWaiting: the running page is asked first, so an update
     cannot replace the app underneath someone halfway through a form. */
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);

    /* Store only what the server actually returned, and wait for the write.
       Both halves of that were bugs, and together they are how a phone ended up
       serving a page whose scripts were missing. A 404 or a 503 — which is what
       GitHub Pages hands out for the seconds a deploy is landing — is a
       Response like any other, so it was cached as though it were the app. And
       because the put was never awaited, a worker killed straight after install
       (iOS does this readily) left the shell cached without the JavaScript it
       asks for. */
    const store = async (u) => {
      const res = await fetch(new Request(u, { cache: 'reload' }));
      if (!res.ok) throw new Error(u + ' -> ' + res.status);
      await c.put(u, res);
    };

    /* The shell installs completely or not at all. Failing here is the good
       outcome: the worker already running stays in charge, which is a working
       old version rather than a broken new one. */
    await Promise.all(PRECACHE.filter(essential).map(store));
    await Promise.all(PRECACHE.filter((u) => !essential(u)).map((u) => store(u).catch(() => {})));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('tk-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

/* This device is running a shell older than the site.

   Every deploy rebuilds the published branch from scratch, so the previous
   build's hashed filenames are gone from the server. A page holding on to one
   of them cannot be rescued — the script it needs does not exist anywhere any
   more. So throw the stale cache away and tell the app to start again; the
   reload lands on the build that is actually published. */
let recovering = false;
async function recoverFromStaleShell() {
  if (recovering) return;
  recovering = true;
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith('tk-')).map((k) => caches.delete(k)));
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const w of windows) { try { w.postMessage({ type: 'stale-shell' }); } catch (_e) { /* gone */ } }
}

/* What is safe to serve from a cache, and what is never.

   Everything the app reads while it runs is live business data from Supabase.
   A cached sales figure is not a faster answer, it is a wrong one, so those
   requests are cross-origin and never touched here. */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (_e) { return; }
  if (url.origin !== self.location.origin) return;         // Supabase, and anything else

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      /* The server first, with a deadline.

         This used to answer every navigation from the cache and never ask the
         server again. A phone therefore stayed on whichever build it had until
         somebody noticed the update bar and tapped it — and because each deploy
         deletes the previous build's hashed files, that shell was asking for
         JavaScript the server no longer had. The 404 came back, nothing ran,
         and the result was a white page: silent, and survivable only by using a
         browser with no service worker at all.

         Offline still opens instantly. The cached shell is the fallback, and it
         is deliberately not overwritten with what the network returns, so it
         stays paired with the assets precached alongside it. */
      try {
        const fresh = await withTimeout(fetch(req), SHELL_TIMEOUT_MS);
        if (fresh && fresh.ok) return fresh;
      } catch (_e) { /* offline, or slower than the deadline */ }

      const shell = await caches.match('./index.html');
      if (shell) return shell;
      try { return await fetch(req); }
      catch (_e) {
        return new Response('Offline, and Timekeeper is not installed on this device yet.',
          { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') await c.put(req, res.clone());
      if (res && res.status === 404 && /\.(js|css)$/.test(url.pathname)) await recoverFromStaleShell();
      return res;
    } catch (_e) {
      return new Response('', { status: 504 });
    }
  })());
});

/* ── Web Push — unchanged ────────────────────────────────────────── */
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_e) { data = { body: event.data && event.data.text() }; }
  const title = data.title || 'Timekeeper';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    data: { url: data.url || '#/inbox' },
    tag: data.tag || undefined,
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || '#/inbox';
  // normalize to a hash string like "#/purchase-orders?focus=123"
  let hash = raw.startsWith('/#') ? raw.slice(1) : raw;
  if (!hash.startsWith('#')) hash = '#' + (hash.startsWith('/') ? hash : '/' + hash);
  const scope = self.registration.scope; // https://host/timekeeper-online/
  const target = scope + hash;
  event.waitUntil((async () => {
    const cls = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of cls) {
      try { await c.focus(); } catch (_e) { /* ignore */ }
      // postMessage is what reliably re-routes an already-open PWA on iOS
      try { c.postMessage({ type: 'nav', hash }); } catch (_e) { /* ignore */ }
      try { if (c.navigate) await c.navigate(target); } catch (_e) { /* ignore */ }
      return;
    }
    await self.clients.openWindow(target);
  })());
});
