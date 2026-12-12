const { createClient } = window.supabase;

const SUPABASE_URL = "https://ahqnlsefgledacliljxa.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFocW5sc2VmZ2xlZGFjbGlsanhhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcwNzY0MTYsImV4cCI6MjExMjY1MjQxNn0.EmxVbK_VHBy_PK-_KAIBdwOSchAlSGobbYfCQdOI7f0";
const IMG = "https://image.tmdb.org/t/p/";
const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };

const S = {
  user: null, room: null, rooms: [], members: [], media: "movie",
  deck: [], titles: new Map(), swipes: new Map(), // title_id -> my swipe
  others: new Map(),           // title_id -> [{user_id,status,liked}]
  refilling: false, lib: "want", seenMatches: new Set(JSON.parse(store.get("seenMatches") || "[]")),
};

// ---------- helpers ----------
function show(id) { for (const s of ["login", "setup", "main"]) $(s).classList.toggle("hidden", s !== id); }
let toastT; function toast(msg, ms = 2200) { const t = $("toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("hidden"), ms); }
const poster = (p, size = "w500") => (p ? IMG + size + p : "");
const nameOf = (uid) => S.members.find((m) => m.id === uid)?.name?.split(" ")[0] || "Partner";
async function fn(body) {
  const { data, error } = await sb.functions.invoke("deck", { body });
  if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch {} throw new Error(msg); }
  return data;
}

// ---------- auth ----------
const params = new URLSearchParams(location.search);
if (params.get("join")) store.set("pendingJoin", params.get("join").toUpperCase());

$("btn-google").onclick = () => sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } });
$("btn-logout").onclick = async () => { await sb.auth.signOut(); location.reload(); };

sb.auth.onAuthStateChange((_e, session) => {
  const u = session?.user || null;
  if (u?.id === S.user?.id) return;
  S.user = u;
  if (u) setTimeout(boot, 0); else show("login");
});

async function boot() {
  if (location.search || location.hash) history.replaceState(null, "", location.pathname);
  const pending = store.get("pendingJoin");
  if (pending) {
    store.set("pendingJoin", null);
    const { data, error } = await sb.rpc("join_room", { room_code: pending });
    if (error) toast("Couldn't join: " + error.message); else store.set("room", data.id);
  }
  await loadRooms();
  if (!S.rooms.length) return show("setup");
  const want = store.get("room");
  await openRoom(S.rooms.find((r) => r.id === want) || S.rooms[0]);
}

async function loadRooms() {
  const { data } = await sb.from("room_members").select("rooms(*)").eq("user_id", S.user.id);
  S.rooms = (data || []).map((d) => d.rooms).filter(Boolean);
}

// ---------- rooms ----------
$("btn-create").onclick = async () => {
  const { data, error } = await sb.rpc("create_room", { room_name: $("new-room-name").value.trim() || "Movie night" });
  if (error) return toast(error.message);
  await loadRooms(); openRoom(data);
};
$("btn-join").onclick = async () => {
  const { data, error } = await sb.rpc("join_room", { room_code: $("join-code").value.trim() });
  if (error) return toast(error.message);
  await loadRooms(); openRoom(data);
};
$("btn-new-room").onclick = () => show("setup");

let channel;
async function openRoom(room) {
  S.room = room; store.set("room", room.id);
  show("main");
  $("room-title").textContent = room.name; $("room-name2").textContent = room.name;
  $("room-code").textContent = room.code; $("taste").value = room.taste_notes || "";
  const { data: mem, error: memErr } = await sb.from("room_members").select("user_id").eq("room_id", room.id);
  if (memErr) toast("Couldn't load room: " + memErr.message, 4000);
  const ids = (mem || []).map((m) => m.user_id);
  if (!ids.includes(S.user.id)) ids.push(S.user.id);
  const { data: profs } = await sb.from("profiles").select("id, name, avatar_url").in("id", ids);
  S.members = ids.map((id) => { const p = (profs || []).find((x) => x.id === id); return { id, name: p?.name || "Someone", avatar: p?.avatar_url }; });
  renderMembers(); renderRoomList();
  await loadSwipes();
  await loadDeck();
  if (channel) sb.removeChannel(channel);
  channel = sb.channel("swipes-" + room.id)
    .on("postgres_changes", { event: "*", schema: "public", table: "swipes" }, onRemoteSwipe)
    .subscribe();
}

function renderMembers() {
  $("members").innerHTML = S.members.map((m) =>
    `<div class="member">${m.avatar ? `<img src="${esc(m.avatar)}" referrerpolicy="no-referrer">` : `<div class="av">${esc(m.name[0])}</div>`}${esc(m.name)}${m.id === S.user.id ? " (you)" : ""}</div>`
  ).join("") + (S.members.length < 2 ? `<div class="muted small">Waiting for your partner — tap Invite.</div>` : "");
}
function renderRoomList() {
  $("room-list").innerHTML = S.rooms.map((r) =>
    `<div class="room-item"><span>${esc(r.name)} <span class="muted">· ${r.code}</span></span>${r.id === S.room?.id ? '<span class="muted">current</span>' : `<button class="btn btn-dark sm" data-room="${r.id}">Open</button>`}</div>`).join("");
  $("room-list").querySelectorAll("[data-room]").forEach((b) => b.onclick = () => openRoom(S.rooms.find((r) => r.id === b.dataset.room)));
}
$("btn-invite").onclick = async () => {
  const url = `${location.origin}${location.pathname}?join=${S.room.code}`;
  const text = `Join my Movie Swipe room "${S.room.name}" 🍿`;
  if (navigator.share) { try { await navigator.share({ title: "Movie Swipe", text, url }); } catch {} }
  else { await navigator.clipboard.writeText(`${text} ${url}`); toast("Invite link copied"); }
};
$("btn-taste").onclick = async () => {
  const { error } = await sb.from("rooms").update({ taste_notes: $("taste").value }).eq("id", S.room.id);
  if (error) return toast(error.message);
  S.room.taste_notes = $("taste").value; toast("Saved");
};
$("btn-refill").onclick = () => { refill(true); toast("Asking for fresh picks…"); showTab("swipe"); };

// ---------- data ----------
async function loadSwipes() {
  const ids = S.members.map((m) => m.id);
  const { data, error } = await sb.from("swipes").select("*, titles(*)").in("user_id", ids);
  if (error) toast("Couldn't load your swipes: " + error.message, 4000);
  S.swipes.clear(); S.others.clear(); S.titles = S.titles || new Map();
  for (const s of data || []) {
    if (s.titles) S.titles.set(s.title_id, s.titles);
    if (s.user_id === S.user.id) S.swipes.set(s.title_id, s);
    else { const a = S.others.get(s.title_id) || []; a.push(s); S.others.set(s.title_id, a); }
  }
  updateBadge();
}

async function loadDeck() {
  const { data } = await sb.from("room_deck").select("reason, added_at, titles!inner(*)").eq("room_id", S.room.id)
    .eq("titles.media_type", S.media).order("added_at", { ascending: false }).limit(300);
  S.titles = S.titles || new Map();
  const rows = (data || []).filter((d) => !S.swipes.has(d.titles.id));
  for (const d of rows) S.titles.set(d.titles.id, d.titles);
  // partner already wants it → show first
  const pWant = (id) => (S.others.get(id) || []).some((o) => o.status === "want") ? 1 : 0;
  const shown = JSON.parse(store.get("shown-" + S.user.id) || "{}");
  rows.sort((a, b) => pWant(b.titles.id) - pWant(a.titles.id) || (shown[a.titles.id] || 0) - (shown[b.titles.id] || 0));
  S.deck = rows.map((d) => ({ ...d.titles, reason: d.reason }));
  renderDeck();
  if (S.deck.length < 6) refill();
}

async function refill(force) {
  if (S.refilling) return;
  S.refilling = true; if (!S.deck.length) renderDeck();
  const media = S.media;
  try {
    const r = await fn({ action: "refill", room_id: S.room.id, media_type: media, count: 12 });
    if (media === S.media) {
      const before = S.deck.length; S.refilling = false; await loadDeck();
      if (force && S.deck.length === before) toast("No new picks right now");
    }
  } catch (e) { toast("Couldn't load picks: " + e.message, 4000); }
  S.refilling = false; if (!S.deck.length) renderDeck();
}

// ---------- deck UI ----------
function cardHTML(t) {
  const partner = (S.others.get(t.id) || []).find((o) => o.status === "want");
  const prov = t.providers?.stream?.length ? "Stream: " + t.providers.stream.slice(0, 3).join(", ") : t.providers?.rent?.length ? "Rent: " + t.providers.rent.slice(0, 2).join(", ") : "";
  const len = t.runtime ? (t.media_type === "movie" ? `${Math.floor(t.runtime / 60)}h ${t.runtime % 60}m` : `${t.runtime}m eps`) : "";
  return `<div class="shade"></div>
    ${partner ? `<div class="partner">${esc(nameOf(partner.user_id))} wants this ♥</div>` : ""}
    <div class="stamp want">WANT</div><div class="stamp no">NOPE</div><div class="stamp seen">SEEN IT</div><div class="stamp maybe">MAYBE</div>
    <div class="info">
      <div class="t">${esc(t.title)}</div>
      <div class="meta">${t.year ? `<span>${t.year}</span>` : ""}${t.rating ? `<span class="star">★ ${t.rating}</span>` : ""}${len ? `<span>${len}</span>` : ""}<span>${esc((t.genres || []).slice(0, 3).join(" · "))}</span></div>
      ${t.reason ? `<div class="reason">✨ ${esc(t.reason)}</div>` : ""}
      <div class="ov">${esc(t.overview)}</div>
      ${prov ? `<div class="prov">${esc(prov)}</div>` : ""}
    </div>`;
}

function renderDeck() {
  const d = $("deck"); d.innerHTML = "";
  if (!S.deck.length) {
    d.innerHTML = `<div class="empty">${S.refilling ? `<div class="spinner"></div><div>Finding ${S.media === "movie" ? "films" : "series"} you'll both like…</div>` : `<div style="font-size:40px">🎞️</div><div>You're all caught up.</div><button class="btn btn-red sm" id="btn-more">Get more picks</button>`}</div>`;
    const b = $("btn-more"); if (b) b.onclick = () => refill(true);
    return;
  }
  const [top, next] = S.deck;
  if (next) { const c = document.createElement("div"); c.className = "card back"; c.style.backgroundImage = `url(${poster(next.poster_path)})`; c.innerHTML = cardHTML(next); d.appendChild(c); }
  const c = document.createElement("div"); c.className = "card"; c.style.backgroundImage = `url(${poster(top.poster_path)})`; c.innerHTML = cardHTML(top);
  const shown = JSON.parse(store.get("shown-" + S.user.id) || "{}"); shown[top.id] = Date.now(); store.set("shown-" + S.user.id, JSON.stringify(shown));
  d.appendChild(c); drag(c, top);
  // preload
  for (const t of S.deck.slice(2, 5)) { const i = new Image(); i.src = poster(t.poster_path); }
}

function drag(el, t) {
  let sx = 0, sy = 0, dx = 0, dy = 0, down = false, moved = false;
  const stamps = { right: el.querySelector(".stamp.want"), left: el.querySelector(".stamp.no"), up: el.querySelector(".stamp.seen"), down: el.querySelector(".stamp.maybe") };
  el.addEventListener("pointerdown", (e) => { down = true; moved = false; sx = e.clientX; sy = e.clientY; el.setPointerCapture(e.pointerId); el.style.transition = "none"; });
  el.addEventListener("pointermove", (e) => {
    if (!down) return; dx = e.clientX - sx; dy = e.clientY - sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
    el.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
    const dir = dirOf(dx, dy, 0);
    for (const [k, s] of Object.entries(stamps)) s.style.opacity = k === dir ? Math.min(1, Math.max(Math.abs(dx), Math.abs(dy)) / 110) : 0;
  });
  const end = () => {
    if (!down) return; down = false;
    if (!moved) { el.classList.toggle("open"); return; }
    const dir = dirOf(dx, dy, 100);
    if (dir) return fling(el, dir, t);
    el.style.transition = "transform .25s"; el.style.transform = ""; Object.values(stamps).forEach((s) => (s.style.opacity = 0));
  };
  el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
function dirOf(dx, dy, th) {
  if (Math.abs(dx) >= Math.abs(dy)) return dx > th ? "right" : dx < -th ? "left" : null;
  return dy < -th ? "up" : dy > th ? "down" : null;
}
const DIR_ACT = { right: "want", left: "no", up: "watched", down: "maybe" };
const ACT_DIR = { want: "right", no: "left", watched: "up", maybe: "down" };

function fling(el, dir, t) {
  const x = { right: 600, left: -600, up: 0, down: 0 }[dir], y = { up: -900, down: 900, right: 60, left: 60 }[dir];
  el.style.transition = "transform .3s ease-out"; el.style.transform = `translate(${x}px, ${y}px) rotate(${x / 20}deg)`;
  el.querySelector(`.stamp.${{ right: "want", left: "no", up: "seen", down: "maybe" }[dir]}`).style.opacity = 1;
  setTimeout(() => decide(t, DIR_ACT[dir]), 220);
}

document.querySelectorAll(".act").forEach((b) => b.onclick = () => {
  const top = S.deck[0]; if (!top) return;
  const el = $("deck").querySelector(".card:not(.back)"); fling(el, ACT_DIR[b.dataset.act], top);
});

async function decide(t, status) {
  S.deck.shift(); renderDeck();
  if (S.deck.length < 5) refill();
  await saveSwipe(t, status, null);
  if (status === "watched") askLiked(t);
}

async function saveSwipe(t, status, liked) {
  const row = { user_id: S.user.id, title_id: t.id, status, liked, updated_at: new Date().toISOString() };
  S.swipes.set(t.id, { ...row, titles: t }); S.titles.set(t.id, t);
  const { error } = await sb.from("swipes").upsert(row);
  if (error) toast("Save failed: " + error.message);
  if (status === "want" && (S.others.get(t.id) || []).some((o) => o.status === "want")) matchPop(t);
  updateBadge();
}

function askLiked(t) {
  sheet(`<div class="sh-head"><img src="${poster(t.poster_path, "w185")}"><div><h3>${esc(t.title)}</h3><div class="muted">Did you like it?</div></div></div>
    <div class="opts"><button class="btn btn-dark" data-l="1">👍 Liked it</button><button class="btn btn-dark" data-l="0">👎 Didn't</button></div>
    <button class="btn btn-ghost" data-l="">Skip</button>`, (v) => { if (v !== "") saveSwipe(t, "watched", v === "1"); });
}

function sheet(html, onPick) {
  $("sheet-body").innerHTML = html; $("sheet").classList.remove("hidden");
  $("sheet-body").querySelectorAll("[data-l]").forEach((b) => b.onclick = () => { $("sheet").classList.add("hidden"); onPick(b.dataset.l); });
}
$("sheet").onclick = (e) => { if (e.target.id === "sheet") $("sheet").classList.add("hidden"); };

function matchPop(t) {
  $("mp-img").src = poster(t.poster_path, "w342"); $("mp-name").textContent = t.title; $("match-pop").classList.remove("hidden");
  if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
}

async function onRemoteSwipe(p) {
  const s = p.new; if (!s?.user_id || s.user_id === S.user.id || !S.members.some((m) => m.id === s.user_id)) return;
  const a = (S.others.get(s.title_id) || []).filter((o) => o.user_id !== s.user_id); a.push(s); S.others.set(s.title_id, a);
  if (s.status === "want" && S.swipes.get(s.title_id)?.status === "want") {
    let t = S.titles.get(s.title_id);
    if (!t) { const { data } = await sb.from("titles").select("*").eq("id", s.title_id).single(); t = data; if (t) S.titles.set(t.id, t); }
    if (t) { toast(`💞 New match: ${t.title}`, 3500); }
  }
  updateBadge();
}

// ---------- matches & library ----------
function matchIds() {
  return [...S.swipes.values()].filter((s) => s.status === "want" && (S.others.get(s.title_id) || []).some((o) => o.status === "want")).map((s) => s.title_id);
}
function updateBadge() {
  const n = matchIds().filter((id) => !S.seenMatches.has(id)).length;
  $("match-badge").textContent = n; $("match-badge").classList.toggle("hidden", !n);
}
function tile(t, tag) {
  return `<div class="tile" data-id="${esc(t.id)}">${t.poster_path ? `<img loading="lazy" src="${poster(t.poster_path, "w342")}">` : ""}${tag ? `<div class="tag">${tag}</div>` : ""}<div class="cap">${esc(t.title)}</div></div>`;
}
function renderMatches() {
  const ids = matchIds(); ids.forEach((id) => S.seenMatches.add(id)); store.set("seenMatches", JSON.stringify([...S.seenMatches])); updateBadge();
  const list = ids.map((id) => S.titles.get(id)).filter((t) => t && t.media_type === S.media);
  $("matches").innerHTML = list.length ? list.map((t) => tile(t)).join("") : `<div class="none">No matches yet.<br>When you both swipe ♥ on the same ${S.media === "movie" ? "film" : "series"}, it shows up here.</div>`;
  bindTiles($("matches"));
}
function renderLibrary() {
  const f = { want: (s) => s.status === "want", maybe: (s) => s.status === "maybe", liked: (s) => s.status === "watched" && s.liked !== false, disliked: (s) => s.status === "watched" && s.liked === false, no: (s) => s.status === "no" }[S.lib];
  const list = [...S.swipes.values()].filter(f).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((s) => S.titles.get(s.title_id)).filter((t) => t && t.media_type === S.media);
  const ptag = (id) => { const o = (S.others.get(id) || [])[0]; return o ? { want: "♥", maybe: "?", no: "✕", watched: o.liked === false ? "👎" : "👁" }[o.status] + " " + esc(nameOf(o.user_id)) : ""; };
  $("library").innerHTML = list.length ? list.map((t) => tile(t, ptag(t.id))).join("") : `<div class="none">Nothing here yet.</div>`;
  bindTiles($("library"));
}
$("lib-chips").querySelectorAll("button").forEach((b) => b.onclick = () => {
  $("lib-chips").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); S.lib = b.dataset.lib; renderLibrary();
});
function bindTiles(root) { root.querySelectorAll(".tile").forEach((el) => el.onclick = () => titleSheet(S.titles.get(el.dataset.id))); }

function titleSheet(t) {
  if (!t) return;
  const mine = S.swipes.get(t.id);
  const others = (S.others.get(t.id) || []).map((o) => `${esc(nameOf(o.user_id))}: ${o.status === "watched" ? (o.liked === false ? "watched 👎" : "watched 👍") : o.status}`).join(" · ");
  const prov = t.providers?.stream?.length ? `Stream on ${t.providers.stream.join(", ")}` : t.providers?.rent?.length ? `Rent on ${t.providers.rent.join(", ")}` : "";
  sheet(`<div class="sh-head"><img src="${poster(t.poster_path, "w185")}"><div><h3>${esc(t.title)} <span class="muted">${t.year || ""}</span></h3>
      <div class="muted small">${t.rating ? "★ " + t.rating + " · " : ""}${esc((t.genres || []).join(", "))}</div>
      ${others ? `<div class="small" style="margin-top:6px">${others}</div>` : ""}
      ${prov ? `<div class="small muted" style="margin-top:6px">${esc(prov)}</div>` : ""}</div></div>
    <div class="ov">${esc(t.overview)}</div>
    <div class="muted small">Move to:</div>
    <div class="opts">
      <button class="btn btn-dark" data-l="want">♥ Want</button><button class="btn btn-dark" data-l="maybe">? Maybe</button>
      <button class="btn btn-dark" data-l="liked">👍 Watched, liked</button><button class="btn btn-dark" data-l="disliked">👎 Watched, didn't</button>
      <button class="btn btn-dark" data-l="no">✕ Not for me</button>${mine ? `<button class="btn btn-dark" data-l="del">↺ Back to deck</button>` : ""}
    </div>`, async (v) => {
      if (v === "del") { S.swipes.delete(t.id); await sb.from("swipes").delete().eq("user_id", S.user.id).eq("title_id", t.id); await loadDeck(); }
      else if (v === "liked" || v === "disliked") await saveSwipe(t, "watched", v === "liked");
      else await saveSwipe(t, v, null);
      renderLibrary(); renderMatches(); toast("Updated");
    });
}

// ---------- search / add ----------
$("btn-search").onclick = doSearch;
$("search-q").onkeydown = (e) => { if (e.key === "Enter") doSearch(); };
async function doSearch() {
  const q = $("search-q").value.trim(); if (!q) return;
  $("search-results").innerHTML = `<div class="muted small">Searching…</div>`;
  try {
    const { results } = await fn({ action: "search", query: q, media_type: S.media });
    $("search-results").innerHTML = results.length ? results.map((r) => `<div class="sr"><img src="${poster(r.poster_path, "w92")}"><div class="n">${esc(r.title)} <span class="muted">${r.year}</span></div>
      <div class="btns"><button class="btn btn-dark sm" data-add="${r.tmdb_id}">+ Deck</button><button class="btn btn-dark sm" data-seen="${r.tmdb_id}">Seen</button></div></div>`).join("")
      : `<div class="muted small">No results.</div>`;
    $("search-results").querySelectorAll("[data-add]").forEach((b) => b.onclick = async () => {
      b.disabled = true; await fn({ action: "add", tmdb_id: b.dataset.add, media_type: S.media, room_id: S.room.id }); b.textContent = "Added ✓"; loadDeck();
    });
    $("search-results").querySelectorAll("[data-seen]").forEach((b) => b.onclick = async () => {
      b.disabled = true; const { title } = await fn({ action: "add", tmdb_id: b.dataset.seen, media_type: S.media }); askLiked(title); b.textContent = "✓";
    });
  } catch (e) { $("search-results").innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
}

// ---------- tabs & media ----------
function showTab(name) {
  document.querySelectorAll(".bottom button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  for (const t of ["swipe", "matches", "library", "room"]) $("tab-" + t).classList.toggle("hidden", t !== name);
  if (name === "matches") renderMatches();
  if (name === "library") renderLibrary();
}
document.querySelectorAll(".bottom button").forEach((b) => b.onclick = () => showTab(b.dataset.tab));
$("media-seg").querySelectorAll("button").forEach((b) => b.onclick = () => {
  if (S.media === b.dataset.media) return;
  $("media-seg").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  S.media = b.dataset.media; S.refilling = false; loadDeck(); renderMatches(); renderLibrary();
});

// initial
const { data: { session } } = await sb.auth.getSession();
if (!session) show("login");

// ---------- install prompt (Android APK / iPhone Add to Home Screen) ----------
(function installPrompt() {
  const APK = "https://github.com/Aakash10867/movie-swipe/releases/download/apk-latest/MovieSwipe.apk";
  if (document.referrer.startsWith("android-app://")) store.set("inApp", "1");
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone || store.get("inApp");
  if (standalone || store.get("installDismissed")) return;
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  if (!isIOS && !isAndroid) return;
  const html = isAndroid
    ? `<div class="sh-head"><img src="icon-192.png" style="width:64px;border-radius:14px"><div><h3>Get the Movie Swipe app</h3><div class="muted small">Opens full-screen, right from your home screen.</div></div></div>
       <a class="btn btn-red" style="text-align:center;text-decoration:none" href="${APK}">Download for Android</a>
       <div class="muted small">After it downloads, tap the file → if asked, allow installing from this source → Install.</div>
       <button class="btn btn-ghost" data-l="">Not now</button>`
    : `<div class="sh-head"><img src="icon-192.png" style="width:64px;border-radius:14px"><div><h3>Add Movie Swipe to your Home Screen</h3><div class="muted small">It then opens like an app, full-screen.</div></div></div>
       <div class="ov">1. Open this page in <b>Safari</b>.<br>2. Tap the <b>Share</b> button <span style="font-size:18px">⬆︎</span> (bottom of the screen, or top-right on iPad).<br>3. Scroll down and tap <b>Add to Home Screen</b>.<br>4. Tap <b>Add</b>. Open Movie Swipe from the new icon.</div>
       <button class="btn btn-dark" data-l="">Got it</button>`;
  const tryShow = () => $("sheet").classList.contains("hidden") ? sheet(html, () => store.set("installDismissed", "1")) : setTimeout(tryShow, 3000);
  setTimeout(tryShow, 1200);
})();
