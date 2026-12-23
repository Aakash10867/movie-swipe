// Movie Swipe service worker: push notifications + the app's own files kept on the phone, so it opens instantly.
//
// How the files are kept (the "app shell", like an installed app):
// - Every open is served from the copy on the phone, with no network wait. A few seconds after the app is up, the page asks
//   this worker to check GitHub for newer files (cheap: unchanged files answer "304 not modified"). If anything changed,
//   the whole set is downloaded into a NEW copy and swapped in at once, so the next open gets the new version, never a mix
//   of old and new files. A running page keeps using the copy it opened with (lazily loaded files included).
// - Anything not in FILES (and every other site: Supabase, TMDB, CDNs) goes to the network as before.
//
// Ways out if something ever goes wrong:
// - Open the app with ?fresh=1 (or tap "Reload fresh" on the stuck-screen pill): the saved copy is dropped and everything
//   loads from the network; a fresh copy is saved again afterwards.
// - Kill switch: set OFF = true and push. Phones fetch sw.js itself fresh on every open (it is never cached), the new
//   worker deletes the saved copies and stops serving files, and the app is back to loading everything from the network.
const OFF = false;

const FILES = [
  "index.html", "style.css", "supabase.js", "app.js", "mix.js", "topics.js", "gesture.js", "roomicon.js", "sound.js",
  "usher/brief.js", "usher/funnel.js", "usher/feel.js", "usher/sorter.js", "usher/talk.js", "usher/lostfound.js", "manifest.json", "icon.svg", "icon-192.png", "moves.js", "vendor/motion.js",
];
const PREFIX = "ms-shell-";              // ms-shell-<time>: one complete copy of FILES
const DONE = "__complete";               // written last, so a half-filled copy is never used
const scope = () => self.registration.scope;
const key = (f) => new URL(f, scope()).href;
const used = new Map();                  // page (client id) -> the copy it opened with

async function current() {
  const names = (await caches.keys()).filter((n) => n.startsWith(PREFIX)).sort().reverse();
  for (const n of names) if (await (await caches.open(n)).match(key(DONE))) return n;
  return null;
}

// Check every file against GitHub; if any changed (or there is no copy yet), save the whole set as a new copy.
let refreshing = null;
function refresh() {
  if (OFF) return Promise.resolve(false);
  return (refreshing ||= (async () => {
    const cur = await current();
    const fresh = await Promise.all(FILES.map((f) => fetch(key(f), { cache: "no-cache" }).catch(() => null)));
    if (!fresh[0]?.ok || !fresh[3]?.ok) return false;              // offline or the site is down: keep what we have
    let changed = !cur;
    if (cur) {
      const c = await caches.open(cur);
      for (let i = 0; i < FILES.length && !changed; i++) {
        if (!fresh[i]?.ok) continue;
        const old = await c.match(key(FILES[i]));
        if (!old || (await fresh[i].clone().text()) !== (await old.text())) changed = true;
      }
    }
    if (!changed) return false;
    let stamp = Date.now();
    const have = await caches.keys();
    while (have.includes(PREFIX + stamp)) stamp++;                 // never write into a copy a page may be using
    const name = PREFIX + stamp, c = await caches.open(name);
    await Promise.all(FILES.map((f, i) => (fresh[i]?.ok ? c.put(key(f), fresh[i]) : null)));
    await c.put(key(DONE), new Response(new Date().toISOString()));
    // keep the newest two copies (an open page may still be using the older one); drop the rest
    const names = (await caches.keys()).filter((n) => n.startsWith(PREFIX)).sort().reverse();
    await Promise.all(names.slice(2).map((n) => caches.delete(n)));
    if (cur) for (const w of await self.clients.matchAll({ type: "window" })) w.postMessage({ type: "update-ready" });
    return true;
  })().catch((e) => { console.warn("sw refresh", e); return false; }).finally(() => { refreshing = null; }));
}

const dropAll = async () => Promise.all((await caches.keys()).filter((n) => n.startsWith(PREFIX)).map((n) => caches.delete(n)));

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(refresh().catch(() => {}));          // first copy; never blocks the install if it fails
});
self.addEventListener("activate", (e) => e.waitUntil((OFF ? dropAll() : Promise.resolve()).then(() => self.clients.claim())));
self.addEventListener("message", (e) => {
  if (e.data?.type === "refresh") e.waitUntil(refresh());
});

self.addEventListener("fetch", (e) => {
  if (OFF) return;
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url), base = new URL(scope());
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  const rel = url.pathname.slice(base.pathname.length);
  if (req.mode === "navigate") {
    if (rel !== "" && rel !== "index.html") return;
    if (url.searchParams.has("fresh")) { e.respondWith(dropAll().then(() => fetch(req))); return; }
    e.respondWith(serve(req, "index.html", null, e.resultingClientId));
    return;
  }
  if (!FILES.includes(rel)) return;
  e.respondWith(serve(req, rel, e.clientId));
});

// the saved file from the copy this page opened with; the network if there is no copy (or anything at all goes wrong)
async function serve(req, file, clientId, newClientId) {
  try {
    const name = (clientId && used.get(clientId)) || await current();
    if (name) {
      const hit = await (await caches.open(name)).match(key(file));
      if (hit) { if (newClientId) used.set(newClientId, name); return hit; }
    }
  } catch (err) { console.warn("sw serve", err); }
  return fetch(req);
}

// ---------- push notifications ----------
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Movie Swipe", {
    body: d.body || "", icon: "icon-192.png", badge: "icon-192.png", tag: d.tag, renotify: !!d.tag, data: { url: d.url || "./" },
    ...(d.urgent ? { vibrate: [200, 100, 200], requireInteraction: true } : {}),
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
    for (const w of wins) if (w.url.startsWith(self.registration.scope)) { w.postMessage({ type: "open", url }); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
