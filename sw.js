// Offline support. Firebase code never changes for a version, so it comes straight from the phone.
// App files: the newest copy is fetched, but if the network is slow the saved copy opens the app
// (the new copy is still saved for next time).
const CACHE = "pages-purse-v22";
const SHELL = ["./", "index.html", "app.js", "config.js", "manifest.json", "icon-180.png", "icon-192.png", "icon-512.png"];
const WAIT = 2500;   // ms to wait for the network before opening the saved copy
let fromCacheUntil = 0;   // once the page opened from the saved copy, its other files come from there too (so they match)

self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

const put = (req, res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; };
const saved = (req) => caches.match(req, { ignoreSearch: true });

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET") return;
  const isShell = url.origin === location.origin;
  const isSdk = url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/");
  if (!isShell && !isSdk) return; // Firebase, Google & Drive traffic goes straight to the network

  if (isSdk) {   // versioned URL: the saved copy is always right
    e.respondWith(saved(req).then((hit) => hit || fetch(req).then((res) => put(req, res))));
    return;
  }

  // app files: always ask the server for the newest copy (GitHub Pages lets browsers reuse files for 10 minutes)
  const net = fetch(new Request(url.href, { cache: "no-cache", credentials: "same-origin" })).then((res) => put(req, res));
  e.waitUntil(net.catch(() => {}));   // keep saving the new copy even after the saved one was used
  const isPage = req.mode === "navigate";
  if (!isPage && Date.now() < fromCacheUntil) {   // this page load is running on the saved copy
    e.respondWith(saved(req).then((hit) => hit || net));
    return;
  }
  if (isPage) fromCacheUntil = 0;
  e.respondWith(new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done && r) { done = true; resolve(r); } };
    const timer = isPage ? setTimeout(() => saved(req).then((hit) => { if (hit && !done) fromCacheUntil = Date.now() + 15000; finish(hit); }), WAIT) : 0;
    net.then((res) => { clearTimeout(timer); finish(res); })
      .catch(() => { clearTimeout(timer); saved(req).then((hit) => finish(hit || Response.error())); });
  }));
});
