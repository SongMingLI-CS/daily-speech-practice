// Built with the guest bundle. Leave the old page and recorder running
// until the last client has closed. Do not intercept credentials or APIs.
const root = self.registration.scope;
const namespace = "daily-practice-static:" + root + ":";
const cacheName = namespace + "__PRACTICE_VERSION__";
const manifest = "__PRACTICE_FILES__";
const urls = new Map(
  Object.entries(manifest).map(([item, digest]) => [new URL(item, root).href, digest]),
);
const index = new URL("index.html", root).href;
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      // A static host may serve a "successful" HTML fallback for a missing
      // file, or new HTML with yesterday's script. Verify the entire set
      // before opening a new cache. The active version stays untouched.
      const files = await Promise.all(
        Array.from(urls, async ([url, expected]) => {
          const request = new Request(url, { cache: "reload", credentials: "omit", redirect: "error" });
          const response = await fetch(request);
          if (response.status !== 200) throw new Error("Static file unavailable");
          const hash = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
          const actual = Array.from(new Uint8Array(hash), (byte) =>
            byte.toString(16).padStart(2, "0"),
          ).join("");
          if (actual !== expected) throw new Error("Static version mismatch");
          return [request, response];
        }),
      );
      try {
        const cache = await caches.open(cacheName);
        for (const [request, response] of files) await cache.put(request, response);
      } catch (error) {
        await caches.delete(cacheName);
        throw error;
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(namespace) && key !== cacheName) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("authorization") || request.headers.has("range"))
    return;
  const url = new URL(request.url);
  // Chromium can preserve the client fragment in a navigation request.
  // Hash-based routes all show the same static shell.
  url.hash = "";
  const key = url.href === root ? index : url.href;
  if (!urls.has(key)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName);
      const cached = await cache.match(key);
      return cached || fetch(request);
    })(),
  );
});
