// The service worker: it lets the site open without a connection. vite.config.ts puts the lists FIRST and LATER before this file at each build:
// what every page needs, fetched at the first visit, and the license texts and the large files of the 3D view, kept once they were used. Both map a path to its version.
// The compiler is not in them, because src/worker/compiler.ts keeps that itself.
/* global FIRST, LATER */
const CACHE = "embedded-arena-site";
const ROOT = new URL("./", self.location).href;
const PAGE = "index.html";
const ALL = { ...FIRST, ...LATER };
/** The address of a file in the cache. A new version has another one, so the old and the new site never mix. */
const keyOf = (path) => `${ROOT}${path}?v=${ALL[path]}`;

async function keep(cache, path) {
  const response = await fetch(ROOT + path, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  await cache.put(keyOf(path), response);
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const missing = await Promise.all(Object.keys(FIRST).map(async (path) => ((await cache.match(keyOf(path))) ? [] : [path])));
    await Promise.all(missing.flat().map((path) => keep(cache, path)));
  })());
});

// A new version waits until no page of the old one is open. Only then does nobody need the old files any more.
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const current = new Set(Object.keys(ALL).map(keyOf));
    await Promise.all((await cache.keys()).filter(({ url }) => !current.has(url)).map((request) => cache.delete(request)));
    await self.clients.claim();
  })());
});

// The page that installed this worker had asked for some files before it, and names each one here once it has arrived.
self.addEventListener("message", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const used = event.data.map((url) => url.replace(ROOT, "")).filter((path) => Object.hasOwn(LATER, path));
    for (const path of used) if (!(await cache.match(keyOf(path)))) await keep(cache, path);
  })());
});

async function answer(request, path) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(keyOf(path));
  if (kept) return kept;
  const response = await fetch(request);
  // Without room for it the file still arrives.
  if (response.ok) await cache.put(keyOf(path), response.clone()).catch(() => {});
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const path = request.url.startsWith(ROOT) ? request.url.slice(ROOT.length).replace(/[?#].*$/, "") : "";
  if (request.method !== "GET") return;
  if (Object.hasOwn(ALL, path)) event.respondWith(answer(request, path));
  // Every address of the site is the same page. The newest one comes from the network when there is one.
  else if (request.mode === "navigate") event.respondWith(fetch(request).catch(async () => (await (await caches.open(CACHE)).match(keyOf(PAGE))) ?? Response.error()));
});
