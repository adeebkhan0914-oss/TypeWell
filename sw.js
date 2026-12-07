/* Typewell service worker
 *
 * One cache per release. Bump RELEASE on every deploy: the install step fills a
 * fresh cache and the activate step deletes every older one, so nobody keeps
 * running the previous build.
 *
 * The page itself is network-first, so a deploy is visible on the very next
 * load instead of one load later. When the network is slow or gone, the cached
 * shell answers after NAV_TIMEOUT or immediately on failure.
 *
 * Everything else on this origin is stale-while-revalidate: instant from cache,
 * refreshed in the background for the next visit.
 */

const RELEASE = "2026-12-08.1"; // <-- bump this on every deploy
const CACHE = "typewell-" + RELEASE;
const CORE = ["./", "index.html", "manifest.json", "icon-192.png", "icon-512.png"];
const NAV_TIMEOUT = 4000; // ms to wait for the network before using the cached page

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(CORE.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Fetch from the network and refresh the cache copy when it answers.
function networkFirst(request) {
  return fetch(request).then((response) => {
    if (response && (response.ok || response.type === "opaque")) {
      const copy = response.clone();
      caches
        .open(CACHE)
        .then((cache) => cache.put(request, copy))
        .catch(() => {});
    }
    return response;
  });
}

function fromCache(request) {
  return caches.open(CACHE).then((cache) => cache.match(request, { ignoreSearch: true }));
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Google Fonts and anything else third-party goes straight to the network.
  if (url.origin !== self.location.origin) return;

  const isPage =
    request.mode === "navigate" ||
    (request.headers.get("accept") || "").includes("text/html");

  if (isPage) {
    event.respondWith(
      (async () => {
        const cachedPage = await fromCache(request);
        const live = networkFirst(request).catch(() => null);

        if (!cachedPage) {
          const response = await live;
          return (
            response ||
            new Response("Typewell is offline and has not been cached yet.", {
              status: 503,
              headers: { "content-type": "text/plain; charset=utf-8" },
            })
          );
        }

        const timeout = new Promise((resolve) => setTimeout(() => resolve(cachedPage), NAV_TIMEOUT));
        return (await Promise.race([live, timeout])) || cachedPage;
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cached = await fromCache(request);
      const live = networkFirst(request);
      if (cached) {
        live.catch(() => {});
        return cached;
      }
      return live;
    })()
  );
});
