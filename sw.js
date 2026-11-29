// Offline support: app files are cached; online, the newest version is fetched first.
const CACHE = "pages-purse-v14";
const SHELL = ["./", "index.html", "app.js", "config.js", "manifest.json", "icon-180.png", "icon-192.png", "icon-512.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  const isShell = url.origin === location.origin;
  const isSdk = url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/");
  if (!isShell && !isSdk) return; // Firebase, Google & Drive traffic goes straight to the network
  e.respondWith(
    // app files: always ask the server for the newest copy (GitHub Pages lets browsers reuse files for 10 minutes)
    fetch(isShell ? new Request(url.href, { cache: "no-cache", credentials: "same-origin" }) : e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
