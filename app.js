const { createClient } = window.supabase;
// five helper files, fetched side by side (not one after another, which held up every open):
// Mix = balanced-mix maths shared with the deck function (calibrated recommendations; see mix.js)
// Topics = what each person has been into lately, as themes (log-odds over TMDB keywords; see topics.js)
// G = swipe directions + the three-way "seen it" split (see gesture.js)
// RI = room icons: defaults, Noto animated emoji list, "changed 2h ago" (see roomicon.js)
// Mv = the app's one set of moves: named springs, sheet drag maths, height changes (see moves.js)
const [Mix, Topics, G, RI, Mv] = await Promise.all(["./mix.js", "./topics.js", "./gesture.js", "./roomicon.js", "./moves.js"].map((f) => import(f + "?v=" + Date.now())));

// the three seen-it answers: one set of words everywhere (gesture.js SEEN); seenLabel("meh") = "😐 Seen, meh"
const { SEEN, seenLabel, verdictOf } = G;
const SUPABASE_URL = "https://ahqnlsefgledacliljxa.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFocW5sc2VmZ2xlZGFjbGlsanhhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcwNzY0MTYsImV4cCI6MjExMjY1MjQxNn0.EmxVbK_VHBy_PK-_KAIBdwOSchAlSGobbYfCQdOI7f0";
const IMG = "https://image.tmdb.org/t/p/";
// every title column except the 768-number fingerprint (embedding), which only the server needs
const TCOLS = "id,tmdb_id,media_type,title,year,overview,poster_path,backdrop_path,rating,genres,runtime,providers,updated_at,original_language,votes,seasons,show_status,next_air,season_air,cast_names,directors,collection_id,collection_name,collection_part,cert,mature,keywords";
const MOOD_COLS = "id,room_id,label,created_at,last_used_at,labelled_at";
const labelling = new Set(); // categories being labelled right now
const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };

const S = {
  user: null, room: null, rooms: [], members: [], media: "movie",
  deck: [], titles: new Map(), swipes: new Map(), // title_id -> my swipe
  others: new Map(),           // title_id -> [{user_id,status,liked}]
  refilling: false, lib: "want", localSwipes: new Map(), seenMatches: new Set(JSON.parse(store.get("seenMatches") || "[]")),
};

// ---------- helpers ----------
// haptics (Android; iPhone's browser has none): short crisp ticks for touches, never long buzzes (Google's haptics
// guide: pick nothing over buzzy). The same kind of touch always gets the same feel.
const HAPTIC = { tick: 5, select: 8, light: 12, confirm: [10, 60, 16], match: [14, 70, 26] };
function buzz(kind) { try { if (navigator.vibrate && document.visibilityState === "visible") navigator.vibrate(HAPTIC[kind] ?? 8); } catch {} }
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const TABS = ["swipe", "matches", "search", "library", "room"];
// (Dec 16 2026, owner: search was "hidden so deep" in the Room tab) Search is its own tab now, as in Spotify, IMDb and
// JustWatch. A phone still holding an older index.html gets the tab and its tab-bar button built here, and the old
// "Add a title" card in the Room tab is taken out.
(function ensureSearchTab() {
  if (document.getElementById("tab-search")) return;
  document.getElementById("search-q")?.closest(".card-box")?.remove();
  const lib = document.getElementById("tab-library"); if (!lib) return;
  lib.insertAdjacentHTML("beforebegin", `<div class="tab hidden" id="tab-search"><div class="search-bar"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg><input id="search-q" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Films, series or people" aria-label="Search films, series or people"><button id="search-clear" class="sb-x hidden" aria-label="Clear the search">✕</button></div><div id="search-results"></div></div>`);
  document.querySelector('.bottom button[data-tab="library"]')?.insertAdjacentHTML("beforebegin", `<button data-tab="search"><span class="ic"><svg class="o" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.2"/><path d="M15.2 15.2l5 5"/></svg><svg class="f" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6"/><path d="M15.2 15.2l5 5"/></svg></span>Search</button>`);
})();
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
// a tick that draws itself (Apple Pay, Google Pay) for something saved
const TICK = `<svg class="tick-ok" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12.5l4.6 4.6L19.2 7.4"/></svg>`;
if (!IOS) document.documentElement.classList.add("droid");
// screens (sign-in, room setup, the app) fade into each other instead of swapping in one frame
function show(id) {
  const was = ["login", "setup", "main"].find((s) => !$(s).classList.contains("hidden"));
  for (const s of ["login", "setup", "main"]) $(s).classList.toggle("hidden", s !== id);
  if (was && was !== id && !calm()) $(id).animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
}
// short notes (Google's "snackbar"): slide up above the tab bar, slide away after a moment, can be swiped off sideways,
// and screen readers read them out
let toastT, toastTok = 0;
function toastShow(ms) {
  const t = $("toast"); t.setAttribute("role", "status"); t.setAttribute("aria-live", "polite");
  const tok = ++toastTok, fresh = t.classList.contains("hidden") || t.dataset.leaving;
  delete t.dataset.leaving; t.getAnimations().forEach((a) => a.cancel()); t.style.transform = ""; t.style.opacity = "";
  t.classList.remove("hidden"); clearTimeout(toastT);
  if (fresh && !calm()) t.animate([{ opacity: 0, transform: "translateY(18px) scale(.96)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
  toastT = setTimeout(() => toastHide(tok), ms);
}
function toastHide(tok = toastTok, dx = 0) {
  const t = $("toast"); if (tok !== toastTok || t.classList.contains("hidden")) return;
  clearTimeout(toastT);
  if (calm()) return t.classList.add("hidden");
  t.dataset.leaving = 1;
  const a = t.animate([{ opacity: +getComputedStyle(t).opacity || 1, transform: dx ? `translateX(${dx}px)` : "none" },
    { opacity: 0, transform: dx ? `translateX(${Math.sign(dx) * 340}px)` : "translateY(14px)" }], { duration: dx ? 200 : 180, easing: "ease-in", fill: "forwards" });
  a.onfinish = () => { if (tok === toastTok) { t.classList.add("hidden"); delete t.dataset.leaving; } a.cancel(); t.style.transform = ""; t.style.opacity = ""; };
}
function toast(msg, ms = 2200, ok = false) { const t = $("toast"); t.textContent = msg; if (ok && !calm()) t.insertAdjacentHTML("afterbegin", TICK); toastShow(ms); }
function toastUndo(msg, undo, ms = 6000) {
  const t = $("toast"); t.textContent = msg + " ";
  const b = document.createElement("button"); b.className = "undo"; b.textContent = "Undo";
  b.onclick = () => { toastHide(); undo(); };
  t.appendChild(b); toastShow(ms);
}
(function toastSwipe() { // drag a note sideways to send it off early
  const t = $("toast"); let x0 = null, dx = 0;
  t.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; x0 = e.clientX; dx = 0; clearTimeout(toastT); });
  t.addEventListener("pointermove", (e) => { if (x0 == null) return; dx = e.clientX - x0; if (Math.abs(dx) > 6) { t.style.transform = `translateX(${dx}px)`; t.style.opacity = String(1 - Math.min(0.8, Math.abs(dx) / 220)); } });
  const up = () => { if (x0 == null) return; x0 = null;
    if (Math.abs(dx) > 70) return toastHide(toastTok, dx);
    t.style.transition = "transform .3s cubic-bezier(.3,1.4,.5,1), opacity .2s"; t.style.transform = ""; t.style.opacity = "";
    setTimeout(() => { t.style.transition = ""; }, 320); const tok = toastTok; toastT = setTimeout(() => toastHide(tok), 1800); };
  t.addEventListener("pointerup", up); t.addEventListener("pointercancel", up);
})();
// plain-words errors: a short readable server message passes through, anything technical becomes a sentence
// (no full stop at the end, so it can sit inside another sentence)
function friendly(e) {
  const m = String(e?.message ?? e ?? "").trim();
  if (!navigator.onLine || /failed to fetch|networkerror|load failed|network request|fetch failed/i.test(m)) return "You seem to be offline, so check your connection and try again";
  if (/timeout|timed out|aborted/i.test(m)) return "That took too long, so try again in a moment";
  if (/jwt|refresh token|not authenticated|unauthori[sz]ed|\b401\b/i.test(m)) return "Your sign-in needs a refresh, so close and reopen the app";
  if (/\b429\b|rate limit|too many/i.test(m)) return "Too many tries at once, so wait a few seconds and try again";
  if (m && m.length <= 90 && !/[{}<>]|error|exception|undefined|null|status|edge function|\b[45]\d\d\b|code/i.test(m)) return m.replace(/[.\s]+$/, "");
  return "Something went wrong on our side, so try again";
}
// skeletons (NN/g: for a 1–10 s wait show the shape of what's coming, softly shimmering, instead of "Loading…")
const SK_FACES = Array.from({ length: 5 }, () => `<div class="face sk-face" aria-hidden="true"><i class="sk"></i><b class="skl" style="width:54px"></b><span class="skl" style="width:38px"></span></div>`).join("");
const SK_TILES = (n) => Array.from({ length: n }, () => `<div class="tile sk" aria-hidden="true"></div>`).join("");
const SK_ROWS = (n) => Array.from({ length: n }, () => `<div class="sr sk-row" aria-hidden="true"><i class="sk"></i><div class="n"><b class="skl" style="width:62%"></b><b class="skl" style="width:30%"></b></div></div>`).join("");

// lists rearrange instead of jumping (the "FLIP" trick): note where each poster was, redraw, then glide every poster
// from its old place to its new one; newcomers fade in a few at a time. Only what's on screen moves.
function flip(root, render) {
  if (!root || root.closest(".hidden") || calm()) return render();
  const sel = ".tile[data-id], .mtile[data-id]", near = (r) => r.bottom > -40 && r.top < innerHeight + 40 && r.width > 0;
  const before = new Map(), olds = new Map();
  root.querySelectorAll(sel).forEach((el) => { const r = el.getBoundingClientRect(); if (near(r) && !before.has(el.dataset.id)) { before.set(el.dataset.id, r); olds.set(el.dataset.id, el); } });
  render();
  // ones that left the list shrink and fade from where they were, instead of vanishing (Google Photos, Keep)
  const still = new Set([...root.querySelectorAll(sel)].map((el) => el.dataset.id));
  let gone = 0;
  for (const [id, r] of before) {
    if (still.has(id) || gone++ > 8) continue;
    const g = olds.get(id).cloneNode(true); g.classList.add("leaving"); g.removeAttribute("data-id");
    Object.assign(g.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: 0, zIndex: 2, pointerEvents: "none" });
    root.appendChild(g); // inside the list, so the list's own styles still apply to the copy
    g.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.82)" }], { duration: 260, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }).onfinish = () => g.remove();
  }
  let n = 0;
  root.querySelectorAll(sel).forEach((el) => {
    const r = el.getBoundingClientRect(); if (!near(r)) return;
    const b = before.get(el.dataset.id); before.delete(el.dataset.id);
    if (b) {
      const dx = b.left - r.left, dy = b.top - r.top;
      if (Math.abs(dx) + Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], { duration: 340, easing: "cubic-bezier(.2,.8,.2,1)" });
    } else el.animate([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], { duration: 240, delay: Math.min(n++, 10) * 28, easing: "ease-out", fill: "backwards" });
  });
}

// a poster grows out of the tile you tapped into the details panel (Material's "container transform", the App Store's
// card opening), and flies back into its tile when the panel closes. A copy of the poster does the flying, following
// the panel as it slides, so nothing jumps; the real image shows once the copy has landed on it and it has loaded.
let FLY = null;
function ghost(img, r, radius) {
  const g = document.createElement("img"); g.className = "fly-ghost"; g.alt = ""; g.src = img.currentSrc || img.src;
  Object.assign(g.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", borderRadius: radius });
  document.body.appendChild(g); return g;
}
function flyBetween(g, a, liveTo, ms, done) {
  const t0 = performance.now(), ease = (p) => 1 - Math.pow(1 - p, 3);
  (function step(now) {
    if (!g.isConnected) return;
    const p = Math.min(1, (now - t0) / ms), e = ease(p), b = liveTo();
    if (!b) { g.remove(); return done?.(false); }
    const x = a.left + (b.left - a.left) * e, y = a.top + (b.top - a.top) * e, sx = (a.width + (b.width - a.width) * e) / a.width, sy = (a.height + (b.height - a.height) * e) / a.height;
    g.style.transform = `translate(${x - a.left}px,${y - a.top}px) scale(${sx},${sy})`;
    if (p < 1) requestAnimationFrame(step); else done?.(true);
  })(performance.now());
}
function flyPoster(fromEl) {
  const src = fromEl?.querySelector("img"), to = $("sheet-body").querySelector(".sh-head img");
  if (calm() || !src || !to || !src.complete || !src.naturalWidth) return;
  const a = src.getBoundingClientRect(); if (!a.width) return;
  const g = ghost(src, a, "10px"), fly = FLY = { from: fromEl, to, g };
  g.classList.add("lift");
  to.classList.add("in", "now"); to.style.visibility = "hidden"; src.style.visibility = "hidden";
  flyBetween(g, a, () => to.isConnected ? to.getBoundingClientRect() : null, 380, () => {
    src.style.visibility = "";
    const land = () => { if (FLY === fly) fly.g = null; to.style.visibility = ""; g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140 }).onfinish = () => g.remove(); };
    // the panel's own poster may still be downloading: keep the copy on it until it has
    if (to.complete && to.naturalWidth) land(); else { const t = setTimeout(land, 1500); to.addEventListener("load", () => { clearTimeout(t); land(); }, { once: true }); to.addEventListener("error", () => { clearTimeout(t); land(); }, { once: true }); }
  });
}
function flyBack() { // on close: from the panel's poster back into the tile, if both are still there and the tile is on screen
  const f = FLY; FLY = null; if (!f) return;
  if (f.g) { f.g.remove(); f.to.style.visibility = ""; }
  const img = f.from?.querySelector("img");
  if (calm() || !img || !f.from.isConnected || f.from.closest(".hidden") || !f.to.isConnected || !f.to.complete) return;
  const b = img.getBoundingClientRect(), a = f.to.getBoundingClientRect();
  if (!b.width || b.bottom < 0 || b.top > innerHeight) return;
  const g = ghost(f.to, a, "8px"); f.to.style.visibility = "hidden"; img.style.visibility = "hidden";
  flyBetween(g, a, () => f.from.isConnected ? img.getBoundingClientRect() : null, 320, () => { img.style.visibility = ""; g.remove(); });
}
const poster = (p, size = "w500") => (p ? IMG + size + p : "");
const backdrop = (p, size = "w780") => (p ? IMG + size + p : "");
const nameOf = (uid) => S.members.find((m) => m.id === uid)?.name?.split(" ")[0] || "Partner";
async function fn(body, name = "deck") {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch {} throw new Error(msg); }
  return data;
}

// ---------- auth ----------
const params = new URLSearchParams(location.search);
if (params.get("join")) store.set("pendingJoin", params.get("join").toUpperCase());

$("btn-google").onclick = () => sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } });
$("btn-logout").onclick = async () => { await idb.clear(); await sb.auth.signOut(); location.reload(); };

// username-only sign in (account is created the first time a username is used)
async function usernameLogin() {
  const u = $("username").value.trim().toLowerCase();
  if (!/^[a-z0-9_.]{3,20}$/.test(u)) return toast("Use 3–20 letters, numbers, dots or underscores");
  $("btn-username").disabled = true; $("btn-username").textContent = "Signing in…";
  try {
    const { data, error } = await sb.functions.invoke("account", { body: { action: "login", username: u } });
    if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); }
    await sb.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
    toast(data.created ? `Welcome, ${u}! Account created.` : `Welcome back, ${u}`);
  } catch (e) { toast(friendly(e), 4000); }
  $("btn-username").disabled = false; $("btn-username").textContent = "Continue";
}
$("btn-username").onclick = usernameLogin;
$("username").onkeydown = (e) => { if (e.key === "Enter") usernameLogin(); };

$("btn-delete").onclick = () => {
  openSheet(`<h3>Delete your account?</h3>
    <div class="ov">This permanently deletes your profile, all your swipes and ratings, and removes you from every room. Rooms left with nobody in them are deleted too. This can't be undone.</div>
    <button class="btn btn-red" id="del-yes">Yes, delete everything</button>
    <button class="btn btn-ghost" id="del-no">Cancel</button>`);
  $("del-no").onclick = closeSheet;
  $("del-yes").onclick = async () => {
    $("del-yes").disabled = true; $("del-yes").textContent = "Deleting…";
    const { error } = await sb.functions.invoke("account", { body: { action: "delete" } });
    if (error) { $("del-yes").disabled = false; $("del-yes").textContent = "Yes, delete everything"; return toast("Couldn't delete. " + friendly(error), 4000); }
    try { localStorage.clear(); } catch {}
    await idb.clear();
    await sb.auth.signOut(); location.reload();
  };
};

// ---------- Clear my data (Dec 16 2026, owner: "deletes all your saved data like swipes and other, except log in info and
// rooms you are part of", then "can we be granular in swipes") ----------
// A Waiting row, one tick per kind of swipe (the same words as everywhere else), ticks for question-card answers and Usher
// history, and Everything. The server (clear_my_data) deletes only the
// caller's own rows; shared room things stay. The card is built here, not in index.html, because a phone can still hold an
// older index.html while this app.js is new.
const CLEAR_KINDS = [
  ["want", "♥ Want"], ["maybe", "? Maybe"], ["no", "✕ Not tonight"],
  ...G.SEEN_KEYS.map((k) => [k, seenLabel(k)]), ["unrated", seenLabel("unrated")],
];
const clearKind = (s) => s.status === "watched" ? verdictOf(s) : s.status;
(function mountClearCard() {
  if ($("btn-clear")) return;
  const acct = $("btn-delete")?.closest(".card-box"); if (!acct) return;
  acct.insertAdjacentHTML("beforebegin", `<div class="card-box">
    <h3>🧹 Clear my data</h3>
    <p class="muted small">Delete your swipes, answers or Usher history, all or some. You stay signed in and stay in your rooms.</p>
    <button id="btn-clear" class="btn btn-dark sm">Choose what to clear</button></div>`);
  $("btn-clear").onclick = openClear;
})();
// ---------- Room page (Dec 16 2026, owner: "so overwhelming… a new user can't find a single thing", then "Build it") ----------
// Laid out like WhatsApp's group info and iOS Settings: the room on top (icon, name, members · code, Invite and Switch room),
// then three short groups of rows (This room / You / Account) and Leave room in red at the bottom. Each row shows its current
// value and opens its own page, which slides in from the right; "‹ Room", a swipe from the left edge, the Room tab or the
// phone's back button bring you back. Built here from the old boxes, not in index.html, because a phone can still hold an
// older index.html while this app.js is new; the old elements are moved, so every handler on them keeps working.
const RP = { page: null, scroll: 0, settle: null };
const rpRow = (go, ico, tint, title) => `<button class="rp-row" data-go="${go}"><span class="rp-i rp-${tint}" aria-hidden="true">${ico}</span><span class="rp-t">${title}</span><span class="rp-v" id="rpv-${go}"></span><span class="rp-chev" aria-hidden="true"></span></button>`;
const rpPage = (id, title, body) => `<div class="rp-page hidden" id="rp-p-${id}" role="region" aria-label="${title}"><div class="rp-nav"><button class="rp-back" aria-label="Back to Room"><span class="rp-bchev" aria-hidden="true"></span>Room</button><b>${title}</b></div>${body}</div>`;
(function mountRoomPage() {
  const tab = $("tab-room"); if (!tab || $("rp-home")) return;
  const old = document.createElement("div"); old.id = "rp-old"; old.hidden = true;
  old.append(...tab.children); // the old boxes wait here; anything not moved below stays out of sight
  tab.insertAdjacentHTML("afterbegin", `<div class="rp-home" id="rp-home">
      <div class="rp-head">
        <div class="rp-icowrap" id="rp-icowrap"><span class="rp-pencil" aria-hidden="true">✏️</span></div>
        <h2 class="rp-name" id="rp-name"></h2>
        <div class="rp-sub"><span id="rp-count"></span> · code <b id="rp-codeslot"></b></div>
        <div class="rp-by" id="rp-by"></div>
        <div class="rp-acts" id="rp-acts"><button class="btn btn-dark" id="rp-switch"><span aria-hidden="true">🔁</span> Switch room</button></div>
      </div>
      <div class="rp-label">This room</div>
      <div class="rp-group">${rpRow("members", "👥", "green", "Members")}${rpRow("notes", "📝", "orange", "Room notes")}${rpRow("learned", "✨", "purple", "What we've learned")}${rpRow("recap", "📊", "pink", "Our year together")}</div>
      <div class="rp-label">You</div>
      <div class="rp-group">${rpRow("prefs", "🙋", "teal", "Your preferences")}${rpRow("notify", "🔔", "red", "Notifications & sound")}${rpRow("tips", "👆", "indigo", "Swipe tips")}</div>
      <div class="rp-label">Account</div>
      <div class="rp-group">${rpRow("account", "👤", "gray", "Account")}</div>
      <div class="rp-group rp-danger" id="rp-leave"></div>
      <div class="rp-foot" id="rp-leavefoot"></div>
    </div>`
    + rpPage("members", "Members", `<div class="rp-label" id="rp-mcount">Members</div><div class="rp-group" id="rp-mgroup"></div>
      <div class="rp-group"><button class="rp-row tall" id="rp-invite2"><span class="rp-i rp-green" aria-hidden="true">📨</span><span class="rp-t2"><span>Invite someone</span><small id="rp-invsub"></small></span><span class="rp-chev" aria-hidden="true"></span></button></div>`)
    + rpPage("notes", "Room notes", `<div class="rp-group rp-pad" id="rp-notesbox"></div><div class="rp-foot">Firm rules for this room. The AI follows them and never changes them.</div><div class="rp-btns" id="rp-notesbtns"></div>`)
    + rpPage("learned", "What we've learned", `<div class="rp-group rp-pad" id="rp-learnedbox"></div>`)
    + rpPage("prefs", "Your preferences", `<div class="rp-foot rp-foot-top">Used in every room you're in.</div><div id="rp-prefs"></div>`)
    + rpPage("notify", "Notifications & sound", `<div class="rp-group rp-pad" id="rp-pushbox"></div>
      <div class="rp-label">Also ping me for</div><div class="rp-group" id="rp-pings"></div>
      <div class="rp-label">Sound</div><div class="rp-group" id="rp-sound"></div>`)
    + rpPage("account", "Account", `<div class="rp-foot rp-foot-top" id="rp-who"></div><div class="rp-group" id="rp-acct"></div><div class="rp-group rp-danger" id="rp-acctdel"></div>
      <div class="rp-foot">Clearing your data keeps you signed in and in your rooms.</div>`));
  tab.append(old);
  const put = (id, where, cls, text) => { const el = $(id); if (!el) return; if (cls != null) el.className = cls; if (text != null) el.textContent = text; $(where).append(el); return el; };
  // header: the room icon, big, with a pencil (tap to change it); name; members · code; Invite and Switch room
  const ico = put("room-ico2", "rp-icowrap", "ri rp-ico"); ico?.after($("rp-icowrap").querySelector(".rp-pencil"));
  const nm = $("room-name2"); if (nm) { nm.className = "rp-name"; $("rp-name").replaceWith(nm); }
  put("room-code", "rp-codeslot"); put("icon-by", "rp-by", "");
  const inv = $("btn-invite"); if (inv) { inv.className = "btn btn-red"; inv.innerHTML = `<span aria-hidden="true">📨</span> Invite`; $("rp-acts").prepend(inv); }
  $("rp-switch").onclick = () => openRoomSheet();
  // members page
  put("members", "rp-mgroup", "rp-members");
  $("rp-invite2").onclick = () => shareInvite();
  // room notes page
  const ta = put("taste", "rp-notesbox", "input rp-ta"); if (ta) ta.rows = 5;
  put("btn-taste", "rp-notesbtns", "btn btn-red", "Save notes");
  put("btn-refill", "rp-notesbtns", "btn btn-dark", "Get fresh picks now");
  // what we've learned page
  put("learned", "rp-learnedbox"); put("learned-when", "rp-learnedbox", "muted small");
  // notifications & sound page
  put("push-state", "rp-pushbox", "rp-pushstate"); put("btn-push", "rp-pushbox", "btn btn-red", "Turn on notifications");
  for (const k of ["nt-match", "nt-rate", "nt-roundup"]) { const l = $(k)?.closest("label"); if (l) { l.className = "toggle rp-tog"; $("rp-pings").append(l); } }
  const tm = $("nt-match")?.closest("label"); if (tm?.lastChild?.nodeType === 3) tm.lastChild.textContent = " New matches";
  const tr = $("nt-roundup")?.closest("label"); if (tr?.lastChild?.nodeType === 3) tr.lastChild.textContent = " Evening round-up, 8:30 pm";
  const js = $("snd-jingle")?.closest("label"); if (js) { js.className = "toggle rp-tog"; if (js.lastChild?.nodeType === 3) js.lastChild.textContent = " Jingle on a match"; $("rp-sound").append(js); }
  // account page
  put("acct-who", "rp-who", "");
  for (const [id, t, sub] of [["btn-clear", "Clear my data", "Swipes, answers or Usher history"], ["btn-logout", "Log out", ""]]) {
    const b = $(id); if (!b) continue;
    b.className = "rp-row" + (sub ? " tall" : ""); b.innerHTML = `<span class="rp-t2"><span>${t}</span>${sub ? `<small>${sub}</small>` : ""}</span>${id === "btn-clear" ? `<span class="rp-chev" aria-hidden="true"></span>` : ""}`;
    $("rp-acct").append(b);
  }
  const del = $("btn-delete"); if (del) { del.className = "rp-row rp-red"; del.removeAttribute("style"); del.textContent = "Delete my account"; $("rp-acctdel").append(del); }
  // leave / delete the room: red rows at the bottom, as WhatsApp's Exit group
  const lv = $("btn-leave"); if (lv) { lv.className = "rp-row rp-red"; lv.textContent = "Leave room"; $("rp-leave").append(lv); }
  const dr = $("btn-delroom"); if (dr) { dr.className = "rp-row rp-red" + (dr.classList.contains("hidden") ? " hidden" : ""); dr.textContent = "Delete room for everyone"; $("rp-leave").append(dr); }
  put("leave-note", "rp-leavefoot", "");
  // rows
  $("rp-home").querySelectorAll("[data-go]").forEach((b) => b.onclick = () => {
    const go = b.dataset.go; buzz("select");
    if (go === "recap") return $("btn-recap")?.click();
    if (go === "tips") return $("btn-replay-tips")?.click();
    rpGo(go);
  });
  tab.querySelectorAll(".rp-back").forEach((b) => b.onclick = () => rpBack());
  rpEdgeSwipe();
})();
// the row values (what each row holds right now, in grey on the right)
function renderRoomPage() {
  if (!$("rp-home") || !S.room || !S.user) return;
  const set = (k, v) => { const el = $("rpv-" + k); if (el) el.textContent = v || ""; };
  const names = S.members.map((m) => m.id === S.user.id ? (S.members.length > 1 ? "You" : m.name) : m.name);
  set("members", names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", "));
  const notes = (S.room.taste_notes || "").trim().split("\n")[0];
  set("notes", notes || "None yet");
  const mine = [];
  for (const q of QUESTIONS) for (const v of ans(S.user.id, q.key) || []) mine.push(q.opts.find((o) => o[0] === v)?.[1] || v);
  set("prefs", mine.length ? mine.join(", ") : "Not set");
  const on = pushSupported() && typeof Notification !== "undefined" && Notification.permission === "granted";
  set("notify", on ? "On" : "Off");
  set("tips", "Replay");
  set("account", S.members.find((m) => m.id === S.user.id)?.name || "");
  $("rp-count").textContent = `${S.members.length} ${S.members.length === 1 ? "member" : "members"}`;
  $("rp-mcount").textContent = `${S.members.length} ${S.members.length === 1 ? "member" : "members"}`;
  $("rp-invsub").textContent = `Send the link, or share code ${S.room.code}`;
}
// open a row's page: it slides in over the room page from the right (iOS push)
function rpGo(id) {
  const tab = $("tab-room"), p = $("rp-p-" + id), home = $("rp-home"); if (!p) return;
  if (RP.page) rpBack({ instant: true });
  if (id === "prefs") editPrefs($("rp-prefs"));
  if (id === "notify") renderPushState();
  if (id === "members") renderMembers();
  if (id === "learned") renderLearned();
  RP.page = id; RP.scroll = tab.scrollTop;
  p.classList.remove("hidden");
  const settle = () => { RP.settle = null; if (RP.page !== id) return; home.classList.add("hidden"); rpDrop(p); tab.scrollTop = 0; };
  if (calm()) return settle();
  Object.assign(p.style, { top: tab.scrollTop + "px", minHeight: tab.clientHeight + "px" }); p.classList.add("lifted");
  const w = tab.clientWidth, ease = "cubic-bezier(.2,.9,.25,1)";
  const a = p.animate([{ transform: `translateX(${w}px)` }, { transform: "none" }], { duration: 340, easing: ease });
  const h = home.animate([{ transform: "none", opacity: 1 }, { transform: `translateX(${-0.25 * w}px)`, opacity: 0.6 }], { duration: 340, easing: ease, fill: "forwards" });
  RP.settle = () => { a.cancel(); h.cancel(); settle(); };
  a.onfinish = () => { if (RP.settle) RP.settle(); };
}
// put the open page over the room page, so the room shows beneath it while the page slides away
function rpLift() {
  const tab = $("tab-room"), p = $("rp-p-" + RP.page), s0 = tab.scrollTop;
  $("rp-home").classList.remove("hidden"); tab.scrollTop = RP.scroll || 0;
  const s1 = tab.scrollTop;
  Object.assign(p.style, { top: (s1 - s0) + "px", minHeight: (tab.clientHeight + s0) + "px" }); p.classList.add("lifted");
  return { p, s0 };
}
function rpDrop(p) { p.classList.remove("lifted"); p.style.top = p.style.minHeight = p.style.transform = ""; }
function rpBack(o = {}) {
  if (!RP.page) return;
  RP.settle?.();
  const tab = $("tab-room"), home = $("rp-home"), p = $("rp-p-" + RP.page);
  if (o.instant || calm() || tab.classList.contains("hidden")) {
    RP.page = null; p.classList.add("hidden"); rpDrop(p); home.classList.remove("hidden");
    if (!o.instant) tab.scrollTop = RP.scroll || 0;
    return renderRoomPage();
  }
  const lift = o.lift || rpLift(); RP.page = null; renderRoomPage();
  const w = tab.clientWidth, from = o.from || 0, ease = "cubic-bezier(.25,.8,.3,1)";
  const a = lift.p.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${w}px)` }], { duration: 260, easing: ease, fill: "forwards" });
  home.animate([{ transform: `translateX(${-0.25 * (w - from)}px)`, opacity: 0.6 + 0.4 * from / w }, { transform: "none", opacity: 1 }], { duration: 260, easing: ease });
  a.onfinish = () => { if (RP.page === lift.p.id.slice(5)) { a.cancel(); return; } lift.p.classList.add("hidden"); rpDrop(lift.p); a.cancel(); };
}
// a swipe from the left edge of a page drags it away, as on iPhone
function rpEdgeSwipe() {
  const tab = $("tab-room"), home = $("rp-home"); let d = null;
  tab.addEventListener("touchstart", (e) => {
    d = null;
    if (!RP.page || e.touches.length !== 1 || calm()) return;
    const t = e.touches[0]; if (t.clientX - tab.getBoundingClientRect().left > 28) return;
    d = { x0: t.clientX, y0: t.clientY, on: false, t: performance.now(), x: 0, v: 0 };
  }, { passive: true });
  tab.addEventListener("touchmove", (e) => {
    if (!d) return;
    const t = e.touches[0], dx = t.clientX - d.x0, dy = t.clientY - d.y0;
    if (!d.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { d = null; return; }
      if (dx < 8) return;
      RP.settle?.(); d.on = true; d.lift = rpLift(); d.w = tab.clientWidth;
    }
    const x = Math.max(0, dx), now = performance.now();
    d.v = (x - d.x) / Math.max(1, now - d.t); d.x = x; d.t = now;
    d.lift.p.style.transform = `translateX(${x}px)`;
    home.style.transform = `translateX(${-0.25 * (d.w - x)}px)`; home.style.opacity = String(0.6 + 0.4 * x / d.w);
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  const end = () => {
    if (!d?.on) { d = null; return; }
    const { lift, w, x, v } = d; d = null;
    home.style.transform = home.style.opacity = "";
    if (x > w * 0.35 || v > 0.45) return rpBack({ lift, from: x });
    const ease = "cubic-bezier(.25,.8,.3,1)";
    const a = lift.p.animate([{ transform: `translateX(${x}px)` }, { transform: "none" }], { duration: 220, easing: ease });
    home.animate([{ transform: `translateX(${-0.25 * (w - x)}px)`, opacity: 0.6 + 0.4 * x / w }, { transform: `translateX(${-0.25 * w}px)`, opacity: 0.6 }], { duration: 220, easing: ease, fill: "forwards" }).onfinish = function () { this.cancel(); };
    lift.p.style.transform = "";
    a.onfinish = () => { if (!RP.page) return; home.classList.add("hidden"); rpDrop(lift.p); tab.scrollTop = lift.s0; };
  };
  tab.addEventListener("touchend", end); tab.addEventListener("touchcancel", end);
}
async function openClear() {
  if (!S.user || S.previewUser) return;
  if (swipesPending()) return toast("Your swipes are still loading. Try again in a moment.");
  // (Dec 16 2026, owner: "so much text", and "Waiting on Preety" should be the same in every room) the Waiting row is your Want
  // and "Seen, liked it" films that nobody you share any room with has swiped yet, named after those people; no note under it
  const { data: w, error: werr } = await sb.rpc("my_waiting");
  if (werr) return toast("Couldn't open Clear my data. " + friendly(werr), 4000);
  const mine = [...S.swipes.values()];
  const count = (k) => mine.filter((s) => clearKind(s) === k).length;
  const waitIds = w?.ids || [], people = w?.people || [];
  const waitName = "⏳ Waiting on " + (people.length <= 3 ? people.join(", ").replace(/, ([^,]*)$/, " and $1") : "others");
  const row = (id, label, n) => `<label class="toggle clr-row"><input type="checkbox" data-clr="${id}"><span>${esc(label)}${n == null ? "" : ` <span class="clr-n" data-n="${id}">${n}</span>`}</span></label>`;
  openSheet(`<h3>Clear my data</h3>
    <div class="ov">Deleted swipes are gone from every room.</div>
    <div class="clr-sec">Swipes</div>
    ${people.length ? row("wait", waitName, waitIds.length) : ""}
    ${CLEAR_KINDS.map(([k, l]) => row(k, l, count(k))).join("")}
    <div class="clr-sec">Other</div>
    ${row("prefs", "Question-card and taste answers")}
    ${row("usher", "Usher history")}
    <div class="clr-sec"></div>
    ${row("all", "Everything")}
    <div class="muted small clr-keep">Always kept: your sign-in, name and rooms, settings, room notes, and things shared with the room.</div>
    <div class="clr-hint" id="clr-hint"></div>
    <button class="btn btn-red" id="clr-go" disabled>Clear</button>
    <button class="btn btn-ghost" id="clr-no">Cancel</button>`);
  const body = $("sheet-body"), box = (id) => body.querySelector(`[data-clr="${id}"]`);
  const pick = () => {
    const all = box("all").checked;
    const kinds = CLEAR_KINDS.map(([k]) => k).filter((k) => all || box(k).checked);
    const ids = new Set(all ? [] : mine.filter((s) => kinds.includes(clearKind(s))).map((s) => s.title_id));
    const wait = !all && box("wait")?.checked ? waitIds.filter((id) => !ids.has(id)) : [];
    return { all, kinds, ids: [...ids], wait, n: all ? mine.length : ids.size + wait.length, prefs: all || box("prefs").checked, usher: all || box("usher").checked };
  };
  const sync = () => {
    const p = pick();
    const parts = [p.n ? `${p.n} swipe${p.n === 1 ? "" : "s"}` : "", p.prefs ? "answers" : "", p.usher ? "Usher history" : ""].filter(Boolean);
    $("clr-go").disabled = !parts.length;
    $("clr-go").textContent = p.all ? "Clear everything" : parts.length ? "Clear " + parts.join(", ").replace(/, ([^,]*)$/, " and $1") : "Clear";
    const picked = p.kinds.length || box("wait")?.checked || p.prefs || p.usher;
    $("clr-hint").textContent = parts.length ? "" : picked ? "Nothing matches what you ticked." : "Tick something above to clear it.";
  };
  body.querySelectorAll("[data-clr]").forEach((el) => el.onchange = () => {
    if (el.dataset.clr === "all") body.querySelectorAll("[data-clr]").forEach((x) => { if (x !== el) x.checked = el.checked; });
    else if (!el.checked && box("all").checked) box("all").checked = false;
    sync();
  });
  $("clr-no").onclick = closeSheet;
  $("clr-go").onclick = () => { const p = pick(); if (p.n || p.prefs || p.usher) confirmClear(p); };
  sync();
}
function confirmClear(p) {
  const what = [p.n ? `${p.n} swipe${p.n === 1 ? "" : "s"}` : "", p.prefs ? "your question-card and taste answers" : "", p.usher ? "your Usher history" : ""].filter(Boolean);
  const list = what.join(", ").replace(/, ([^,]*)$/, " and $1");
  openSheet(`<h3>${p.all ? "Clear everything?" : `Delete ${esc(list)}?`}</h3>
    <div class="ov">${p.all ? `This deletes all your swipes and ratings, your answers and your Usher history.` : ""}
      ${p.n ? (S.members.length > 1 ? " Matches with others on these films go too, in every room." : "") : ""} You stay signed in and in your rooms. This can't be undone.</div>
    ${p.all ? `<input id="clr-type" class="input" placeholder="Type CLEAR to confirm" autocomplete="off" autocapitalize="characters">` : ""}
    <button class="btn btn-red" id="clr-yes" ${p.all ? "disabled" : ""}>${p.all ? "Clear everything" : "Delete"}</button>
    <button class="btn btn-ghost" id="clr-back">Back</button>`);
  if (p.all) $("clr-type").oninput = (e) => { $("clr-yes").disabled = e.target.value.trim().toUpperCase() !== "CLEAR"; };
  $("clr-back").onclick = openClear;
  $("clr-yes").onclick = async () => {
    const label = $("clr-yes").textContent; $("clr-yes").disabled = true; $("clr-yes").textContent = "Deleting…";
    const args = p.all ? { everything: true } : { ids: p.ids, wait_ids: p.wait.length ? p.wait : null, clear_prefs: p.prefs, clear_usher: p.usher };
    const { data, error } = await sb.rpc("clear_my_data", args);
    if (error) { $("clr-yes").disabled = false; $("clr-yes").textContent = label; return toast("Couldn't clear. " + friendly(error), 4000); }
    // the phone's own copies: unsent swipes for these films must not be sent again, and the saved screens are redrawn fresh
    const gone = new Set([...(data?.ids || []), ...p.ids]), box = outbox(); // waiting ones: only those the server really deleted
    for (const id of Object.keys(box)) if (p.all || gone.has(id)) delete box[id];
    saveOutbox(box);
    const uid = S.user.id;
    if (p.all) for (const k of ["seenSwipes-", "legendSwipes-", "shown-", "rev-", "backDay-", "coached-"]) store.set(k + uid, null);
    if (p.all) for (const k of ["popped", "seenMatches", "matchHint", "tonightSeen"]) store.set(k, null);
    if (p.prefs) store.set("tasteQ-" + uid, null);
    store.set("snap", null); await idb.clear();
    const n = data?.swipes || 0, kept = data?.kept || 0;
    toast(p.all ? "Cleared everything" : [n ? `Deleted ${n} swipe${n === 1 ? "" : "s"}` : p.n && !kept ? "Those swipes were already gone" : "",
      kept ? `kept ${kept} someone answered just now` : "", p.prefs ? "answers cleared" : "", p.usher ? "Usher history cleared" : ""].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase()), 2200, true);
    setTimeout(() => location.reload(), 1400);
  };
}

sb.auth.onAuthStateChange((_e, session) => {
  const u = session?.user || null;
  if (u?.id === S.user?.id && !S.previewUser) return;
  if (S.previewUser && u?.id !== S.user?.id) { S.snapRoom = null; S.deck = []; } // someone else signed in: drop the cached screen
  S.previewUser = false;
  S.user = u;
  if (u) setTimeout(boot, 0); else show("login");
});

async function boot() {
  if (location.search || location.hash) history.replaceState(null, "", location.pathname);
  const pending = store.get("pendingJoin");
  if (pending) {
    store.set("pendingJoin", null);
    const { data, error } = await sb.rpc("join_room", { room_code: pending });
    if (error) toast("Couldn't join. " + friendly(error)); else store.set("room", data.id);
  }
  const want = params.get("room") || store.get("room");
  if (S.snapRoom && (!params.get("room") || params.get("room") === S.snapRoom.id)) {
    const r = S.snapRoom; S.snapRoom = null;
    const roomsP = loadRooms();
    await openRoom(r);
    await roomsP;
    const fresh = S.rooms.find((x) => x.id === r.id);
    if (fresh) { Object.assign(S.room, fresh); renderRoomList(); }
    else if (S.rooms.length) await openRoom(S.rooms[0]); else return show("setup");
  } else {
    await loadRooms();
    if (!S.rooms.length) return show("setup");
    await openRoom(S.rooms.find((r) => r.id === want) || S.rooms[0]);
  }
  // opened from a notification: go straight to the right place
  openLink(params);
}

// a notification link (?room=…&tab=…&review=…&night=…): switch to its room if needed, then go to the right place
async function openLink(q) {
  const room = q.get("room");
  if (room && room !== S.room?.id) {
    if (!S.rooms.some((r) => r.id === room)) await loadRooms();
    const r = S.rooms.find((x) => x.id === room);
    if (r) await openRoom(r);
  }
  const review = q.get("review");
  if (review) await focusReview(review);
  else if (q.get("tab")) showTab(q.get("tab"));
  if (q.get("night")) window.dispatchEvent(new CustomEvent("movienight-open", { detail: q.get("night") }));
}

async function loadRooms() {
  const { data } = await sb.from("room_members").select("rooms(*)").eq("user_id", S.user.id);
  S.rooms = (data || []).map((d) => d.rooms).filter(Boolean);
}

// ---------- rooms ----------
$("btn-create").onclick = async () => {
  const { data, error } = await sb.rpc("create_room", { room_name: $("new-room-name").value.trim() || "Movie night" });
  if (error) return toast(friendly(error));
  await loadRooms(); await openRoom(data);
  S.refilling = true; renderDeck();
  try { await fn({ action: "calibrate", room_id: data.id }); } catch (e) { console.warn(e); }
  S.refilling = false; loadDeck();
};
$("btn-join").onclick = async () => {
  const { data, error } = await sb.rpc("join_room", { room_code: $("join-code").value.trim() });
  if (error) return toast(friendly(error));
  await loadRooms(); openRoom(data);
};
$("btn-new-room").onclick = () => show("setup");

let channel;
async function openRoom(room) {
  closeSimilar(); rpBack({ instant: true });
  const switched = !!S.room?.id && S.room.id !== room.id;
  if (S.room?.id !== room.id) { S.deck = []; S.swipeGuess = 0; }
  S.room = room; store.set("room", room.id);
  S.loading = true; show("main");
  if (!S.deck.length) renderDeck();
  $("room-title").textContent = room.name; $("room-name2").textContent = room.name;
  renderRoomIcons(); countRoomHint();
  if (switched) peekRoomName();
  $("room-code").textContent = room.code; $("taste").value = room.taste_notes || "";
  const cacheP = S.user && !S.previewUser ? applySwipeCache(room.id, S.user.id) : Promise.resolve(false);
  await loadMembers(room);
  await cacheP;
  renderRoomList();
  const me = S.members.find((m) => m.id === S.user.id);
  $("acct-who").textContent = "Signed in as " + (S.user.email?.endsWith("@users.movie-swipe.app") ? "@" + S.user.email.split("@")[0] : (me?.name || "") + " · " + (S.user.email || ""));
  await Promise.all([loadPrefs(), loadCustomMoods(), loadSwipes()]);
  await loadDeck();
  S.loading = false; if (!S.deck.length) renderDeck();
  renderLearned(); renderPeople();
  setTimeout(pendingRatings, 800);
  maybeLearn();
  embedMissing(); initPush(); checkApkUpdate(); subscribeNight(); loadTonight();
  if (channel) sb.removeChannel(channel);
  channel = sb.channel("swipes-" + room.id)
    .on("postgres_changes", { event: "*", schema: "public", table: "swipes" }, onRemoteSwipe)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "room_tonight", filter: `room_id=eq.${room.id}` }, (p) => p.new && showTonight(p.new))
    .subscribe();
}

async function loadMembers(room = S.room) {
  const { data: mem, error: memErr } = await sb.from("room_members").select("user_id").eq("room_id", room.id);
  if (memErr) toast("Couldn't load room: " + memErr.message, 4000);
  const ids = (mem || []).map((m) => m.user_id);
  if (!ids.includes(S.user.id)) ids.push(S.user.id);
  const { data: profs } = await sb.from("profiles").select("id, name, avatar_url").in("id", ids);
  S.members = ids.map((id) => { const p = (profs || []).find((x) => x.id === id); return { id, name: p?.name || "Someone", avatar: p?.avatar_url }; });
  renderMembers();
}
// someone left / creator changed: re-read the room row and the member list
async function refreshRoom() {
  if (!S.room) return;
  const { data } = await sb.from("rooms").select("*").eq("id", S.room.id).maybeSingle();
  if (!data) return roomGone(S.room.id, `You're no longer in “${S.room.name}”`);
  const iconChanged = JSON.stringify(S.room.icon || null) !== JSON.stringify(data.icon || null);
  Object.assign(S.room, data);
  const i = S.rooms.findIndex((r) => r.id === data.id); if (i >= 0) S.rooms[i] = S.room;
  if (iconChanged) { renderRoomIcons(true); renderRoomList(); }
  await loadMembers();
}

function renderMembers() {
  const iAmCreator = S.room?.created_by === S.user.id;
  // (Dec 16 2026) one row per person, WhatsApp group-info style: face, name, and their answers from the question cards under it
  $("members").innerHTML = S.members.map((m) => {
    const lines = [m.id === S.room?.created_by ? "Created the room" : "", ...prefSummary(m.id), m.note ? `📝 ${m.note}` : ""].filter(Boolean);
    return `<div class="member">${m.avatar ? `<img src="${esc(m.avatar)}" referrerpolicy="no-referrer" alt="">` : `<div class="av">${esc(m.name[0])}</div>`}<div class="mm"><b>${esc(m.name)}${m.id === S.user.id ? " (you)" : ""}</b>${lines.length ? lines.map((l) => `<small>${esc(l)}</small>`).join("") : `<small>No answers yet</small>`}</div>${iAmCreator && m.id !== S.user.id ? `<button class="kick" data-kick="${m.id}" title="Remove from room" aria-label="Remove ${esc(m.name)} from the room">Remove</button>` : ""}</div>`;
  }).join("") + (S.members.length < 2 ? `<div class="muted small mwait">Waiting for your partner. Tap Invite to send the link.</div>` : "");
  $("members").querySelectorAll("[data-kick]").forEach((b) => b.onclick = () => kickMember(b.dataset.kick));
  $("btn-delroom").classList.toggle("hidden", !iAmCreator);
  const others = S.members.filter((m) => m.id !== S.user.id);
  $("leave-note").textContent = !others.length
    ? "You're the only one here, so leaving deletes this room. Your own swipes and ratings stay on your account."
    : iAmCreator
      ? `If you leave, ${heirName()} takes over as the room's creator. Your own swipes and ratings stay on your account.`
      : "Your own swipes and ratings stay on your account. You can rejoin with the room code.";
  renderRoomPage();
}
// who takes over if the creator leaves: the longest-standing other member (the server decides; this is just for the message)
function heirName() { return (S.members.find((m) => m.id !== S.user.id)?.name || "someone else").split(" ")[0]; }

$("btn-leave").onclick = () => {
  const r = S.room; if (!r) return;
  const alone = S.members.length < 2, iAmCreator = r.created_by === S.user.id;
  openSheet(`<h3>Leave ${esc(r.name)}?</h3>
    <div class="ov">${alone ? "You're the last one here, so the room, its deck, matches and categories will be deleted."
      : `You'll stop seeing its cards and matches.${iAmCreator ? " The room stays for the others, with someone else as creator." : ""} You can rejoin later with the code <b>${esc(r.code)}</b>.`}
      Your own swipes and ratings stay on your account.</div>
    <button class="btn btn-red" id="leave-yes">${alone ? "Leave and delete room" : "Leave room"}</button>
    <button class="btn btn-ghost" id="leave-no">Cancel</button>`);
  $("leave-no").onclick = closeSheet;
  $("leave-yes").onclick = async () => {
    $("leave-yes").disabled = true;
    const { data, error } = await sb.rpc("leave_room", { room: r.id });
    if (error) { $("leave-yes").disabled = false; return toast("Couldn't leave. " + friendly(error), 4000); }
    nightChan?.send({ type: "broadcast", event: "room-left", payload: { from: S.user.id } });
    closeSheet();
    roomGone(r.id, data?.deleted ? `Left and deleted “${r.name}”` : `You left “${r.name}”`);
  };
};

$("btn-delroom").onclick = () => {
  const r = S.room; if (!r || r.created_by !== S.user.id) return;
  const others = S.members.filter((m) => m.id !== S.user.id).map((m) => esc(m.name.split(" ")[0]));
  openSheet(`<h3>Delete ${esc(r.name)}?</h3>
    <div class="ov">This deletes the room for everyone${others.length ? ` (${others.join(", ")})` : ""}: its deck, matches, watched list, categories and room notes.
      Everyone's own swipes and ratings stay on their accounts. This can't be undone.</div>
    <input id="del-room-confirm" class="input" placeholder="Type the room name to confirm" autocomplete="off">
    <button class="btn btn-red" id="delroom-yes" disabled>Delete room</button>
    <button class="btn btn-ghost" id="delroom-no">Cancel</button>`);
  $("delroom-no").onclick = closeSheet;
  $("del-room-confirm").oninput = (e) => { $("delroom-yes").disabled = e.target.value.trim().toLowerCase() !== r.name.trim().toLowerCase(); };
  $("delroom-yes").onclick = async () => {
    $("delroom-yes").disabled = true; $("delroom-yes").textContent = "Deleting…";
    const { error } = await sb.rpc("delete_room", { room: r.id });
    if (error) { $("delroom-yes").disabled = false; $("delroom-yes").textContent = "Delete room"; return toast("Couldn't delete. " + friendly(error), 4000); }
    nightChan?.send({ type: "broadcast", event: "room-deleted", payload: { from: S.user.id, name: nameOf(S.user.id) } });
    closeSheet();
    roomGone(r.id, `Deleted “${r.name}”`);
  };
};

// back from the background: catch a leave/kick/delete that happened while this phone wasn't listening
let lastRoomCheck = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !S.room || S.previewUser || Date.now() - lastRoomCheck < 30000) return;
  lastRoomCheck = Date.now(); refreshRoom().catch(() => {});
});

// this phone is no longer in a room (left, kicked or deleted): drop it and move to another room or the setup screen
async function roomGone(id, msg) {
  S.rooms = S.rooms.filter((x) => x.id !== id);
  if (S.room?.id !== id) { renderRoomList(); return msg && toast(msg, 3500); }
  if (channel) { sb.removeChannel(channel); channel = null; }
  if (nightChan) { sb.removeChannel(nightChan); nightChan = null; }
  store.set("room", null); store.set("snap", null);
  S.room = null; S.deck = []; S.members = [];
  if (msg) toast(msg, 3500);
  await loadRooms();
  if (S.rooms.length) openRoom(S.rooms[0]); else show("setup");
}
function kickMember(uid) {
  const m = S.members.find((x) => x.id === uid); if (!m) return;
  openSheet(`<h3>Remove ${esc(m.name)} from ${esc(S.room.name)}?</h3>
    <div class="ov">They'll leave this room and stop seeing its cards and matches. Their own swipes stay on their account. They could rejoin only if someone shares the room code again.</div>
    <button class="btn btn-red" id="kick-yes">Remove</button><button class="btn btn-ghost" id="kick-no">Cancel</button>`);
  $("kick-no").onclick = closeSheet;
  $("kick-yes").onclick = async () => {
    const { error } = await sb.rpc("kick_member", { room: S.room.id, member: uid });
    if (error) return toast(friendly(error));
    nightChan?.send({ type: "broadcast", event: "kicked", payload: { from: S.user.id, uid } });
    closeSheet(); toast(`${m.name} was removed`);
    openRoom(S.room);
  };
}
function renderRoomList() {
  $("room-list").innerHTML = S.rooms.map((r) =>
    `<div class="room-item"><span class="rl"><span class="ri ri-sm" data-ico="${r.id}"></span><span>${esc(r.name)} <span class="muted">· ${r.code}</span></span></span>${r.id === S.room?.id ? '<span class="muted">current</span>' : `<button class="btn btn-dark sm" data-room="${r.id}">Open</button>`}</div>`).join("");
  $("room-list").querySelectorAll("[data-room]").forEach((b) => b.onclick = () => openRoom(S.rooms.find((r) => r.id === b.dataset.room)));
  $("room-list").querySelectorAll("[data-ico]").forEach((el) => paintIcon(el, S.rooms.find((r) => r.id === el.dataset.ico)));
}
// ---------- room icon (Slack/Notion-style: the room is its icon; tap it for the room sheet) ----------
// paintIcon draws a room's icon into a .ri tile. Stickers play once (when the app opens or the icon changes), then
// settle on their still frame, like Discord's animated server icons. A broken image falls back to the room's initial.
function paintIcon(el, room, animate = false, force = false) {
  if (!el || !room) return;
  const key = room.id + JSON.stringify(room.icon || null);
  if (el._key === key && !force) return;
  el._key = key; clearTimeout(el._t);
  const r = RI.resolve(room);
  el.style.setProperty("--tile", r.kind === "img" && !r.clear ? "var(--panel2)" : r.bg);
  const letter = `<span class="ri-l">${esc(RI.initial(room.name))}</span>`;
  const img = (src) => `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer" draggable="false">`;
  const char = room.icon?.char ? `<span>${esc(room.icon.char)}</span>` : letter;
  const still = () => (r.still ? img(r.still) : char);
  const set = (html, fallback) => {
    el.innerHTML = html;
    const i = el.querySelector("img");
    if (i) i.onerror = () => { el.innerHTML = fallback; if (fallback === letter) el.style.setProperty("--tile", r.bg); };
  };
  if (r.kind === "emoji") return set(`<span>${esc(r.v)}</span>`);
  if (!r.sticker) return set(img(r.v), letter);
  if (!animate || RM.matches) return set(still(), char);
  set(img(r.v), char);
  el._t = setTimeout(() => set(still(), char), 3200);
}
// a new icon lands: old one shrinks away, new one springs in with a ring that ripples out once
async function swapIcon(el, room) {
  if (!el) return;
  if (RM.matches) return paintIcon(el, room, false, true);
  await anim(el, { scale: [1, 0.5], opacity: [1, 0] }, { duration: 0.12 });
  paintIcon(el, room, true, true);
  el.classList.remove("ripple"); void el.offsetWidth; el.classList.add("ripple");
  await anim(el, { scale: [0.5, 1], opacity: [0, 1], rotate: [-18, 0] }, { type: "spring", visualDuration: 0.45, bounce: 0.45 });
}
function renderRoomIcons(changed = false) {
  const r = S.room; if (!r) return;
  for (const id of ["room-ico", "room-ico2"]) changed ? swapIcon($(id), r) : paintIcon($(id), r, true);
  paintIcon($("peek-ico"), r, false, changed);
  $("room-btn").setAttribute("aria-label", `Room: ${r.name}. Open the room menu`);
  $("icon-by").textContent = r.icon?.by && r.icon?.at
    ? `${r.icon.by === S.user?.id ? "You" : nameOf(r.icon.by)} changed the icon · ${RI.ago(r.icon.at)}`
    : "Tap the icon to change it";
}
// the room name grows out of the icon for a moment when you switch rooms, then tucks back in
function peekRoomName() {
  const b = $("room-btn"); clearTimeout(b._peek);
  b.classList.remove("peek"); void b.offsetWidth; b.classList.add("peek");
  b._peek = setTimeout(() => b.classList.remove("peek"), 2200);
}
// the ▾ hint: shown for the first ~20 app opens (fading from 15), or until you've opened the room menu 3 times
function countRoomHint() {
  if (!S.user?.id) return;
  const k = "roomOpens-" + S.user.id;
  if (!S.hintCounted) { S.hintCounted = true; store.set(k, String(+(store.get(k) || 0) + 1)); }
  const taps = +(store.get("roomTaps-" + S.user.id) || 0);
  const o = taps >= 3 ? 0 : RI.hintOpacity(+(store.get(k) || 0));
  $("room-btn").style.setProperty("--hint", o);
  $("room-btn").classList.toggle("no-hint", o === 0);
}
$("room-btn").onclick = () => {
  if (S.user?.id) store.set("roomTaps-" + S.user.id, String(+(store.get("roomTaps-" + S.user.id) || 0) + 1));
  buzz("select");
  clearTimeout($("room-btn")._peek); $("room-btn").classList.remove("peek");
  openRoomSheet(); countRoomHint();
};
$("room-ico2").onclick = () => openIconPicker();

// room sheet: the room, large (full name, faces, code), then your other rooms to switch to (Notion's workspace sheet)
function openRoomSheet() {
  const r = S.room; if (!r) return;
  const faces = S.members.slice(0, 6).map((m) => m.avatar ? `<img src="${esc(m.avatar)}" referrerpolicy="no-referrer" alt="">` : `<span>${esc(RI.initial(m.name))}</span>`).join("");
  const others = S.rooms.filter((x) => x.id !== r.id);
  openSheet(`<div class="rs-top">
      <button class="rs-edit" id="rs-edit" aria-label="Change the room icon"><span class="ri ri-xl" id="rs-ico"></span><i aria-hidden="true">✏️</i></button>
      <h3>${esc(r.name)}</h3>
      <div class="rs-faces">${faces}</div>
      <div class="muted small">${S.members.length} ${S.members.length === 1 ? "member" : "members"} · code <b>${esc(r.code)}</b></div>
    </div>
    <button class="rs-row" id="rs-invite"><span class="ri ri-sm plus">📨</span><span>Share invite</span><em>link to join</em></button>
    ${others.length ? `<div class="rs-label">Switch room</div>` + others.map((x) => `<button class="rs-row" data-room="${x.id}"><span class="ri ri-sm" data-ico="${x.id}"></span><span>${esc(x.name)}</span></button>`).join("") : ""}
    <button class="rs-row" id="rs-new"><span class="ri ri-sm plus">＋</span><span>New or join a room</span></button>
    <button class="rs-row" id="rs-settings"><span class="ri ri-sm plus">⚙️</span><span>Room settings</span><em>invite, members, notes</em></button>`);
  paintIcon($("rs-ico"), r, true);
  $("sheet-body").querySelectorAll("[data-ico]").forEach((el) => paintIcon(el, S.rooms.find((x) => x.id === el.dataset.ico)));
  if (!RM.matches) {
    anim($("rs-ico"), { scale: [0.6, 1] }, { type: "spring", visualDuration: 0.4, bounce: 0.4 });
    anim($("sheet-body").querySelectorAll(".rs-row"), { y: [10, 0], opacity: [0, 1] }, { ...SPRING_OPEN, step: 0.04, startDelay: 0.06 });
  }
  $("rs-edit").onclick = openIconPicker;
  $("sheet-body").querySelectorAll("[data-room]").forEach((b) => b.onclick = () => { closeSheet(); openRoom(S.rooms.find((x) => x.id === b.dataset.room)); });
  $("rs-invite").onclick = async () => { if (await shareInvite()) closeSheet(); };
  $("rs-new").onclick = () => { closeSheet(); show("setup"); };
  $("rs-settings").onclick = () => { closeSheet(); showTab("room"); };
}

// ---- icon picker: Emoji · Photo · Stickers, with a live preview at header size (iMessage group photo editor) ----
// Libraries, loaded only when the picker opens: emoji-picker-element (full emoji keyboard with search + recents),
// Cropper.js (pinch/drag a photo under a fixed square, WhatsApp-style), GIPHY stickers via the extras function,
// and Google's Noto animated emoji (no key needed).
const IP = { draft: null, tab: "emoji", cropper: null, blobUrl: null };
let emojiP, cropperP;
const loadEmojiPicker = () => (emojiP ||= import("https://cdn.jsdelivr.net/npm/emoji-picker-element@1.30.0/index.js").catch((e) => { emojiP = null; throw e; }));
const loadCropper = () => (cropperP ||= new Promise((ok, no) => {
  const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "https://cdn.jsdelivr.net/npm/cropperjs@1.6.2/dist/cropper.min.css"; document.head.appendChild(l);
  const sc = document.createElement("script"); sc.src = "https://cdn.jsdelivr.net/npm/cropperjs@1.6.2/dist/cropper.min.js";
  sc.onload = () => ok(window.Cropper); sc.onerror = () => { cropperP = null; no(new Error("couldn't load the photo cropper")); };
  document.head.appendChild(sc);
}));
const draftRoom = () => ({ ...S.room, icon: IP.draft });
function ipPreview(pop = false) {
  if (!$("ip-big")) return;
  paintIcon($("ip-big"), draftRoom(), true, true); paintIcon($("ip-small"), draftRoom(), true, true);
  if (pop && !RM.matches) anim($("ip-big"), { scale: [0.82, 1] }, { type: "spring", visualDuration: 0.3, bounce: 0.5 });
}
function ipCleanup() {
  try { IP.cropper?.destroy(); } catch {} IP.cropper = null;
  if (IP.blobUrl) { URL.revokeObjectURL(IP.blobUrl); IP.blobUrl = null; }
  if (IP.srcUrl) { URL.revokeObjectURL(IP.srcUrl); IP.srcUrl = null; }
}
function openIconPicker() {
  const r = S.room; if (!r) return;
  ipCleanup();
  IP.draft = r.icon ? { ...r.icon } : null;
  IP.tab = ["photo", "cutout", "gif"].includes(r.icon?.type) ? "ours" : r.icon?.type === "sticker" ? "sticker" : "emoji";
  openSheet(`<h3 style="text-align:center;margin:0">Room icon</h3>
    <div class="ip-prev"><span class="ri ri-xl" id="ip-big"></span><div class="hdr"><span class="ri" id="ip-small"></span><small>in the header</small></div></div>
    <div class="ip-tabs" id="ip-tabs"><button data-t="emoji">😀 Emoji</button><button data-t="ours">💛 Ours</button><button data-t="sticker">✨ Stickers</button><button data-t="dice" title="Surprise me" aria-label="Surprise me" style="flex:.45">🎲</button></div>
    <div class="ip-pane" id="ip-pane"></div>
    <button class="btn btn-red" id="ip-save">Save</button>
    <button class="btn btn-ghost" id="ip-cancel" style="margin:0">Cancel</button>`);
  ipPreview();
  $("ip-tabs").querySelectorAll("button").forEach((b) => b.onclick = () => b.dataset.t === "dice" ? ipSurprise() : ipTab(b.dataset.t));
  $("ip-cancel").onclick = () => { ipCleanup(); closeSheet(); };
  $("ip-save").onclick = ipSave;
  ipTab(IP.tab);
}
// 🎲: a random animated emoji (Notion's "Random" icon button)
function ipSurprise() {
  const code = RI.NOTO[Math.floor(Math.random() * RI.NOTO.length)];
  IP.draft = { type: "sticker", v: RI.notoUrl(code), still: RI.notoUrl(code).replace("512.webp", "512.png"), char: RI.notoChar(code) };
  ipPreview(true);
  buzz("select");
}
async function ipTab(t) {
  IP.tab = t;
  $("ip-tabs").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
  try { IP.cropper?.destroy(); } catch {} IP.cropper = null;
  const pane = $("ip-pane");
  const skeleton = `<div class="ip-grid">${"<i></i>".repeat(12)}</div>`;
  if (t === "emoji") {
    pane.innerHTML = skeleton;
    try { await loadEmojiPicker(); } catch { pane.innerHTML = `<div class="muted small">Couldn't load the emoji keyboard — check your connection.</div>`; return; }
    if (IP.tab !== "emoji") return;
    pane.innerHTML = `<emoji-picker class="dark"></emoji-picker>`;
    pane.querySelector("emoji-picker").addEventListener("emoji-click", (e) => { IP.draft = { type: "emoji", v: e.detail.unicode }; ipPreview(true); });
  } else if (t === "ours") {
    ipOurs();
  } else {
    pane.innerHTML = `<div class="rs-label" style="margin-top:0">Animated emoji</div>
      <div class="ip-grid" id="ip-noto">${RI.NOTO.map((c) => `<button data-code="${c}" aria-label="${RI.notoChar(c)}"><img loading="lazy" src="${RI.notoUrl(c)}" alt=""></button>`).join("")}</div>
      <div id="ip-giphy-box"><div class="rs-label">Search stickers</div>
        <input class="input" id="ip-q" placeholder="Search stickers — popcorn, cats, party…" autocomplete="off">
        <div class="ip-grid" id="ip-giphy" style="margin-top:8px">${"<i></i>".repeat(8)}</div>
        <div class="muted small" style="text-align:right;margin-top:6px">Powered by GIPHY</div></div>`;
    pane.querySelectorAll("#ip-noto button").forEach((b) => {
      const c = b.dataset.code;
      b.querySelector("img").onerror = () => { b.textContent = RI.notoChar(c); };
      b.onclick = () => {
        IP.draft = { type: "sticker", v: RI.notoUrl(c), still: RI.notoUrl(c).replace("512.webp", "512.png"), char: RI.notoChar(c) };
        pane.querySelectorAll(".ip-grid button").forEach((x) => x.classList.toggle("on", x === b)); ipPreview(true);
      };
    });
    let qT; $("ip-q").oninput = (e) => { clearTimeout(qT); qT = setTimeout(() => ipGiphy(e.target.value), 350); };
    ipGiphy("");
  }
}
let giphySeq = 0;
async function ipGiphy(q) {
  const box = $("ip-giphy"); if (!box) return;
  const seq = ++giphySeq;
  box.innerHTML = "<i></i>".repeat(8);
  let d; try { d = await fn({ action: "stickers", room_id: S.room.id, q }, "extras"); } catch { d = { items: [], failed: true }; }
  d ||= { items: [] };
  if (seq !== giphySeq || !$("ip-giphy")) return;
  if (d.off) { $("ip-giphy-box").innerHTML = `<div class="muted small" style="margin-top:10px">More sticker search turns on once a GIPHY key is added.</div>`; return; }
  if (!d.items?.length) { box.innerHTML = `<div class="muted small">${d.failed ? "Couldn't reach GIPHY right now." : "No stickers for that — try another word."}</div>`; return; }
  box.innerHTML = d.items.map((g, i) => `<button data-i="${i}"><img loading="lazy" src="${esc(g.url)}" alt=""></button>`).join("");
  box.querySelectorAll("button").forEach((b) => b.onclick = () => {
    const g = d.items[+b.dataset.i];
    IP.draft = { type: "sticker", v: g.url, still: g.still };
    $("ip-pane").querySelectorAll(".ip-grid button").forEach((x) => x.classList.toggle("on", x === b)); ipPreview(true);
  });
}
// ---- "Ours": the room's own collection (Slack custom emoji / Discord server stickers). ＋ adds; long-press removes. ----
// Each item is uploaded the moment it's added, so it's there for everyone in the room next time.
let bgP;
// background removal runs on the phone (@imgly/background-removal, ONNX in WebAssembly); the model downloads once, then is cached
const loadBgRemoval = () => (bgP ||= import("https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm").catch((e) => { bgP = null; throw e; }));
const blobExt = (b) => ({ "image/webp": "webp", "image/jpeg": "jpg", "image/gif": "gif" }[b.type] || "png");
const toBlob = (c) => new Promise((ok) => c.toBlob((b) => b && b.type === "image/webp" ? ok(b) : c.toBlob(ok, "image/png"), "image/webp", 0.88));
async function addToOurs(blob, kind) {
  const r = S.room;
  const path = `${r.id}/ours/${Date.now()}.${blobExt(blob)}`;
  const { error } = await sb.storage.from("room-icons").upload(path, blob, { contentType: blob.type, cacheControl: "31536000" });
  if (error) throw error;
  const url = sb.storage.from("room-icons").getPublicUrl(path).data.publicUrl;
  const { data, error: e2 } = await sb.from("room_stickers").insert({ room_id: r.id, url, kind }).select().single();
  if (e2) throw e2;
  return data;
}
const oursType = (kind) => (kind === "photo" ? "photo" : kind === "gif" ? "gif" : "cutout");
function pickOurs(row) { IP.draft = { type: oursType(row.kind), v: row.url, ours_id: row.id }; ipPreview(true); }
async function ipOurs() {
  const pane = $("ip-pane");
  pane.innerHTML = `<div class="ip-grid" id="ip-ours"><label class="ip-add" title="Add your own"><b>＋</b><span>Add</span><input type="file" accept="image/*" hidden id="ip-file"></label>${"<i></i>".repeat(5)}</div>
    <div class="muted small" style="margin-top:10px">Your own cut-out stickers, photos and GIFs — everyone in the room can use them. Long-press one to remove it.</div>`;
  $("ip-file").onchange = (e) => e.target.files[0] && ipAdd(e.target.files[0]);
  const { data } = await sb.from("room_stickers").select("*").eq("room_id", S.room.id).order("created_at", { ascending: false });
  if (IP.tab !== "ours" || !$("ip-ours")) return;
  IP.ours = data || [];
  const grid = $("ip-ours");
  grid.querySelectorAll("i").forEach((x) => x.remove());
  for (const row of IP.ours) grid.appendChild(oursTile(row));
  if (!RM.matches) anim(grid.querySelectorAll("button"), { opacity: [0, 1], scale: [0.9, 1] }, { ...SPRING_OPEN, step: 0.02 });
}
function oursTile(row) {
  const b = document.createElement("button");
  b.className = "ours" + (row.kind === "photo" ? " photo" : "");
  b.style.setProperty("--tile", RI.tileColor(S.room.id));
  b.innerHTML = `<img loading="lazy" src="${esc(row.url)}" alt="" draggable="false"><span class="x" role="button" aria-label="Remove">✕</span>`;
  b.classList.toggle("on", IP.draft?.ours_id === row.id);
  b.querySelector("img").onerror = () => b.remove(); // file gone: drop the tile
  let hold;
  // long-press (Slack/WhatsApp): reveal ✕ on that tile instead of picking it
  b.onpointerdown = () => { hold = setTimeout(() => { hold = "fired"; $("ip-pane").querySelectorAll(".del").forEach((x) => x.classList.remove("del")); b.classList.add("del"); buzz("light"); }, 480); };
  b.onpointerup = b.onpointerleave = b.onpointercancel = () => { if (hold !== "fired") clearTimeout(hold); };
  b.oncontextmenu = (e) => e.preventDefault();
  b.onclick = async (e) => {
    if (hold === "fired") { hold = null; return; }
    if (e.target.classList.contains("x")) return removeOurs(row, b);
    if (b.classList.contains("del")) return b.classList.remove("del");
    $("ip-pane").querySelectorAll(".ip-grid button").forEach((x) => x.classList.toggle("on", x === b));
    pickOurs(row);
  };
  return b;
}
async function removeOurs(row, tile) {
  const { error } = await sb.from("room_stickers").delete().eq("id", row.id);
  if (error) return toast("Couldn't remove it. " + friendly(error));
  const m = String(row.url).match(/\/room-icons\/(.+)$/);
  // keep the file if it's the room's current icon, so the header doesn't break
  if (m && S.room.icon?.v !== row.url) sb.storage.from("room-icons").remove([decodeURIComponent(m[1])]).catch(() => {});
  if (IP.draft?.ours_id === row.id) { IP.draft = S.room.icon ? { ...S.room.icon } : null; ipPreview(); }
  await anim(tile, { scale: [1, 0.6], opacity: [1, 0] }, { duration: 0.15 });
  tile.remove();
}
// ＋ → GIFs go in as they are (cropping would freeze them); other images: choose sticker (cut out) or square photo
async function ipAdd(file) {
  const pane = $("ip-pane");
  if (file.type === "image/gif") {
    if (file.size > 3 * 1048576) return toast("That GIF is over 3 MB — try a smaller one", 3500);
    return ipUpload(file, "gif");
  }
  if (IP.srcUrl) URL.revokeObjectURL(IP.srcUrl);
  const src = IP.srcUrl = URL.createObjectURL(file);
  pane.innerHTML = `<div class="ip-choose"><img src="${src}" alt=""></div>
    <div class="ip-opts">
      <button class="btn btn-dark" id="ip-cut"><b>✂️ Sticker</b><span>Cut out the background</span></button>
      <button class="btn btn-dark" id="ip-sq"><b>🖼️ Photo</b><span>Square, you frame it</span></button>
    </div>
    <button class="btn btn-ghost" id="ip-back" style="margin:4px 0 0">Back</button>`;
  if (!RM.matches) anim(pane.children, { opacity: [0, 1], y: [8, 0] }, { ...SPRING_OPEN, step: 0.05 });
  $("ip-back").onclick = () => ipTab("ours");
  $("ip-sq").onclick = () => ipCrop(file);
  $("ip-cut").onclick = () => ipCutout(file);
}
async function ipUpload(blob, kind) {
  const pane = $("ip-pane");
  const prev = URL.createObjectURL(blob);
  pane.innerHTML = `<div class="ip-choose busy"><img src="${prev}" alt=""><div class="ip-prog"><i style="width:60%"></i></div><span class="ip-step">Adding to Ours…</span></div>`;
  try {
    const row = await addToOurs(blob, kind);
    URL.revokeObjectURL(prev);
    IP.draft = { type: oursType(kind), v: row.url, ours_id: row.id };
    await ipTab("ours"); ipPreview(true);
  } catch (e) { toast("Couldn't add it. " + friendly(e), 4000); ipTab("ours"); }
}
// ✂️: remove the background, trim to the visible subject, centre it on a transparent square with a little air around it
async function ipCutout(file) {
  const pane = $("ip-pane");
  pane.innerHTML = `<div class="ip-choose busy"><img src="${IP.srcUrl}" alt=""><div class="ip-prog"><i id="ip-bar"></i></div><span class="ip-step" id="ip-step">Getting the cut-out tool ready…</span></div>`;
  const bar = (f) => { const el = $("ip-bar"); if (el) el.style.width = Math.round(f * 100) + "%"; };
  try {
    const BG = await loadBgRemoval();
    const seen = {};
    const cut = await BG.removeBackground(file, {
      model: "isnet_quint8", output: { format: "image/png" },
      progress: (key, cur, total) => {
        seen[key] = total ? cur / total : 0;
        const vals = Object.values(seen); bar(0.85 * vals.reduce((a, b) => a + b, 0) / vals.length);
        if ($("ip-step")) $("ip-step").textContent = String(key).startsWith("fetch") ? "Getting the cut-out tool ready… (first time only)" : "Cutting out…";
      },
    });
    if ($("ip-step")) $("ip-step").textContent = "Cutting out…"; bar(0.9);
    const img = await createImageBitmap(cut);
    const c0 = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const x0 = c0.getContext("2d", { willReadFrequently: true }); x0.drawImage(img, 0, 0);
    const box = RI.alphaBox(x0.getImageData(0, 0, img.width, img.height).data, img.width, img.height);
    if (!box) throw new Error("couldn't find anything to cut out");
    const N = 320, pad = 0.08 * N, s = (N - 2 * pad) / Math.max(box.w, box.h);
    const c = Object.assign(document.createElement("canvas"), { width: N, height: N });
    const x = c.getContext("2d"); x.imageSmoothingQuality = "high";
    x.drawImage(c0, box.x, box.y, box.w, box.h, (N - box.w * s) / 2, (N - box.h * s) / 2, box.w * s, box.h * s);
    bar(1);
    await ipUpload(await toBlob(c), "cutout");
  } catch (e) {
    console.warn(e);
    pane.innerHTML = `<div class="muted small" style="padding:12px 0">Couldn't cut that one out${/find anything/.test(e.message) ? " — no clear subject in it" : ""}. You can still use it as a square photo.</div>
      <button class="btn btn-dark" id="ip-sq">🖼️ Use as photo</button><button class="btn btn-ghost" id="ip-back" style="margin:4px 0 0">Back</button>`;
    $("ip-sq").onclick = () => ipCrop(file); $("ip-back").onclick = () => ipTab("ours");
  }
}
// photo: a fixed square crop box; you move and pinch-zoom the photo under it. The preview updates as you let go.
async function ipCrop(file) {
  const pane = $("ip-pane");
  pane.innerHTML = `<div class="ip-grid">${"<i></i>".repeat(4)}</div>`;
  let Cropper; try { Cropper = await loadCropper(); } catch (e) { pane.innerHTML = `<div class="muted small">Sorry, ${esc(friendly(e))}.</div>`; return; }
  if (IP.tab !== "ours") return;
  try { IP.cropper?.destroy(); } catch {} IP.cropper = null;
  if (IP.srcUrl) URL.revokeObjectURL(IP.srcUrl);
  const src = IP.srcUrl = URL.createObjectURL(file); // kept until the picker closes: Cropper re-reads it
  pane.innerHTML = `<div class="ip-crop"><img id="ip-img" alt=""></div>
    <div class="row" style="margin-top:8px"><button class="btn btn-ghost sm" id="ip-back" style="margin:0;width:auto;flex:1">Back</button><button class="btn btn-dark sm" id="ip-addsq" style="flex:2">Add to Ours</button></div>`;
  $("ip-back").onclick = () => ipTab("ours");
  $("ip-addsq").onclick = () => { const b = IP.draft?.blob; if (b) ipUpload(b, "photo"); };
  const imgEl = $("ip-img");
  let t;
  const update = () => { clearTimeout(t); t = setTimeout(() => {
    const c = IP.cropper?.getCroppedCanvas({ width: 256, height: 256, imageSmoothingQuality: "high", fillColor: "#24242b" });
    c?.toBlob((b) => {
      if (!b) return;
      if (IP.blobUrl) URL.revokeObjectURL(IP.blobUrl);
      IP.blobUrl = URL.createObjectURL(b);
      IP.draft = { type: "photo", v: IP.blobUrl, blob: b }; ipPreview();
    }, "image/webp", 0.85);
  }, 120); };
  imgEl.onload = () => {
    IP.cropper = new Cropper(imgEl, {
      aspectRatio: 1, viewMode: 1, dragMode: "move", autoCropArea: 0.86, background: false, guides: false, center: false,
      highlight: false, cropBoxMovable: false, cropBoxResizable: false, toggleDragModeOnDblclick: false,
      ready: () => { update(); if (!RM.matches) anim(pane.querySelector(".ip-crop"), { opacity: [0, 1], scale: [0.97, 1] }, SPRING_OPEN); },
      cropend: update, zoom: update,
    });
  };
  imgEl.src = src;
}
async function ipSave() {
  const d = IP.draft, r = S.room;
  if (!d || !r) { ipCleanup(); return closeSheet(); }
  const btn = $("ip-save"); btn.disabled = true; btn.textContent = "Saving…"; $("ip-big").classList.add("busy");
  try {
    const ic = { type: d.type, v: d.v };
    if (d.still) ic.still = d.still;
    if (d.char) ic.char = d.char;
    if (d.blob) ic.v = (await addToOurs(d.blob, "photo")).url; // a crop not yet added: Save adds it to Ours too
    if (d.ours_id) sb.from("room_stickers").update({ used_at: new Date().toISOString() }).eq("id", d.ours_id).then(() => {});
    ic.by = S.user.id; ic.at = new Date().toISOString();
    const { error } = await sb.from("rooms").update({ icon: ic }).eq("id", r.id);
    if (error) throw error;
    r.icon = ic;
    const i = S.rooms.findIndex((x) => x.id === r.id); if (i >= 0) S.rooms[i].icon = ic;
    nightChan?.send({ type: "broadcast", event: "room-icon", payload: { from: S.user.id, icon: ic } });
    ipCleanup(); closeSheet();
    buzz("confirm");
    renderRoomIcons(true); renderRoomList(); saveSnap();
  } catch (e) {
    toast("Couldn't save the icon. " + friendly(e), 4000);
    btn.disabled = false; btn.textContent = "Save"; $("ip-big")?.classList.remove("busy");
  }
}
// one invite for the room, from Room settings and from the room sheet: the phone's share sheet, else copy the link
async function shareInvite() {
  const r = S.room; if (!r) return false;
  const url = `${location.origin}${location.pathname}?join=${r.code}`;
  const text = `Join my Movie Swipe room "${r.name}" 🍿`;
  if (navigator.share) {
    try { await navigator.share({ title: "Movie Swipe", text, url }); return true; }
    catch (e) { if (e?.name === "AbortError") return false; }
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); toast("Invite link copied"); return true; }
  catch { toast(`Room code ${r.code}: share it to invite`, 4000); return false; }
}
$("btn-invite").onclick = () => shareInvite();
$("btn-taste").onclick = async () => {
  const { error } = await sb.from("rooms").update({ taste_notes: $("taste").value }).eq("id", S.room.id);
  if (error) return toast(friendly(error));
  S.room.taste_notes = $("taste").value; toast("Saved", 2200, true); renderRoomPage();
};
$("btn-refill").onclick = () => { refill(true); toast("Asking for fresh picks…"); showTab("swipe"); };

// ---------- data ----------
// (Dec 16 2026, owner: a Want vanished after reopening the app) the database hands back at most 1,000 rows per ask,
// and a changed row moves to the end of the table, so once the room passed 1,000 swipes the newest ones were cut off
// and looked unswiped. Every list that can pass 1,000 rows is read in pages: the first ask says how many there are,
// the rest are fetched together. `make` builds a fresh query each time (a query can only be sent once).
// `guess` (how many rows there were last time) lets the expected pages go out together instead of one after another.
async function allRows(make, guess = 0) {
  const ahead = Math.max(0, Math.ceil((guess + 100) / 1000) - 1); // extra pages to ask for at once, from the last count
  const res = await Promise.all([make({ count: "exact" }).range(0, 999), ...Array.from({ length: ahead }, (_, i) => make().range((i + 1) * 1000, (i + 2) * 1000 - 1))]);
  const first = res[0];
  if (first.error) return first;
  const rows = [...(first.data || [])], step = rows.length, total = first.count ?? rows.length;
  if (!step || rows.length >= total) return { data: rows, error: null };
  let got = step;
  for (const r of res.slice(1)) { if (r.error) return r; if (step === 1000) { rows.push(...(r.data || [])); got += 1000; } }
  const pages = []; for (let from = got; from < total; from += step) pages.push(make().range(from, from + step - 1));
  for (const r of await Promise.all(pages)) { if (r.error) return r; rows.push(...(r.data || [])); }
  return { data: rows, error: null };
}
// ---------- swipes kept on the phone (Dec 16 2026, owner: "first load whatever is presaved") ----------
// Stale-while-revalidate, as Instagram, WhatsApp and Spotify open: Matches and Library are drawn at once from the copy
// saved on this phone at the last open, the fresh copy is read from the server behind it, and only what changed moves
// (new posters rise in, gone ones fade out). The copy is big (every swipe in the room with its film), so it lives in
// IndexedDB, not localStorage; one copy per room, tied to the account that saved it.
const idb = (() => {
  let p; const open = () => p ||= new Promise((res, rej) => {
    const r = indexedDB.open("movie-swipe", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const run = (mode, fn) => open().then((db) => new Promise((res, rej) => {
    const t = db.transaction("kv", mode), req = fn(t.objectStore("kv"));
    t.oncomplete = () => res(req?.result); t.onerror = t.onabort = () => rej(t.error);
  }));
  const ok = typeof indexedDB !== "undefined";
  return { get: (k) => ok ? run("readonly", (st) => st.get(k)).catch(() => null) : Promise.resolve(null),
    set: (k, v) => ok ? run("readwrite", (st) => st.put(v, k)).catch(() => {}) : Promise.resolve(),
    clear: () => ok ? run("readwrite", (st) => st.clear()).catch(() => {}) : Promise.resolve() };
})();
const strip = ({ titles, ...row }) => row;
// the room's swipes as they stand (this phone's own included), with the films they point at
function saveSwipeCache() {
  const rid = S.swipesRoom;
  if (!S.user || S.previewUser || !rid || rid !== S.room?.id) return;
  const sync = S.sync?.rid === rid ? S.sync : {}; // the cursor belongs to one room; never save another room's
  const sig = rid + "|" + swipeSig() + "|" + sync.cursor; if (S.savedSig === sig) return; S.savedSig = sig; // nothing new since the last save
  const rows = [...[...S.swipes.values()].map(strip), ...[...S.others.values()].flat().map(strip)];
  const titles = []; for (const r of rows) { const t = S.titles.get(r.title_id); if (t) titles.push(t); }
  idb.set("swipes:" + rid, { uid: S.user.id, ts: Date.now(), members: S.members.map(({ id, name, avatar }) => ({ id, name, avatar })), rows, titles,
    cursor: sync.cursor || null, full: sync.full || null, memberIds: sync.memberIds || [] });
}
// draw from the saved copy; true if there was one for this room and account
async function applySwipeCache(rid, uid) {
  const c = await idb.get("swipes:" + rid);
  if (!c?.rows || c.uid !== uid || S.room?.id !== rid || S.swipesRoom === rid) return false; // a fresher read already landed
  if (!S.members?.length || S.members.some((m) => !c.members.some((x) => x.id === m.id))) S.members = c.members;
  for (const t of c.titles || []) if (!S.titles.has(t.id)) S.titles.set(t.id, t);
  applySwipes(c.rows, false);
  S.swipeGuess = c.rows.length; S.swipesRoom = rid; S.swipesFrom = "phone";
  updateBadge(); repaintLists(true);
  return true;
}
const swipeSig = () => { let n = 0, max = ""; for (const s of S.swipes.values()) { n++; if (s.updated_at > max) max = s.updated_at; } for (const a of S.others.values()) for (const s of a) { n++; if (s.updated_at > max) max = s.updated_at; } return n + "|" + max; };
// fill S.swipes (mine) and S.others from rows; swipes made on this phone that the server doesn't have yet stay on top
function applySwipes(data, fromServer, phone) {
  S.swipes.clear(); S.others.clear(); S.titles = S.titles || new Map();
  for (const s of data || []) {
    if (s.titles) S.titles.set(s.title_id, s.titles);
    if (s.user_id === S.user.id) S.swipes.set(s.title_id, s);
    else { const a = S.others.get(s.title_id) || []; a.push(s); S.others.set(s.title_id, a); }
  }
  for (const [id, s] of S.localSwipes) { const db = S.swipes.get(id); if (!db || db.updated_at < s.updated_at) S.swipes.set(id, s); }
  // swipes made on this phone that the server never got (app closed right after, or offline): count them and send again
  const box = outbox(), resend = [];
  for (const [id, s] of Object.entries(box)) {
    const db = S.swipes.get(id);
    if (db && !phone?.has(S.user.id + "|" + id) && new Date(db.updated_at) >= new Date(s.updated_at)) { if (fromServer) delete box[id]; continue; } // server already has it (or newer)
    S.swipes.set(id, s); if (fromServer) { S.localSwipes.set(id, s); resend.push(s); }
  }
  if (fromServer) { saveOutbox(box); for (const s of resend) sendSwipe(s); }
}
// redraw Matches / Library if they're on screen: after a placeholder always, after the saved copy only if something changed
function repaintLists(force) {
  const waiting = S.listsWaiting; S.listsWaiting = null;
  const on = (t) => !$("tab-" + t).classList.contains("hidden");
  if (on("matches") && (force || waiting === "matches")) flip($("tab-matches"), renderMatches);
  if (on("library") && (force || waiting === "library")) flip($("library"), renderLibrary);
}
// (Dec 19 2026, owner: "fix 2 seems temporary") Send only what changed, the way chat apps sync. The phone keeps the
// room's swipes (saved copy above) with a cursor: the server's own time of the newest change it has seen. Each open asks
// only for swipes added or changed since then (the server stamps synced_at on every write) and for ones deleted since then
// (swipe_gone, kept 60 days), so what an open downloads depends on what changed, not on how many swipes exist.
// A full read still happens on a new phone, the first open after this change, for a new member's swipes, once a week
// (so film details stay fresh) and whenever the quick read fails.
const SYNC_OVERLAP = 2 * 60e3, FULL_EVERY = 7 * 864e5;
const stamp = (v) => (v ? Date.parse(v) || 0 : 0);
const swipesWithTitles = (o) => sb.from("swipes").select(`*, titles(${TCOLS})`, o);
async function swipeDelta(c, ids) {
  const known = new Set(c.memberIds || []), since = new Date(stamp(c.cursor) - SYNC_OVERLAP).toISOString();
  const old = ids.filter((id) => known.has(id)), added = ids.filter((id) => !known.has(id)), none = { data: [], error: null };
  const [ch, gone, more] = await Promise.all([
    old.length ? allRows((o) => swipesWithTitles(o).in("user_id", old).gt("synced_at", since).order("synced_at")) : none,
    old.length ? allRows((o) => sb.from("swipe_gone").select("user_id,title_id,gone_at", o).in("user_id", old).gt("gone_at", since).order("gone_at")) : none,
    added.length ? allRows((o) => swipesWithTitles(o).in("user_id", added).order("user_id").order("title_id")) : none,
  ]);
  const error = ch.error || gone.error || more.error; if (error) return { error };
  const key = (r) => r.user_id + "|" + r.title_id, rows = new Map(), films = new Map((c.titles || []).map((t) => [t.id, t]));
  for (const r of c.rows) if (ids.includes(r.user_id)) rows.set(key(r), { ...r, titles: films.get(r.title_id) || S.titles.get(r.title_id) || null });
  for (const g of gone.data) { const r = rows.get(key(g)); if (r && stamp(r.synced_at) <= stamp(g.gone_at)) rows.delete(key(g)); }
  const phone = new Set(rows.keys()); // still this phone's copy, so they can't confirm an unsent swipe (applySwipes' outbox check)
  for (const r of [...ch.data, ...more.data]) { rows.set(key(r), r); phone.delete(key(r)); }
  // a film this phone never saved (rare): fetch just those, so every row still has its film
  const lost = [...rows.values()].filter((r) => !r.titles).map((r) => r.title_id);
  for (let i = 0; i < lost.length; i += 150) {
    const { data, error } = await sb.from("titles").select(TCOLS).in("id", lost.slice(i, i + 150)); if (error) return { error };
    const got = new Map(data.map((t) => [t.id, t])); for (const r of rows.values()) if (!r.titles) r.titles = got.get(r.title_id) || null;
  }
  let cursor = stamp(c.cursor);
  for (const r of ch.data) cursor = Math.max(cursor, stamp(r.synced_at));
  for (const g of gone.data) cursor = Math.max(cursor, stamp(g.gone_at));
  for (const r of more.data) cursor = Math.max(cursor, stamp(r.synced_at));
  return { rows: [...rows.values()], cursor: new Date(cursor).toISOString(), full: c.full, phone, error: null, changed: ch.data.length + gone.data.length + more.data.length };
}
async function loadSwipes() {
  const ids = S.members.map((m) => m.id), rid = S.room?.id, before = S.swipesRoom === rid ? swipeSig() : null;
  const c = S.user && !S.previewUser && rid ? await idb.get("swipes:" + rid) : null;
  let got = c?.rows && c.cursor && c.full && c.uid === S.user.id && Date.now() - c.full < FULL_EVERY ? await swipeDelta(c, ids) : null;
  if (!got || got.error) {
    const r = await allRows((o) => swipesWithTitles(o).in("user_id", ids).order("user_id").order("title_id"), S.swipeGuess || 0);
    let cursor = 0; for (const s of r.data || []) cursor = Math.max(cursor, stamp(s.synced_at));
    got = { rows: r.data, error: r.error, cursor: cursor ? new Date(cursor).toISOString() : null, full: Date.now() };
  }
  const { rows: data, error } = got;
  if (error) {
    // offline or the server failed: keep the saved copy on screen rather than wiping it
    if (S.swipesRoom === rid) return toast("Couldn't refresh your swipes. Showing the saved ones.", 3500);
    toast("Couldn't load your swipes. " + friendly(error), 4000);
  }
  if (S.room?.id !== rid) return; // switched rooms while this was loading
  applySwipes(data, !error, got.phone);
  S.swipeGuess = (data || []).length; S.swipesRoom = rid; S.swipesFrom = "server";
  if (!error) S.sync = { rid, cursor: got.cursor, full: got.full, memberIds: ids };
  updateBadge();
  // (Dec 16 2026, owner: Matches was empty on the first tap after opening, full after switching tabs) a tab opened before
  // the swipes arrived showed a placeholder; paint it now. A tab drawn from the saved copy only moves if something changed.
  repaintLists(before !== null && before !== swipeSig());
  if (!error) saveSwipeCache();
}
// the swipes for this room haven't arrived yet (the first seconds after opening, or after switching rooms)
const swipesPending = () => !!S.room && S.swipesRoom !== S.room.id;
const skGrid = (n, cls) => `<div class="${cls}">${Array.from({ length: n }, () => `<div class="mtile sk-tile"><div class="mpost sk"></div><div class="mt"><i class="skl" style="width:70%"></i></div><div class="mi"><i class="skl" style="width:40%"></i></div></div>`).join("")}</div>`;
// ---------- swipe outbox (like a chat app's unsent messages): a swipe is kept on the phone until the server confirms it ----------
const outbox = () => { try { return JSON.parse(store.get("outbox-" + S.user?.id) || "{}"); } catch { return {}; } };
const saveOutbox = (box) => store.set("outbox-" + S.user?.id, Object.keys(box).length ? JSON.stringify(box) : null);
// back online: send whatever is still waiting
addEventListener("online", () => { if (S.user && !S.previewUser) for (const s of Object.values(outbox())) sendSwipe(s); });
async function sendSwipe(s) {
  const { titles, ...row } = s;
  const { error } = await sb.from("swipes").upsert(row);
  if (error) return error;
  const box = outbox();
  if (box[row.title_id]?.updated_at === row.updated_at) { delete box[row.title_id]; saveOutbox(box); }
  return null;
}

// ---------- preference question cards ----------
const QUESTIONS = [
  { key: "never", icon: "🚫", q: "Anything you never want to see?", multi: true,
    opts: [["horror", "Horror"], ["gore", "Gore / violence"], ["anime", "Anime"], ["reality", "Reality shows"], ["sad", "Sad endings"], ["musicals", "Musicals"], ["war", "War"], ["slow", "Slow-burn"]] },
  { key: "langs", icon: "🗣", q: "Languages you're happy with?", multi: true,
    opts: [["en", "English"], ["hi", "Hindi"], ["ta", "Tamil"], ["te", "Telugu"], ["ml", "Malayalam"], ["ko", "Korean"], ["ja", "Japanese"], ["es", "Spanish"], ["any", "Any — subtitles are fine"]] },
  { key: "genres", icon: "❤️", q: "Genres you love most?", multi: true,
    opts: [["Comedy", "Comedy"], ["Romance", "Romance"], ["Thriller", "Thriller"], ["Action", "Action"], ["Drama", "Drama"], ["Science Fiction", "Sci-fi"], ["Fantasy", "Fantasy"], ["Mystery", "Mystery"], ["Crime", "Crime"], ["Animation", "Animation"], ["Documentary", "Documentary"], ["Horror", "Horror"]] },
  { key: "length", icon: "⏱", q: "For films, usually how long?", multi: false, opts: [["90", "Under 1.5h"], ["120", "Under 2h"], ["any", "Any length"]] },
  { key: "era", icon: "📅", q: "Classics, recent, or both?", multi: true, opts: [["classic", "Classics (before 2000)"], ["2000s", "2000s–2010s"], ["recent", "Recent (last 5 years)"], ["mix", "A mix of all"]] },
  { key: "series", icon: "📺", q: "For series: short or long?", multi: false, opts: [["short", "Short (1–2 seasons)"], ["long", "Long, many seasons"], ["either", "Either"]] },
];
const NEVER_GENRES = { horror: ["Horror"], reality: ["Reality"], war: ["War", "War & Politics"], musicals: ["Music"] };
const GENRE_ALIAS = { "Science Fiction": ["Sci-Fi & Fantasy"], Fantasy: ["Sci-Fi & Fantasy"], Action: ["Action & Adventure"] };
S.prefs = new Map(); // user_id -> { key: row }
S.session = { sinceQ: 0, qShown: 0, asked: new Set(), swipes: 0 };
const ans = (uid, key) => S.prefs.get(uid)?.[key]?.answer || null;
async function loadPrefs() {
  const ids = S.members.map((m) => m.id);
  const [{ data }, { data: profs }] = await Promise.all([sb.from("user_prefs").select("*").in("user_id", ids), sb.from("profiles").select("id, note").in("id", ids)]);
  S.prefs = new Map();
  for (const r of data || []) (S.prefs.get(r.user_id) || S.prefs.set(r.user_id, {}).get(r.user_id))[r.key] = r;
  for (const p of profs || []) { const m = S.members.find((x) => x.id === p.id); if (m) m.note = p.note; }
}
// does this person's "never" list rule the title out?
function neverVeto(uid, t) {
  for (const k of ans(uid, "never") || []) {
    if (k === "anime" ? (t.genres || []).includes("Animation") && t.original_language === "ja" : (NEVER_GENRES[k] || []).some((g) => (t.genres || []).includes(g))) return true;
  }
  return false;
}
// stated preferences nudge the predicted fit
// a person's own topic chips: { topic: "more" | "less" }
function chipsOf(uid) {
  const out = {};
  for (const [k, r] of Object.entries(S.prefs.get(uid) || {})) if (k.startsWith("topic:")) { const v = Array.isArray(r.answer) ? r.answer[0] : r.answer; if (v === "more" || v === "less") out[k.slice(6)] = v; }
  return out;
}
// chips nudge, never filter: at most +0.2 for "more", −0.25 for "less" (taste ratings sit in about ±0.6)
function chipAdjust(uid, t) {
  let up = 0, down = 0;
  for (const [topic, v] of Object.entries(chipsOf(uid))) if (Topics.hasTopic(t, topic)) v === "more" ? (up += 0.1) : (down += 0.15);
  return Math.min(0.2, up) - Math.min(0.25, down);
}
function prefAdjust(uid, t) {
  let a = chipAdjust(uid, t); const gs = t.genres || [];
  const love = ans(uid, "genres") || [];
  a += 0.15 * Math.min(2, love.filter((g) => gs.includes(g) || (GENRE_ALIAS[g] || []).some((x) => gs.includes(x))).length);
  const langs = ans(uid, "langs");
  if (langs?.length && !langs.includes("any") && t.original_language && !langs.includes(t.original_language)) a -= 0.4;
  const len = ans(uid, "length")?.[0];
  if (t.media_type === "movie" && t.runtime && len && len !== "any" && t.runtime > Number(len) + 10) a -= 0.25;
  const ser = ans(uid, "series")?.[0];
  if (t.media_type === "tv" && t.seasons && ser === "short" && t.seasons > 2) a -= 0.25;
  if (t.media_type === "tv" && t.seasons && ser === "long" && t.seasons <= 1 && t.show_status !== "Returning Series") a -= 0.15;
  return a;
}

// ---------- taste, group scoring & variety ----------
// the built-in chips, in row order (the last two are limits, not moods)
const MOOD_LIST = [["light", "Light & fun"], ["comedy", "Comedy"], ["romance", "Romance"], ["thrill", "Thriller"], ["action", "Action"], ["emotional", "Emotional"],
  ["mind", "Mind-bending"], ["horror", "Horror"], ["animated", "Animated"], ["family", "Family"], ["short", "Under 2h"], ["clean", "Nothing awkward"]];
const MOOD_NAMES = Object.fromEntries(MOOD_LIST);
const MOODS = {
  light: ["Comedy", "Romance", "Family", "Animation", "Music"],
  comedy: ["Comedy"],
  romance: ["Romance"],
  thrill: ["Thriller", "Crime", "Mystery"],
  action: ["Action", "Adventure", "Action & Adventure", "War", "War & Politics"],
  emotional: ["Drama", "History"],
  mind: ["Science Fiction", "Sci-Fi & Fantasy", "Fantasy", "Mystery"],
  horror: ["Horror"],
  animated: ["Animation"],
  family: ["Family", "Kids"],
};
// TMDB keywords catch mood fits that genres miss (a "time loop" drama is still mind-bending)
const MOOD_KW = {
  light: ["feel-good", "lighthearted", "feel good", "heartwarming", "romcom", "buddy comedy"],
  mind: ["time loop", "time travel", "plot twist", "twist ending", "parallel world", "alternate reality", "dream", "nonlinear timeline", "simulation", "mind-bending"],
  emotional: ["tearjerker", "grief", "loss of loved one", "coming of age", "terminal illness", "father son relationship", "mother daughter relationship"],
  thrill: ["heist", "whodunit", "murder mystery", "serial killer", "cat and mouse", "conspiracy", "detective"],
  romance: ["love triangle", "first love", "romantic comedy", "slow burn", "enemies to lovers"],
};
// "Nothing awkward": no adult rating and no explicit-scene keywords; titles we know nothing about stay out
const isClean = (t) => !t.mature && t.cert !== "A" && t.cert !== "S" && (!!t.cert || (t.keywords || []).length > 0);
const fitsOne = (t, mood) => mood.startsWith("c:") ? !!S.labels?.get(t.id)?.has(mood.slice(2))
  : mood === "short" ? (t.media_type === "tv" || (t.runtime && t.runtime <= 115))
  : mood === "clean" ? isClean(t)
  : !MOODS[mood] || (t.genres || []).some((g) => MOODS[mood].includes(g)) || (MOOD_KW[mood] || []).some((k) => (t.keywords || []).includes(k));
// Several chips can be on at once, kept as one string ("comedy+action+short"). Like a shop's filters:
// moods in the same row mean "any of these" (Comedy or Action), while limits (Under 2h, Nothing awkward) must all hold.
const LIMIT_MOODS = new Set(["short", "clean"]);
const moodParts = (m) => !m || m === "any" ? [] : m.split("+").filter(Boolean);
const moodKinds = (m) => moodParts(m).filter((x) => !LIMIT_MOODS.has(x));
const customParts = (m) => moodParts(m).filter((x) => x.startsWith("c:")).map((x) => x.slice(2));
const moodHits = (t, m) => moodKinds(m).filter((k) => fitsOne(t, k));
function fitsMood(t, mood) {
  const p = moodParts(mood); if (!p.length) return true;
  if (p.length === 1) return fitsOne(t, p[0]);
  const kinds = p.filter((x) => !LIMIT_MOODS.has(x));
  return (!kinds.length || kinds.some((k) => fitsOne(t, k))) && p.filter((x) => LIMIT_MOODS.has(x)).every((k) => fitsOne(t, k));
}
S.mood = store.get("mood") || "any";
// A chip is a filter, not a nudge: with one on, the deck holds only that category's cards (taste still sets their order).
// ✨ Any is untouched. "Swipe other cards meanwhile" on the loading screen (moodBypass) lifts it until the category has cards.
const catMode = () => S.mood !== "any" && !S.moodBypass;
// "Back again" cards: a swiped title only ever returns inside a category you picked (never in ✨ Any),
// and only once its wait is over (left once: 30–45 days; want/maybe: 60–80 days). Never a title someone has seen,
// never one passed on twice, never one the room already matched. At most BACK_PER_DAY a day, spaced out in the deck.
function comesBackInCategory(id) {
  const s = S.swipes.get(id); if (!s) return false;
  if (s.status === "no" && (s.rounds || 1) !== 1) return false;
  if (!["no", "want", "maybe"].includes(s.status)) return false;
  if (s.status !== "no" && !(S.members.length < 2 || S.members.some((m) => !swipeOf(m.id, id)))) return false;
  const t = S.titles?.get(id) || s.titles;
  if (t && ["perfect", "good", "maybe", "rewatch"].includes(groupTier(t)?.tier)) return false;
  const at = dueAt(s); return at != null && at <= Date.now();
}
const BACK_PER_DAY = 3, BACK_EVERY = 15, BACK_GAP = 10;
function backToday() {
  const k = "backDay-" + S.user.id, today = new Date().toDateString();
  let b; try { b = JSON.parse(store.get(k) || "null"); } catch { b = null; }
  return b && b.day === today ? b : { day: today, ids: [] };
}
function countBack(t) {
  if (!t?.back) return;
  const b = backToday(); if (b.ids.includes(t.id)) return;
  b.ids.push(t.id); store.set("backDay-" + S.user.id, JSON.stringify(b));
}
// keep only today's allowance of back cards (oldest-due first; the rest wait for another day), then space them out
function paceBack(deck) {
  const b = backToday(), left = Math.max(0, BACK_PER_DAY - b.ids.length);
  const backs = deck.filter((t) => t.back);
  const fresh = backs.filter((t) => !b.ids.includes(t.id)).sort((x, y) => (dueAt(S.swipes.get(x.id)) || 0) - (dueAt(S.swipes.get(y.id)) || 0));
  const keep = new Set([...backs.filter((t) => b.ids.includes(t.id)), ...fresh.slice(0, left)].map((t) => t.id));
  const rest = deck.filter((t) => !t.back);
  const placed = [];
  let prev = -Infinity;
  for (const t of deck.filter((t) => t.back && keep.has(t.id))) {
    const want = Math.max(deck.indexOf(t), placed.length ? prev + BACK_EVERY : 3);
    const i = Math.min(want, rest.length + placed.length);
    if (i - prev < BACK_GAP) continue; // no room to keep it apart today: it waits
    placed.push([i, t]); prev = i;
  }
  const out = rest.slice();
  for (const [i, t] of placed) out.splice(Math.min(i, out.length), 0, t);
  deck.length = 0; deck.push(...out);
}
// "no"/👎 teach strongly, ♥/? only nudge; everything fades over ~2 months
// a left swipe means "not tonight", not "never": it only leans away a little
// (Dec 16 2026, owner) "Seen, meh" = it was OK: neutral, neither towards nor away (so is "Seen, not rated yet")
const W = { want: 0.5, maybe: 0.25, liked: 0.6, meh: 0, unrated: 0, disliked: -1, no: -0.3 };
const daysAgo = (ts) => (Date.now() - new Date(ts).getTime()) / 864e5;
function swipesOf(uid) {
  return uid === S.user.id ? [...S.swipes.values()] : [...S.others.values()].flat().filter((o) => o.user_id === uid);
}
function swipeOf(uid, id) {
  return uid === S.user.id ? S.swipes.get(id) : (S.others.get(id) || []).find((o) => o.user_id === uid);
}
const tasteCache = new Map();
// learned topics per person, recomputed only when the swipe count changes
const topicCache = new Map();
function learnedOf(uid) {
  const sw = swipesOf(uid), key = sw.length + ":" + S.titles.size;
  const hit = topicCache.get(uid); if (hit?.key === key) return hit.list;
  const list = Topics.learnTopics(sw, (id) => S.titles.get(id), [...S.titles.values()]);
  topicCache.set(uid, { key, list }); return list;
}
function tasteOf(uid) {
  if (tasteCache.has(uid)) return tasteCache.get(uid);
  const acc = {}, n = {};
  for (const s of swipesOf(uid)) {
    const t = S.titles.get(s.title_id); if (!t) continue;
    const w = s.status === "watched" ? W[verdictOf(s)] : W[s.status];
    if (!w) continue;
    const d = Math.exp(-daysAgo(s.updated_at) / 60);
    for (const g of t.genres || []) { acc[g] = (acc[g] || 0) + w * d; n[g] = (n[g] || 0) + d; }
    for (const p of peopleOf(t)) { acc[p] = (acc[p] || 0) + w * d; n[p] = (n[p] || 0) + d; }
  }
  const out = {}; for (const g in acc) out[g] = acc[g] / (n[g] + 2);
  tasteCache.set(uid, out); return out;
}
// director/creator + top-billed cast, as taste keys ("p:Name"); a light extra signal next to genres
const peopleOf = (t) => [...(t.directors || []), ...(t.cast_names || []).slice(0, 3)].map((n) => "p:" + n);
function predict(uid, t) {
  const taste = tasteOf(uid), gs = t.genres || [];
  const g = gs.length ? gs.reduce((a, x) => a + (taste[x] || 0), 0) / gs.length : 0;
  const r = t.rating ? (t.rating - 6.5) / 10 : 0;
  const ps = peopleOf(t).filter((p) => taste[p] != null);
  const who = ps.length ? Math.max(-0.15, Math.min(0.15, ps.reduce((a, p) => a + taste[p], 0) / ps.length)) : 0;
  return Math.max(-0.6, Math.min(0.6, g + r + who + prefAdjust(uid, t)));
}
// one person's signal on a title
function signal(uid, t) {
  const s = swipeOf(uid, t.id);
  if (!s) return { v: neverVeto(uid, t) ? -1 : predict(uid, t), voted: false };
  if (s.status === "no") return { veto: true, voted: true };
  if (s.status === "want") return { v: daysAgo(s.updated_at) > 45 ? 1 : 2, want: true, voted: true };
  if (s.status === "maybe") return { v: 1, voted: true };
  return { v: s.liked === false ? -1 : s.liked ? 0.5 : 0.3, watched: true, liked: s.liked, voted: true };
}
// group verdict: tier + score (average blended with the least-happy person)
//   perfect  everyone strong (♥, or watched 👍), at least one hasn't seen it     → full pop-up + jingle
//   good     everyone voted, nobody negative, at least one strong               → banner
//   maybe    everyone voted, all lukewarm (? or watched-unrated)               → dot; comes back as "You both said maybe"
//   rewatch  everyone has watched and liked it                                  → "Rewatch together" shelf
//   vote     I've voted, someone hasn't yet (never shown before I vote: votes stay blind)
const MATCHED = new Set(["perfect", "good", "maybe"]);
function groupTier(t) {
  if (S.members.length < 2) return null;
  const sig = S.members.map((m) => signal(m.id, t));
  if (sig.some((x) => x.veto || (x.voted && x.v < 0))) return null;
  const vals = sig.map((x) => x.v), mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const score = 0.7 * mean + 0.3 * Math.min(...vals);
  const strong = (x) => x.want || x.liked === true, unvoted = sig.filter((x) => !x.voted);
  if (!unvoted.length) {
    if (sig.every((x) => x.watched)) return sig.every((x) => x.liked === true) ? { tier: "rewatch", score } : null;
    if (sig.every(strong)) return { tier: "perfect", score: score + 10 };
    if (sig.some(strong)) return { tier: "good", score: score + 5 };
    return { tier: "maybe", score: score + 2 };
  }
  const meIdx = S.members.findIndex((m) => m.id === S.user.id);
  if (meIdx < 0 || !sig[meIdx].voted) return null;
  if (sig.some(strong) && unvoted.every((x) => x.v >= -0.1)) return { tier: "vote", score, waiting: S.members.filter((m, i) => !sig[i].voted).map((m) => m.id) };
  return null;
}
// genres watched in the last week get pushed down (variety guard)
function recentGenres() {
  const c = {};
  for (const s of S.swipes.values()) if (s.status === "watched" && daysAgo(s.updated_at) < 7)
    for (const g of S.titles.get(s.title_id)?.genres || []) c[g] = (c[g] || 0) + 1;
  return c;
}
function deckScore(t, shown, recent) {
  const others = S.members.filter((m) => m.id !== S.user.id);
  let social = 0;
  for (const m of others) {
    const s = swipeOf(m.id, t.id);
    social += !s ? predict(m.id, t) * 0.2 : s.status === "want" ? 0.8 : s.status === "maybe" ? 0.5 : s.status === "no" ? -0.4 : 0;
  }
  if (others.length) social /= others.length;
  const mine = predict(S.user.id, t);
  const mood = S.mood === "any" ? 0 : fitsMood(t, S.mood) ? 0.8 + 0.1 * Math.max(0, moodHits(t, S.mood).length - 1) : -0.4;
  const variety = -0.15 * Math.min(3, (t.genres || []).reduce((a, g) => a + (recent[g] || 0), 0));
  const explore = ["different", "new", "throwback", "explore", "theme", "theatres", "mustsee"].includes(t.source) ? 0.3 : t.season ? 0.8 : t.source === "sequel" ? 0.4 : 0;
  const balance = S.mixTarget ? Mix.balanceBonus(t, S.mixTarget, S.recentMix || {}) : 0; // fill gaps in what you've recently seen, ±0.3
  const calib = t.source === "calibration" ? (S.swipes.size < 10 ? 3 : 0) : 0;
  // old or foreign titles already queued that aren't acclaimed enough sink in ✨ Any (sequels, new seasons and your own adds are exempt)
  // inside a category the same holds, except where the category's own name asks for old or foreign titles
  const bar = !t.season && !["sequel", "manual", "calibration", "theatres"].includes(t.source) && !Mix.passesBar(t, S.barSkip || {}) ? -0.8 : 0;
  const myNever = neverVeto(S.user.id, t) ? -1.2 : 0;
  const seenPenalty = shown[t.id] && !t.back ? -2 : 0;
  const lift = t.back?.both ? 1.5 : !S.swipes.has(t.id) && (S.others.get(t.id) || []).length ? 0.3 : 0;
  const fingerprint = Math.max(-0.3, Math.min(0.3, (S.tasteScores?.get(t.id) || 0) * 1.5)); // closeness to what you liked (More like this fingerprints)
  return social + mine + mood + variety + explore + calib + bar + myNever + seenPenalty + lift + fingerprint + balance;
}
// Shuffle weighted by score instead of a strict best-first sort (Plackett–Luce sampling via the Gumbel trick).
// Good matches still tend to come early, but a card's place is a draw, not a ranking:
// a weaker card can land up front and a strong one can wait, so the deck never reads as a falling straight line.
// DECK_TEMP sets how loose it is: higher = more shuffle. Big boosts (calibration +3, seen −2) still dominate.
const DECK_TEMP = 0.7;
const gumbel = () => -Math.log(-Math.log(Math.random() * 0.999999 + 1e-9));
function sampleOrder(deck, sc) {
  const pinned = (t) => t.source === "calibration" && S.swipes.size < 10; // teach-the-app cards always come first
  const key = new Map(deck.map((t) => [t.id, sc.get(t.id) / DECK_TEMP + gumbel() + (pinned(t) ? 100 : 0)]));
  deck.sort((a, b) => key.get(b.id) - key.get(a.id));
}
// With two people, the partner's votes dominate the score, so their wants would bunch up at the top.
// Space them out: at most one already-voted-by-someone card in any three in a row.
function spaceVoted(deck) {
  const voted = (t) => !S.swipes.has(t.id) && (S.others.get(t.id) || []).length > 0;
  for (let i = 1; i < Math.min(deck.length, 40); i++) {
    if (!voted(deck[i]) || !deck.slice(Math.max(0, i - 2), i).some(voted)) continue;
    const j = deck.findIndex((t, k) => k > i && !voted(t));
    if (j > 0) deck.splice(i, 0, deck.splice(j, 1)[0]);
  }
}

// room target mix (from everyone's positive swipes + stated prefs) and the mix of the last 20 cards you were shown
function computeMix(shown) {
  const prefsOf = (uid) => Object.fromEntries(["never", "langs", "era", "length"].map((k) => [k, ans(uid, k)]).filter(([, v]) => v));
  const positives = (uid) => [...(uid === S.user.id ? S.swipes.values() : [...S.others.values()].flat().filter((s) => s.user_id === uid))]
    .filter((s) => Mix.isPositive(s)).map((s) => S.titles.get(s.title_id)).filter((t) => t?.media_type === S.media);
  // everything they swiped, so learning is a like-rate per bucket rather than a share of likes
  const shownOf = (uid) => [...(uid === S.user.id ? S.swipes.values() : [...S.others.values()].flat().filter((s) => s.user_id === uid))]
    .map((s) => S.titles.get(s.title_id)).filter((t) => t?.media_type === S.media);
  S.mixTarget = Mix.roomTarget(S.members.map((m) => Mix.personTarget(positives(m.id), prefsOf(m.id), S.media, shownOf(m.id))));
  const last = Object.entries(shown).sort((a, b) => b[1] - a[1]).map(([id]) => S.titles.get(id)).filter((t) => t?.media_type === S.media).slice(0, 20);
  S.recentMix = Mix.mixOf(last);
}
// spacing: no same main genre or tone back-to-back, a director at most once per 12 cards (see mix.js)
function spreadOut(deck) { Mix.spread(deck); }

// Part 1 before Part 2: cards from the same franchise keep their slots but are re-dealt in release order
function franchiseOrder(deck) {
  const by = new Map();
  deck.forEach((t, i) => { if (t.collection_id && t.collection_part) (by.get(t.collection_id) || by.set(t.collection_id, []).get(t.collection_id)).push(i); });
  for (const idx of by.values()) {
    if (idx.length < 2) continue;
    const cards = idx.map((i) => deck[i]).sort((a, b) => a.collection_part - b.collection_part);
    idx.forEach((i, k) => (deck[i] = cards[k]));
  }
}

async function loadTasteScores(ids) {
  if (!ids.length) return;
  const { data } = await sb.rpc("taste_scores", { ids });
  S.tasteScores = new Map((data || []).map((r) => [r.title_id, r.score]));
}
// give new titles their "More like this" fingerprints in the background
let embedding = false;
async function embedMissing() {
  if (embedding || !S.room) return; embedding = true;
  try { await fn({ action: "embed", room_id: S.room.id }, "extras"); } catch (e) { console.warn("embed", e.message); }
  embedding = false;
}

async function loadDeck(opt = {}) {
  // No reshuffling (Dec 16): the cards already lined up keep their order and their badge, and only new cards join
  // at the end, like a feed. That holds on first open (the saved cards, the one you left on top first), after a refill
  // and after any other reload. Only a new category, Films/Series switch or "show all cards" deals a fresh deck.
  const deckKey = `${S.mood}|${S.media}|${S.moodBypass ? 1 : 0}`;
  const keepOrder = !S.moodLoading && (S.loading || S.deckKey === deckKey) ? S.deck.filter((t) => !t.qcard) : [];
  S.deckKey = deckKey;
  const [{ data }, { data: lab }] = await Promise.all([
    sb.from("room_deck").select(`reason, source, added_at, titles!inner(${TCOLS})`).eq("room_id", S.room.id)
      .eq("titles.media_type", S.media).order("added_at", { ascending: false }).limit(300),
    sb.from("category_titles").select("category_id,title_id").eq("room_id", S.room.id),
  ]);
  S.titles = S.titles || new Map();
  // which of the room's own categories each title is in (a title can be in several)
  S.labels = new Map(); for (const r of lab || []) (S.labels.get(r.title_id) || S.labels.set(r.title_id, new Set()).get(r.title_id)).add(r.category_id);
  if (S.moodBypass && S.mood !== "any" && (data || []).filter((d) => !S.swipes.has(d.titles.id) && fitsMood(d.titles, S.mood)).length >= 4) S.moodBypass = false; // the category's cards have arrived
  const now = Date.now();
  // titles the room already matched stay in the Matches tab: the 60/90-day ladder never brings them back to swipe.
  // The one exception is a title everyone said maybe to: it may be asked again once ever (rounds is kept on the
  // server, so a second phone can't ask twice), a week after your maybe, and no more than one a day per person.
  const tierOf = (id) => { const t = S.titles.get(id) || S.swipes.get(id)?.titles; return t ? groupTier(t)?.tier : null; };
  const allMaybe = (id) => S.members.length > 1 && S.members.every((m) => swipeOf(m.id, id)?.status === "maybe");
  const isToday = (ts) => new Date(ts).toDateString() === new Date().toDateString();
  const askedToday = [...S.swipes.values()].some((s) => s.status === "maybe" && (s.rounds || 1) >= 2 && isToday(s.updated_at) && allMaybe(s.title_id));
  const reask = askedToday ? null : [...S.swipes.values()]
    .filter((s) => s.status === "maybe" && (s.rounds || 1) === 1 && daysAgo(s.updated_at) >= 7 && s.titles?.media_type === S.media && allMaybe(s.title_id) && tierOf(s.title_id) === "maybe")
    .sort((a, b) => new Date(a.updated_at) - new Date(b.updated_at))[0]?.title_id ?? null;
  const bothMaybe = (id) => id === reask;
  // ✨ Any never brings swiped cards back (they return only inside a category); the one exception is the rare everyone-said-maybe re-ask
  const due = (id) => bothMaybe(id);
  const shown0 = JSON.parse(store.get("shown-" + S.user.id) || "{}");
  // a show you rated comes back once when a new season starts (left swipe just dismisses it, your 👍 stays)
  const gone = JSON.parse(store.get("seasonGone") || "{}");
  const seasonBack = (d) => { const s = S.swipes.get(d.titles.id); return d.source === "season" && s && new Date(d.added_at) > new Date(s.updated_at) && !gone[d.titles.id + "@" + d.added_at.slice(0, 10)]; };
  const rows = (data || []).filter((d) => (!S.swipes.has(d.titles.id) && !(shown0[d.titles.id] && now - shown0[d.titles.id] > 30 * 864e5 && now - new Date(d.added_at).getTime() > 30 * 864e5)) || due(d.titles.id) || seasonBack(d)
    || (catMode() && fitsMood(d.titles, S.mood) && comesBackInCategory(d.titles.id)));
  for (const d of rows) S.titles.set(d.titles.id, d.titles);
  // titles you swiped that are due to come back but aren't in this room's deck (e.g. added via search)
  const inDeck = new Set(rows.map((d) => d.titles.id));
  for (const s of S.swipes.values()) if (due(s.title_id) && !inDeck.has(s.title_id) && s.titles?.media_type === S.media) { rows.push({ titles: s.titles, reason: null, source: null }); inDeck.add(s.title_id); }
  const cats = customParts(S.mood);
  if (catMode() && cats.length) {
    // a category spans the whole catalogue, not just this room's deck: bring in its titles from outside the deck too
    for (const s of S.swipes.values()) if (!inDeck.has(s.title_id) && s.titles?.media_type === S.media && fitsMood(s.titles, S.mood) && comesBackInCategory(s.title_id)) { rows.push({ titles: s.titles, reason: null, source: "category" }); inDeck.add(s.title_id); }
    const missing = [...S.labels].filter(([id, c]) => cats.some((x) => c.has(x)) && !inDeck.has(id) && !S.swipes.has(id)).map(([id]) => id);
    for (let i = 0; i < missing.length; i += 150) {
      const { data: ex } = await sb.from("titles").select(TCOLS).in("id", missing.slice(i, i + 150)).eq("media_type", S.media);
      for (const t of ex || []) { rows.push({ titles: t, reason: null, source: "category" }); inDeck.add(t.id); }
    }
    for (const d of rows) S.titles.set(d.titles.id, d.titles);
  }
  tasteCache.clear();
  await loadTasteScores(rows.map((d) => d.titles.id));
  const shown = JSON.parse(store.get("shown-" + S.user.id) || "{}"), recent = recentGenres();
  S.deck = rows.map((d) => {
    const s = S.swipes.get(d.titles.id), season = seasonBack(d) ? d.reason || "New season" : null;
    const back = s && !season ? { status: s.status, liked: s.liked, days: Math.max(1, Math.round(daysAgo(s.updated_at))), both: bothMaybe(d.titles.id) } : null;
    return { ...d.titles, reason: d.reason, source: d.source, added_at: d.added_at, back, season, seasonKey: season ? d.titles.id + "@" + d.added_at?.slice(0, 10) : null };
  });
  // inside a category: only its cards; calibration cards there are just ordinary cards (no pinning, no badge)
  if (catMode()) S.deck = S.deck.filter((t) => fitsMood(t, S.mood)).map((t) => t.source === "calibration" ? { ...t, source: "category", reason: null } : t);
  computeMix(shown);
  S.barSkip = cats.length === 1 && moodKinds(S.mood).length === 1 ? Mix.barSkipFor(S.customMoods.find((m) => m.id === cats[0])?.label) : {};
  const sc = new Map(S.deck.map((t) => [t.id, deckScore(t, shown, recent)]));
  const pin = keepOrder.length ? 1 : 0; // Today's 5 never goes in front of the card being read
  sampleOrder(S.deck, sc);
  if (catMode()) interleaveMoods(S.deck);
  spaceVoted(S.deck);
  spreadOut(S.deck);
  franchiseOrder(S.deck);
  placeToday(sc, pin);
  // a wildcard every 6th card, pulled from further down: only a card you haven't been shown yet and that has no
  // other reason to be here (today's pick, back again, new season, sequel, in cinemas), so a card never wears two badges
  const plain = (t) => !shown[t.id] && !t.today && !t.back && !t.season && !t.wildcard && !["sequel", "theatres", "calibration"].includes(t.source);
  for (let i = 5; i < S.deck.length - 1; i += 6) {
    const js = []; for (let j = i + 1; j < S.deck.length; j++) if (plain(S.deck[j])) js.push(j);
    if (!js.length) break;
    const [w] = S.deck.splice(js[Math.floor(Math.random() * js.length)], 1); S.deck.splice(i, 0, { ...w, wildcard: true });
  }
  paceBack(S.deck);
  if (keepOrder.length) {
    // lined-up cards first, in their order and with the badge they had; everything new after them
    const fresh = new Map(S.deck.map((t) => [t.id, t])), kept = [];
    for (const k of keepOrder) {
      const t = fresh.get(k.id); if (!t) continue; // swiped, or no longer fits: gone
      fresh.delete(k.id);
      kept.push({ ...t, wildcard: !!k.wildcard, today: k.today ?? t.today });
    }
    S.deck = [...kept, ...fresh.values()];
  }
  if (S.qTop && !catMode()) S.deck.unshift(S.qTop); // question cards wait for ✨ Any
  prepareTasteQ();
  const moodKey = S.mood + S.media;
  const matching = S.mood === "any" ? -1 : S.deck.filter((t) => fitsMood(t, S.mood)).length;
  S.moodEmpty = false;
  if (S.mood !== "any" && !S.moodRefilled?.has(moodKey) && matching < 4) {
    (S.moodRefilled ||= new Set()).add(moodKey);
    // nothing for this mood yet → show a loading screen instead of unrelated cards
    S.moodLoading = matching === 0 ? moodLabel(S.mood) : null;
    renderDeck(); return refill(false, true);
  }
  S.moodLoading = null;
  if (matching === 0 && !S.moodBypass) { if (S.refillQueued) S.moodLoading = moodLabel(S.mood); else return scheduleMoodRetry(); } // fetched, but nothing fits yet: keep trying
  renderDeck();
  if (S.deck.length < REFILL_AT && !opt.fromRefill) refill();
}
// a reserve of cards is kept ready: below REFILL_AT left, the next REFILL_COUNT are fetched in the background,
// and again (one after another) until about RESERVE are waiting, so fast swiping never reaches the end
var REFILL_AT = 25, REFILL_COUNT = 20, RESERVE = 60;

function moodName(mood) {
  if (mood.startsWith("c:")) return S.customMoods.find((m) => "c:" + m.id === mood)?.label || "this category";
  return MOOD_NAMES[mood] || mood;
}
function moodLabel(mood) {
  const p = moodParts(mood); if (!p.length) return "Any";
  const kinds = p.filter((x) => !LIMIT_MOODS.has(x)).map(moodName), lims = p.filter((x) => LIMIT_MOODS.has(x)).map(moodName);
  return [kinds.join(" or "), ...lims].filter(Boolean).join(" · ");
}
// cards from each picked mood take turns (a card that fits several counts for the mood that has fewest so far)
function interleaveMoods(deck) {
  const kinds = moodKinds(S.mood); if (kinds.length < 2) return;
  const q = kinds.map(() => []), n = kinds.map(() => 0);
  for (const t of deck) {
    const hits = kinds.map((k, i) => fitsOne(t, k) ? i : -1).filter((i) => i >= 0);
    const i = hits.length ? hits.reduce((a, b) => n[b] < n[a] ? b : a) : 0;
    n[i]++; q[i].push(t);
  }
  deck.length = 0;
  while (q.some((a) => a.length)) for (const a of q) if (a.length) deck.push(a.shift());
}
// which picked mood the next refill asks the server for: the one with fewest cards in the deck right now
function refillMood() {
  const p = moodParts(S.mood); if (!p.length) return "any";
  const kinds = p.filter((x) => !LIMIT_MOODS.has(x)), pool = kinds.length ? kinds : p;
  if (pool.length === 1) return pool[0];
  const have = pool.map((k) => S.deck.filter((t) => fitsOne(t, k)).length), low = Math.min(...have);
  const tied = pool.filter((k, i) => have[i] === low);
  return tied[Math.floor(Math.random() * tied.length)];
}
async function refill(force, urgent) {
  let failed = null;
  if (S.refilling) { if (urgent) S.refillQueued = true; return; } // a fetch is running: run this one right after
  S.refilling = true; if (!S.deck.length || S.moodLoading) renderDeck();
  const media = S.media;
  try {
    const part = refillMood();
    const r = await fn({ action: "refill", room_id: S.room.id, media_type: media, count: REFILL_COUNT, mood: part, custom_mood: part.startsWith("c:") ? { id: part.slice(2) } : undefined });
    // label the new cards: a category refill waits for it (its cards only show once labelled); otherwise it runs in the background
    if (part.startsWith("c:")) await labelNew(part.slice(2)); else if (S.customMoods.length) labelNew(null);
    if (media === S.media) {
      const before = S.deck.length; S.refilling = false; await loadDeck({ keepFront: true, fromRefill: true }); embedMissing();
      if (force && S.deck.length === before) toast("No new picks right now");
      // the reserve isn't full yet and this one brought cards: fetch the next batch (stops when nothing new comes)
      if (S.deck.length > before && S.deck.length < RESERVE && media === S.media && !S.refillQueued) S.refillQueued = "reserve";
    }
  } catch (e) { failed = e; }
  S.refilling = false;
  if (failed) {
    if (S.mood !== "any" && !S.moodBypass && !S.deck.some((t) => fitsMood(t, S.mood))) scheduleMoodRetry(); // quietly keep trying
    else if (force) toast("Couldn't load picks: " + failed.message, 4000);
  }
  if (!S.deck.length || S.moodLoading || S.moodEmpty) renderDeck();
  if (S.refillQueued) { const why = S.refillQueued; S.refillQueued = false; if (why === "reserve") setTimeout(() => refill(), 400); else refill(false, true); }
}
// keep the loading screen and retry with growing gaps (~1.5 min in total) before giving up
const MOOD_RETRY_SECS = [3, 6, 10, 15, 20, 30];
function scheduleMoodRetry() {
  S.moodTries = (S.moodTries || 0) + 1;
  if (S.moodTries > MOOD_RETRY_SECS.length) { S.moodLoading = null; S.moodEmpty = moodLabel(S.mood); return renderDeck(); }
  S.moodLoading = moodLabel(S.mood); renderDeck();
  const mood = S.mood, media = S.media;
  setTimeout(() => { if (S.mood === mood && S.media === media && !S.moodBypass) refill(false, true); }, MOOD_RETRY_SECS[S.moodTries - 1] * 1000);
}

// ---------- extra details: who made it, age rating, seasons, franchise ----------
const fmtDay = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
// room-wide: how many titles by this person anyone in the room wanted or loved
function likedBy(t) {
  const pos = new Set();
  for (const s of [...S.swipes.values(), ...[...S.others.values()].flat()]) if (s.title_id !== t.id && (s.status === "want" || (s.status === "watched" && s.liked))) pos.add(s.title_id);
  const count = (name, key) => [...pos].filter((id) => (S.titles.get(id)?.[key] || []).slice(0, key === "cast_names" ? 3 : 2).includes(name)).length;
  for (const d of t.directors || []) { const n = count(d, "directors"); if (n >= 2) return `💡 You've liked ${n} by ${d}`; }
  for (const a of (t.cast_names || []).slice(0, 3)) { const n = count(a, "cast_names"); if (n >= 2) return `💡 You've liked ${n} with ${a}`; }
  return "";
}
function extraHTML(t, opt = {}) {
  const out = [];
  const facts = [t.cert ? `<span class="cert">${esc(t.cert)}</span>` : ""];
  if (t.media_type === "tv" && t.seasons) {
    const st = t.show_status === "Ended" || t.show_status === "Canceled" ? "Ended" : t.next_air ? `Next episode ${fmtDay(t.next_air)}` : t.show_status === "Returning Series" ? "Still running" : "";
    facts.push(`${t.seasons} season${t.seasons > 1 ? "s" : ""}${st ? " · " + st : ""}`);
  }
  if (t.collection_name && t.collection_part) facts.push(`Part ${t.collection_part} of ${esc(t.collection_name)}`);
  if (facts.filter(Boolean).length) out.push(`<div class="facts">${facts.filter(Boolean).join(" ")}</div>`);
  // every genre, then the room's own categories this title is in (tap one to open it)
  const genres = opt.genres === false ? [] : t.genres || [], cats = (S.customMoods || []).filter((m) => S.labels?.get(t.id)?.has(m.id));
  if (genres.length || cats.length) out.push(`<div class="tagrow">${genres.map((g) => `<span class="gtag">${esc(g)}</span>`).join("")}${cats.map((m) => `<button class="ctag" data-jump="c:${m.id}">🏷 ${esc(m.label)}</button>`).join("")}</div>`);
  const by = (t.directors || []).length ? `${t.media_type === "tv" ? "Created by" : "Directed by"} ${esc(t.directors.join(", "))}` : "";
  const cast = (t.cast_names || []).length ? `With ${esc(t.cast_names.slice(0, 4).join(", "))}` : "";
  if ((by || cast) && opt.credits !== false) out.push(`<div class="credits">🎬 ${[by, cast].filter(Boolean).join(" · ")}</div>`);
  const aff = likedBy(t); if (aff) out.push(`<div class="credits">${esc(aff)}</div>`);
  const from = topicLabels(t); if (from.length) out.push(`<div class="credits">🏷️ From: ${esc(from.join(", "))}</div>`);
  return out.join("");
}

// ---------- deck UI ----------
function cardHTML(t, opt = {}) {
  const waiting = !S.swipes.has(t.id) && (S.others.get(t.id) || []).some((o) => o.user_id !== S.user.id);
  const len = t.media_type === "tv" && t.seasons ? `${t.seasons} season${t.seasons > 1 ? "s" : ""}` : t.runtime ? (t.media_type === "movie" ? `${Math.floor(t.runtime / 60)}h ${t.runtime % 60}m` : `${t.runtime}m eps`) : "";
  const cinema = t.source === "theatres" && t.added_at && daysAgo(t.added_at) < 30;
  // one tag at most, most useful first
  let tag = t._prev ? ["prev", `↺ You said ${t._prev}`] : t.season ? ["gold", `📺 ${t.season}`] : t.back?.both ? ["gold", "🤔 You both said maybe"] : t.today ? ["wait", `✨ Today's 5 · ${t.today}`] : waiting ? ["wait", "⏳ Waiting on you"]
    : t.source === "sequel" ? ["", "➡️ Next in the series"] : cinema ? ["", /soon/.test(t.reason || "") ? "🗓️ In cinemas soon" : "🎟️ In cinemas"]
    : t.back ? ["", "↺ Back again"] : t.source === "calibration" ? ["", "🎯 Calibration"] : t.source === "new" ? ["", "🆕 New"] : t.source === "nearby" ? ["", "🧭 Near your likes"]
    : t.source === "throwback" ? ["", "🎞️ Throwback"] : t.wildcard || t.source === "explore" || t.source === "different" ? ["", "🃏 Wildcard"]
    : catMode() && moodKinds(S.mood).length > 1 && moodHits(t, S.mood).length ? ["", moodHits(t, S.mood).map(moodName).join(" · ")] : null;
  if (opt.page) tag = null;
  return `<div class="shade"></div>
    ${opt.page ? "" : `<div class="stamp want">WANT</div><div class="stamp no">NOPE</div><div class="stamp seen"><small>SEEN</small><span>${esc(G.seenWord("meh").toUpperCase())}</span></div><div class="stamp maybe">MAYBE</div>`}
    <div class="info">
      ${tag ? `<div class="kind ${tag[0]}">${tag[1]}</div>` : ""}
      <div class="t">${esc(t.title)}</div>
      <div class="meta">${t.year ? `<span>${t.year}</span>` : ""}${t.rating ? `<span class="star">★ ${t.rating}</span>` : ""}${len ? `<span>${len}</span>` : ""}${t.genres?.length ? `<span>${esc(t.genres.slice(0, 2).join(" · "))}</span>` : ""}</div>
      ${t.overview ? `<div class="ov">${esc(t.overview)}</div>` : ""}
      ${actsHTML(opt)}
    </div>`;
}
// ⓘ opens the card in place (Tinder-style): full story, why, where to watch, and who made it and who's in it (IMDb-style
// row of faces; tap one for their other films). "More like this" is its own swipe deck (openSimilar, further down).
// The opening is a "container transform" like Tinder's ⓘ and App Store cards: the title is the anchor and glides from where
// it sat to its new spot (FLIP: measure before and after, animate the difference), the blurred backdrop fades in (CSS),
// and the details rise in one after another. Springs + stagger come from the Motion library (motion.dev); if it can't
// load, the browser's own Web Animations run the same moves with an ease-out curve.
let Motion = null;
// kept on the phone with the app (sw.js FILES); the public copy is the fallback
import("./vendor/motion.js").catch(() => import("https://cdn.jsdelivr.net/npm/motion@15.0.2/+esm")).then((m) => { Motion = m; }).catch(() => {});
const SPRING_OPEN = Mv.SPRING.open, SPRING_CLOSE = Mv.SPRING.close;
// anim(el | elements, { y, scale, rotate, opacity, height: [from, to] }, opts) → promise that settles when the move ends
const MOVES = Mv.makeMoves(() => Motion), anim = MOVES.anim;
const titleTop = (card) => card.querySelector(".t")?.getBoundingClientRect().top ?? 0;
function spinIcon(btn, txt) {
  btn.textContent = txt;
  if (!RM.matches) anim(btn, { rotate: [txt === "✕" ? -90 : 90, 0], scale: [0.6, 1] }, SPRING_OPEN);
}
// director/creator, writers and the top cast with photos, from TMDB (one small call per title, kept for the session)
const creditsCache = new Map();
function loadCredits(t) {
  if (!creditsCache.has(t.id)) creditsCache.set(t.id, fn({ action: "credits", tmdb_id: t.tmdb_id, media_type: t.media_type }, "title-info").catch((e) => { creditsCache.delete(t.id); throw e; }));
  return creditsCache.get(t.id);
}
const initials = (n) => String(n || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
function faceHTML(p, media) {
  const role = p.eps ? `${p.role ? p.role + " · " : ""}${p.eps} ep${p.eps > 1 ? "s" : ""}` : p.role;
  return `<button class="face" data-person="${p.id}" data-name="${esc(p.name)}" data-photo="${esc(p.photo || "")}" data-media="${media}">${p.photo ? `<img loading="lazy" src="${poster(p.photo, "w185")}" alt="">` : `<i>${esc(initials(p.name))}</i>`}<b>${esc(p.name)}</b>${role ? `<span>${esc(role)}</span>` : ""}</button>`;
}
function peopleHTML(t, c) {
  const crew = c?.crew || [], cast = c?.cast || [];
  if (!crew.length && !cast.length) return "";
  return (crew.length ? `<div class="muted small sec-l">🎬 ${t.media_type === "tv" ? "Created by" : "Made by"}</div><div class="faces">${crew.map((p) => faceHTML(p, t.media_type)).join("")}</div>` : "")
    + (cast.length ? `<div class="muted small sec-l">🎭 Cast</div><div class="faces">${cast.map((p) => faceHTML(p, t.media_type)).join("")}</div>` : "");
}
// tap a face: who they are and their best-known films (or series), tap one to open it
async function personSheet(d) {
  const media = d.media === "tv" ? "tv" : "movie";
  sheet(`<div class="ps-head">${d.photo ? `<img src="${poster(d.photo, "w185")}" alt="">` : `<i>${esc(initials(d.name))}</i>`}<div><h3 style="margin:0">${esc(d.name)}</h3><div class="muted small">${media === "tv" ? "Series" : "Films"}, best known first</div></div></div>
    <div class="ps-grid">${SK_TILES(6)}</div>`, () => {});
  const grid = $("sheet-body").querySelector(".ps-grid");
  try {
    const { results = [] } = await fn({ action: "person", person_id: d.person, media_type: media });
    if (!grid.isConnected) return;
    const said = { want: "♥ Want", maybe: "? Maybe", no: "✕ Not tonight" };
    grid.innerHTML = results.length ? results.map((r) => { const id = `${media}:${r.tmdb_id}`, me = S.swipes.get(id);
      return tile({ id, title: r.title, poster_path: r.poster_path }, me ? (me.status === "watched" ? seenLabel(verdictOf(me)) : said[me.status] || "") : r.year || ""); }).join("") : `<div class="muted small">Nothing found.</div>`;
    grid.querySelectorAll(".tile").forEach((el) => el.onclick = async () => { el.style.opacity = ".5"; const t = await ensureTitle(el.dataset.id); el.style.opacity = ""; if (t) titleSheet(t); else toast("Couldn't open that one"); });
  } catch (e) { if (grid.isConnected) grid.innerHTML = `<div class="muted small">Couldn't load their titles. ${esc(friendly(e))}.</div>`; }
}
// ---------- the card's buttons: ▶ Trailer, Feel, More like this, ⓘ (Dec 19 2026, YouTube Music's player sheet) ----------
// The row of buttons stays put. Trailer, Feel or ⓘ slides the poster, title and buttons up as one block: the poster shrinks
// to a sharp band that fades into a dark tint of its own colours, the tapped button lights up white and its panel rises
// under a grab bar. Drag the grab bar (or the band and title) down, or tap the lit button, to close; another button swaps
// the panel in place. The deck waits while a card is open. "More like this" still opens its own deck (openSimilar).
// The same card opens a title on every other page too (openViewer, further down), so every page looks and works the same.
const FEEL_ICON = `<svg class="fi" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.2" cy="11.8" r="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4.8 10.6C6.6 5.6 9.6 4.4 11.4 4.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="13" cy="5" r="2.3" fill="currentColor"/></svg>`;
const actsHTML = (opt = {}) => `<div class="card-acts"><div class="pills"><button class="pill trailer" data-exp="trailer">▶ Trailer</button><button class="pill feel" data-exp="feel">${FEEL_ICON}Feel</button>${opt.noSim ? "" : `<button class="pill" data-exp="sim">More like this</button>`}</div><button class="info-btn" data-exp="info" aria-label="Details">ⓘ</button></div>`;
// a deep shade of the poster's own colours (its lower half), for the open card's background
var tintCache;
function tintOf(path) {
  if (!path) return Promise.resolve(null);
  tintCache ||= new Map();
  if (!tintCache.has(path)) tintCache.set(path, new Promise((res) => {
    const i = new Image(); i.crossOrigin = "anonymous"; i.decoding = "async";
    i.onload = () => {
      try {
        const c = document.createElement("canvas"); c.width = 8; c.height = 12;
        const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(i, 0, 0, 8, 12);
        const d = x.getImageData(0, 6, 8, 6).data; let r = 0, g = 0, b = 0, n = 0;
        for (let k = 0; k < d.length; k += 4) { r += d[k]; g += d[k + 1]; b += d[k + 2]; n++; }
        r /= n; g /= n; b /= n; const s = 62 / Math.max(r, g, b, 1);
        const v = `rgb(${Math.round(r * s + 8)},${Math.round(g * s + 8)},${Math.round(b * s + 10)})`; tintKnown().set(path, v); res(v);
      } catch { res(null); }
    };
    i.onerror = () => res(null); i.src = poster(path, "w92");
  }));
  return tintCache.get(path);
}
// poster shades already worked out (a hoisted function, so cards drawn early at start-up can use it)
function tintKnown() { return tintKnown.m || (tintKnown.m = new Map()); }
// give a card its poster's shade at once if known; if it comes later, fade it in rather than snap
function tintCard(c, t) {
  const p = t?.poster_path; if (!c || !p) return;
  const k = tintKnown().get(p); if (k) return c.style.setProperty("--tint", k);
  const born = performance.now();
  tintOf(p).then((v) => {
    if (!v) return; c.style.setProperty("--tint", v);
    if (c.isConnected && !calm() && performance.now() - born > 120) c.animate([{ "--tint": "#0e0e10" }, { "--tint": v }], { duration: 450, easing: "ease-out" });
  });
}
const gbBand = (card) => Math.round(Math.min(214, card.clientHeight * 0.36));
function gbLit(card, kind) {
  if (kind) card.dataset.lit = kind; else delete card.dataset.lit;
  card.querySelectorAll(".card-acts [data-exp]").forEach((b) => b.classList.toggle("lit", b.dataset.exp === kind));
}
// place the title on the band's faded lower edge and the panel under the buttons
function gbLayout(card) {
  const info = card.querySelector(".info"), panel = card.querySelector(".gb-panel"); if (!info) return;
  const head = info.querySelector(".t").offsetHeight + info.querySelector(".meta").offsetHeight + 8;
  info.style.top = Math.max(8, gbBand(card) - head) + "px";
  if (panel) panel.style.top = info.offsetTop + info.offsetHeight + "px";
}
function gbOpen(card, t, kind) {
  if (!card || !t) return;
  if (card.classList.contains("opened")) return gbSwitch(card, t, kind);
  const info = card.querySelector(".info"); if (!info) return;
  card._tok = (card._tok || 0) + 1; card._t = t;
  buzz("select");
  const H = card.clientHeight, first = info.getBoundingClientRect().top;
  card.classList.remove("gb-closing");
  let cover = card.querySelector(".gb-cover");
  if (!cover) { cover = document.createElement("div"); cover.className = "gb-cover"; card.prepend(cover); }
  cover.style.backgroundImage = card.style.backgroundImage;
  tintCard(card, t);
  const panel = document.createElement("div"); panel.className = "gb-panel";
  panel.innerHTML = `<div class="gb-bar" aria-hidden="true"><i></i></div><div class="gb-body"></div>`;
  card.appendChild(panel);
  card.classList.add("opened"); gbLit(card, kind); gbLayout(card);
  const band = gbBand(card); cover.style.height = band + "px";
  gbDrag(card);
  gbFill(card, t, kind);
  if (calm()) return;
  anim(cover, { height: [H, band] }, SPRING_OPEN).then(() => { cover.style.height = band + "px"; });
  anim(info, { y: [first - info.getBoundingClientRect().top, 0] }, SPRING_OPEN);
  anim(panel, { opacity: [0, 1], y: [48, 0] }, { ...SPRING_OPEN, startDelay: 0.05 });
}
async function gbSwitch(card, t, kind) {
  const body = card.querySelector(".gb-body"); if (!body) return;
  const tok = card._tok = (card._tok || 0) + 1;
  buzz("select"); gbLit(card, kind);
  if (!calm()) await anim(body, { opacity: [1, 0] }, { duration: 0.08 });
  if (card._tok !== tok) return;
  gbFill(card, t, kind);
  if (!calm()) anim(body, { opacity: [0, 1], y: [10, 0] }, SPRING_OPEN);
}
async function gbClose(card, from = 0) {
  if (!card?.classList.contains("opened")) return;
  const tok = card._tok = (card._tok || 0) + 1;
  const info = card.querySelector(".info"), cover = card.querySelector(".gb-cover"), panel = card.querySelector(".gb-panel");
  if (PL.box && card.contains(PL.box)) playerHide();
  gbLit(card, null);
  if (panel && !calm()) await anim(panel, { opacity: [1, 0], y: [from, from + 40] }, { duration: 0.14 });
  if (card._tok !== tok) return;
  const first = info.getBoundingClientRect().top, H = card.clientHeight, band = cover?.offsetHeight || 0;
  panel?.remove(); card.classList.remove("opened"); info.style.top = "";
  if (calm() || !cover) { cover?.remove(); return; }
  card.classList.add("gb-closing");
  anim(info, { y: [first - info.getBoundingClientRect().top, 0] }, SPRING_CLOSE);
  await anim(cover, { height: [band, H] }, SPRING_CLOSE);
  if (card._tok === tok) { cover.remove(); card.classList.remove("gb-closing"); }
}
// drag the grab bar, the band or the title down to close (the panel itself scrolls)
function gbDrag(card) {
  if (card._gbd) return; card._gbd = 1;
  let d = null;
  card.addEventListener("pointerdown", (e) => {
    if (!card.classList.contains("opened") || e.target.closest("button, a, .gb-body")) return;
    const panel = card.querySelector(".gb-panel"); if (!panel) return;
    d = { y0: e.clientY, pts: [{ y: e.clientY, t: performance.now() }], panel, on: false, dy: 0 };
    try { card.setPointerCapture(e.pointerId); } catch {}
  });
  card.addEventListener("pointermove", (e) => {
    if (!d) return; d.dy = e.clientY - d.y0;
    d.pts.push({ y: e.clientY, t: performance.now() }); if (d.pts.length > 8) d.pts.shift();
    if (!d.on && Math.abs(d.dy) > 5) d.on = true;
    if (d.on) d.panel.style.transform = `translateY(${d.dy > 0 ? d.dy : d.dy * 0.15}px)`;
  });
  const end = () => {
    if (!d) return; const x = d; d = null; if (!x.on) return;
    const a = x.pts[0], b = x.pts[x.pts.length - 1], v = (b.y - a.y) / Math.max(1, b.t - a.t) * 1000;
    if (x.dy > 80 || (x.dy > 20 && v > 600)) { x.panel.style.transform = ""; return gbClose(card, Math.max(0, x.dy)); }
    x.panel.style.transition = "transform .32s cubic-bezier(.3,1.3,.5,1)"; x.panel.style.transform = "";
    setTimeout(() => { x.panel.style.transition = ""; }, 340);
  };
  card.addEventListener("pointerup", end); card.addEventListener("pointercancel", end);
}
function gbFill(card, t, kind) {
  const body = card.querySelector(".gb-body"); if (!body) return;
  body.scrollTop = 0; body.dataset.kind = kind; body._fk = null;
  if (PL.box && card.contains(PL.box) && kind !== "trailer") playerHide();
  if (kind === "trailer") return gbTrailer(card, t, body);
  if (kind === "feel") return feelView(body, t);
  return gbInfo(card, t, body);
}
// the trailer plays wide in the panel, under the grab bar (the one YouTube player, moved over the panel's box)
function gbTrailer(card, t, body) {
  const known = trailerKnown.get(t.id), tok = ++trailerTok;
  warmYouTube(); clearTimeout(PL.dwell);
  body.innerHTML = `<div class="trailer-box"${known ? ` style="background-image:url(${ytThumb(known.key)})"` : ""}><i class="tb-wait"></i></div>`;
  const box = body.querySelector(".trailer-box");
  PL.box = box; PL.inSheet = false; PL.z = 29;
  const live = () => tok === trailerTok && box.isConnected && card.dataset.lit === "trailer";
  if (known && PL.key === known.key) {
    playerShow();
    setTimeout(() => { if (!live() || !PL.shown) return; if (PL.ready) playerSay("playVideo"); else PL.wantPlay = true; }, calm() ? 0 : 340);
  }
  trailerFor(t).then((v) => {
    if (!live()) return;
    if (!v) {
      const search = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${t.title} ${t.year || ""} ${t.media_type === "tv" ? "series" : ""} trailer`)}`;
      box.outerHTML = `<div class="gb-none"><div>No trailer listed for this one.</div><a class="btn btn-dark sm" href="${search}" target="_blank" rel="noopener">Search YouTube ↗</a></div>`;
      return;
    }
    box.style.backgroundImage = `url(${ytThumb(v.key)})`;
    if (!PL.shown || PL.key !== v.key) { playerLoad(v.key, true); playerShow(); }
    box.insertAdjacentHTML("afterend", `<a class="gb-yt" href="https://www.youtube.com/watch?v=${encodeURIComponent(v.key)}" target="_blank" rel="noopener">Open in YouTube ↗</a>`);
  });
}
// ⓘ: the full story on top, then only what the card face doesn't already show. On other pages, also where everyone has it
// and the buttons to move it.
function gbInfo(card, t, body) {
  const page = !!card.closest(".tv");
  const why = t.reason && !/^Calibration card|^Added by you|^Popular, well-rated/.test(t.reason) ? `<div class="why">✨ ${esc(t.reason)}</div>` : "";
  const facts = [t.cert ? `<span class="cert">${esc(t.cert)}</span>` : ""];
  if (t.media_type === "tv" && t.seasons) {
    const st = t.show_status === "Ended" || t.show_status === "Canceled" ? "Ended" : t.next_air ? `Next episode ${fmtDay(t.next_air)}` : t.show_status === "Returning Series" ? "Still running" : "";
    facts.push(st);
  }
  if (t.collection_name && t.collection_part) facts.push(`Part ${t.collection_part} of ${esc(t.collection_name)}`);
  const genres = (t.genres || []).slice(2), cats = (S.customMoods || []).filter((m) => S.labels?.get(t.id)?.has(m.id));
  const aff = likedBy(t), from = topicLabels(t);
  let mine = "";
  if (page) {
    const me = S.swipes.get(t.id);
    const blind = !me || verdictOf(me) === "meh" || verdictOf(me) === "unrated";
    const others = blind ? [] : (S.others.get(t.id) || []).map((o) => `<span>${esc(nameOf(o.user_id))}: ${esc(o.status === "watched" ? seenLabel(verdictOf(o)) : MOVED[o.status] || o.status)}</span>`);
    mine = `${others.length ? `<div class="gb-others">${others.join("")}</div>` : ""}
      <div class="gb-moves"><button class="btn btn-dark sm" data-l="want">♥ Want</button><button class="btn btn-dark sm" data-l="maybe">? Maybe</button>${seenBtns()}<button class="btn btn-dark sm" data-l="no">✕ Not for me</button>${me ? `<button class="btn btn-dark sm" data-l="del">↺ Back to deck</button>` : ""}</div>`;
  }
  body.innerHTML = `${t.overview ? `<p class="gb-ov">${esc(t.overview)}</p>` : ""}${why}
    ${facts.filter(Boolean).length ? `<div class="facts">${facts.filter(Boolean).join(" ")}</div>` : ""}
    ${genres.length || cats.length ? `<div class="tagrow">${genres.map((g) => `<span class="gtag">${esc(g)}</span>`).join("")}${cats.map((m) => `<button class="ctag" data-jump="c:${m.id}">🏷 ${esc(m.label)}</button>`).join("")}</div>` : ""}
    ${aff ? `<div class="credits">${esc(aff)}</div>` : ""}${from.length ? `<div class="credits">🏷️ ${esc(from.join(", "))}</div>` : ""}
    ${mine}
    <div class="people"><div class="faces">${SK_FACES}</div></div>`;
  body.querySelectorAll(".gb-moves [data-l]").forEach((b) => b.onclick = async () => { const v = b.dataset.l; await closeViewer(); moveTitle(t, v); });
  if (!calm()) anim([...body.children].slice(0, 6), { opacity: [0, 1], y: [12, 0] }, { ...SPRING_OPEN, step: 0.035, startDelay: 0.08 });
  loadCredits(t).then((c) => {
    const box = body.querySelector(".people"); if (!box || !box.isConnected) return;
    box.innerHTML = peopleHTML(t, c) || "";
    const faces = [...box.querySelectorAll(".face")].slice(0, 5);
    if (!calm()) anim(faces, { opacity: [0, 1], scale: [0.9, 1], y: [8, 0] }, { ...SPRING_OPEN, step: 0.035 });
  }).catch(() => { const box = body.querySelector(".people"); if (box) box.innerHTML = ""; });
}
function cardActs(box, topOf, opt = {}) {
  box.addEventListener("click", (e) => {
    const face = e.target.closest(".face[data-person]");
    if (face) { e.stopPropagation(); return personSheet(face.dataset); }
    const b = e.target.closest("[data-exp]"); if (!b) return;
    e.stopPropagation();
    const card = b.closest(".card"), t = card && topOf(card); if (!card || !t || card.classList.contains("back")) return;
    const k = b.dataset.exp;
    if (k === "sim") { if (card.classList.contains("opened")) gbClose(card); return (opt.sim || openSimilar)(t); }
    if (card.dataset.lit === k) return gbClose(card);
    gbOpen(card, t, k);
  });
}
cardActs($("deck"), () => S.deck[0]);

// ---------- How it feels (Dec 19 2026) ----------
// A map of how watching it feels: across from slow to fast (pace only), down from bright to dark (mood only); since Dec 19
// the two are separate scales (the first map, light-heavy x calm-intense, moved together). A small ring where it starts, a
// trail through its strongest stretch, and a bright dot where it leaves you (40% the strongest moment, 40% the ending,
// 20% overall: the peak-end rule). Every other title is a faint dot behind it. Under the map, 3 to 6 feelings in the
// title's own words (since Dec 19), each with a 3-step bar. Scored by the feel function (a writer and a checker; the map
// learns from side-by-side calls each night); a title not scored yet is scored on the tap.
const FEEL_FAM = { joy: "#f6b73c", love: "#ff5c8a", sad: "#5b8def", fear: "#a06cf0", rush: "#ff7a45", mind: "#2ec4b6" };
const FEEL_WORDS = {
  Funny: ["joy", "😂"], Witty: ["joy", "😏"], Joyful: ["joy", "😄"], Cozy: ["joy", "☕"], Uplifting: ["joy", "🌤️"], Heartwarming: ["joy", "🥹"],
  Romantic: ["love", "💞"], Tender: ["love", "🤍"], Steamy: ["love", "🔥"], Yearning: ["love", "🌙"],
  Sad: ["sad", "😢"], Bittersweet: ["sad", "🥲"], Heartbreaking: ["sad", "💔"], Nostalgic: ["sad", "📼"], Bleak: ["sad", "🌫️"], Dark: ["sad", "🖤"],
  Tense: ["fear", "😬"], Suspenseful: ["fear", "⏳"], Scary: ["fear", "😱"], Eerie: ["fear", "👁️"], Disturbing: ["fear", "😵"],
  Thrilling: ["rush", "⚡"], Epic: ["rush", "🏔️"], Wild: ["rush", "🎢"], Gritty: ["rush", "🪨"],
  Dreamy: ["mind", "☁️"], Mysterious: ["mind", "🔍"], "Thought-provoking": ["mind", "💭"], Quirky: ["mind", "🙃"], Surreal: ["mind", "🌀"],
};
const FEEL = { got: new Map(), fly: new Map(), asked: new Set(), dotsP: null, dotsAt: 0 };
const feelId = (id) => /^(movie|tv):\d+$/.test(String(id));
// read saved feels for these titles; answers the ones with none yet
async function feelRead(ids) {
  ids = [...new Set(ids)].filter((id) => feelId(id) && !FEEL.got.has(id));
  if (!ids.length) return [];
  const { data, error } = await sb.from("titles").select("id,feel").in("id", ids);
  if (error) return [];
  for (const r of data || []) if (r.feel?.map) FEEL.got.set(r.id, r.feel);
  return ids.filter((id) => !FEEL.got.has(id));
}
// a card has sat on top for 2 seconds: the next few without a feel get scored within a minute
function feelSoon() {
  const ids = S.deck.slice(0, 5).filter((x) => !x.qcard).map((x) => x.id);
  feelRead(ids).then((miss) => {
    miss = miss.filter((id) => !FEEL.asked.has(id)); if (!miss.length) return;
    miss.forEach((id) => FEEL.asked.add(id));
    fn({ action: "soon", ids: miss }, "feel").catch(() => miss.forEach((id) => FEEL.asked.delete(id)));
  }).catch(() => {});
}
function feelFetch(t) {
  if (FEEL.got.has(t.id)) return Promise.resolve(FEEL.got.get(t.id));
  if (!FEEL.fly.has(t.id)) FEEL.fly.set(t.id, (async () => {
    await feelRead([t.id]).catch(() => {});
    if (FEEL.got.has(t.id)) return FEEL.got.get(t.id);
    const r = await Promise.race([fn({ action: "now", title_id: t.id }, "feel"), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 45000))]);
    if (r?.feel?.map) { FEEL.got.set(t.id, r.feel); FEEL.dotsP?.then((d) => d.push([r.feel.map.dot[1], r.feel.map.dot[0]])); return r.feel; }
    return null;
  })().finally(() => FEEL.fly.delete(t.id)));
  return FEEL.fly.get(t.id);
}
// every scored title's dot, [fast, dark], kept for 10 minutes
function feelDots() {
  if (!FEEL.dotsP || Date.now() - FEEL.dotsAt > 600000) {
    FEEL.dotsAt = Date.now();
    FEEL.dotsP = sb.rpc("feel_dots").then(({ data }) => (Array.isArray(data) ? data : [])).catch(() => []);
  }
  return FEEL.dotsP;
}
// where a value sits on the map (0-1). With enough titles scored, by its rank among them, so the map is used evenly.
function feelScale(dots) {
  const lin = (v) => 0.07 + 0.86 * Math.min(1, Math.max(0, (v - 1) / 8));
  if (dots.length < 200) return { x: lin, y: lin };
  const xs = dots.map((d) => +d[0]).sort((a, b) => a - b), ys = dots.map((d) => +d[1]).sort((a, b) => a - b);
  const rank = (a, v) => {
    let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; }
    let lo2 = lo, hi2 = a.length; while (lo2 < hi2) { const m = (lo2 + hi2) >> 1; if (a[m] <= v) lo2 = m + 1; else hi2 = m; }
    return 0.07 + 0.86 * ((lo + lo2) / 2) / a.length;
  };
  return { x: (v) => rank(xs, v), y: (v) => rank(ys, v) };
}
let feelUid = 0;
// a map's start ring, trail through its strongest stretch and the dot where it leaves you (points in pixels)
function fmTrail(svg, S0, K, D, W, H) {
  const clamp = (v, m) => Math.min(m, Math.max(0, v));
  const C = [clamp(2 * K[0] - (S0[0] + D[0]) / 2, W), clamp(2 * K[1] - (S0[1] + D[1]) / 2, H)];
  const id = "fg" + ++feelUid;
  svg.insertAdjacentHTML("beforeend", `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${S0[0]}" y1="${S0[1]}" x2="${D[0]}" y2="${D[1]}"><stop offset="0" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity=".95"/></linearGradient></defs>
    <circle class="fm-start" cx="${S0[0].toFixed(1)}" cy="${S0[1].toFixed(1)}" r="4.5"/>
    <path class="fm-trail" d="M${S0[0].toFixed(1)} ${S0[1].toFixed(1)} Q${C[0].toFixed(1)} ${C[1].toFixed(1)} ${D[0].toFixed(1)} ${D[1].toFixed(1)}" stroke="url(#${id})"/>
    <circle class="fm-halo" cx="${D[0].toFixed(1)}" cy="${D[1].toFixed(1)}" r="13"/><circle class="fm-dot" cx="${D[0].toFixed(1)}" cy="${D[1].toFixed(1)}" r="6"/>`);
}
function fmAnim(svg, quick) {
  const path = svg.querySelector(".fm-trail"); if (!path) return;
  const len = path.getTotalLength?.() || 200;
  path.animate([{ strokeDasharray: `${len}`, strokeDashoffset: `${len}` }, { strokeDasharray: `${len}`, strokeDashoffset: "0" }], { duration: quick ? 520 : 720, easing: "cubic-bezier(.3,.7,.2,1)" });
  svg.querySelector(".fm-start")?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
  for (const el of svg.querySelectorAll(".fm-dot, .fm-halo")) el.animate([{ transform: "scale(0)", opacity: 0 }, { transform: "scale(1.25)", opacity: 1, offset: 0.7 }, { transform: "scale(1)", opacity: 1 }], { duration: 380, delay: quick ? 440 : 620, easing: "ease-out", fill: "backwards" });
}
// Four maps to swipe through like Instagram images (Dec 19 2026, owner: "all exactly like 1st chart, with trail and all"),
// all from the feel space v3 (Dec 23 2026, owner: names "pretty intuitive" with one meaning each, as independent as they
// can be; "Build it"). feel.space.trail holds eight plain values (1-9, DIRS order: dark, fantasy, pace, complex, funny,
// romance, tears, scary) at the start, the strongest stretch, the end, and the dot where it leaves you. Each map pairs two
// that barely move together (tested on 128 titles: |r| 0.10 at most). Every other title faint behind it, a ring where it
// starts, a trail through the strongest stretch, the dot where it leaves you, one plain word on each edge.
// ax: [top, bottom, left, right]; down: the y value grows downwards (Dark at the bottom, as the first map always had it).
const FEEL_MAPS = [
  { x: 1, y: 0, down: true, ax: ["Bright", "Dark", "Real", "Fantasy"], ft: "#f5c518, #d65cc8", fb: "#8b1e3f, #3b3a9e" },
  { x: 2, y: 3, ax: ["Complex", "Simple", "Slow", "Fast"], ft: "#3b3a9e, #b36bf0", fb: "#2f8f86, #ff7a45" },
  { x: 4, y: 5, ax: ["Romantic", "Not romantic", "Not funny", "Funny"], ft: "#b3456e, #ff8fb1", fb: "#4b5563, #f5c518" },
  { x: 6, y: 7, ax: ["Scary", "Not scary", "No tears", "Tears"], ft: "#8b1e3f, #5b2a86", fb: "#2f8f86, #2486b8" },
];
const fmAxes = (m) => `<span class="fm-ax fm-l">${m.ax[0]}</span><span class="fm-ax fm-h">${m.ax[1]}</span><span class="fm-ax fm-c">${m.ax[2]}</span><span class="fm-ax fm-i">${m.ax[3]}</span>`;
const FEEL2 = { p: null, at: 0 };
function feelSpaceDots() {
  if (!FEEL2.p || Date.now() - FEEL2.at > 600000) {
    FEEL2.at = Date.now();
    FEEL2.p = sb.rpc("feel_space_dots").then(({ data }) => (Array.isArray(data) ? data.filter((d) => Array.isArray(d) && d.length === 8) : [])).catch(() => []);
  }
  return FEEL2.p;
}
// where a value sits on its map (0-1): straight from the 1-9 scale, so each spot means exactly its words (a 9 on Fantasy
// is at the far right edge)
const feelLin = (v) => 0.07 + 0.86 * Math.min(1, Math.max(0, (+v - 1) / 8));
// a title not on the v3 feel space yet gets its four maps on the tap: one call, and the maps pulse meanwhile
// (owner, Dec 19: "when one opens feels they call the Gemini and it loads like it does now")
const trailOk = (sp) => +sp?.v === 3 && sp?.trail?.dot?.length === 8 && sp.trail.start?.length === 8;
function spaceFetch(t, f) {
  if (trailOk(f.space)) return Promise.resolve(f.space);
  if (!FEEL2.fly) FEEL2.fly = new Map();
  if (!FEEL2.fly.has(t.id)) FEEL2.fly.set(t.id, Promise.race([fn({ action: "space_now", title_id: t.id }, "feel"), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 45000))])
    .then((r) => {
      if (!trailOk(r?.space)) return null;
      f.space = r.space; const g = FEEL.got.get(t.id); if (g) g.space = r.space;
      FEEL2.p?.then((d) => d.push(r.space.trail.dot));
      return r.space;
    }).catch(() => null).finally(() => FEEL2.fly.delete(t.id)));
  return FEEL2.fly.get(t.id);
}
// Every other title's faint dot, one per spot (Dec 25 2026). Many titles score exactly the same (574 of the first 1,248 have
// no fantasy at all, on only 78 spots at Real), and their see-through dots stacked into solid white lines that looked just
// like a trail, so a trail running along one vanished (owner on Babyteeth: "the line is not visible"). Like map apps draw
// places at the same point as one marker, titles on the same spot draw one dot, never brighter than any other, in a softer
// white than before (owner picked "1", the softer white). The colour is set on each dot, so a phone still on yesterday's
// style.css gets it too.
function fmDots(all, P) {
  const seen = new Set();
  let out = "";
  for (const d of all) {
    const [a, b] = P(d), k = Math.round(a * 2) + "," + Math.round(b * 2);
    if (seen.has(k)) continue; seen.add(k);
    out += `<circle cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="1.7" style="fill:rgba(255,255,255,.13)"/>`;
  }
  return out;
}
// fm: the first map, already on the page. known: the feel was already here (quicker animation).
function feelMore(fm, f, t, W, H, known) {
  const maps = [{ m: FEEL_MAPS[0], svg: fm.querySelector("svg"), drawn: false, shown: true }];
  let car = null, dotsEl = null;
  const c = document.createElement("div"); c.className = "fcar";
  c.innerHTML = `<div class="fcar-trk"><div class="fcar-sl"></div></div><span class="fcar-n">1/4</span>`;
  fm.replaceWith(c);
  const trk = c.firstElementChild; trk.firstElementChild.appendChild(fm);
  // a phone still on yesterday's style.css has no carousel styles: keep the one map
  if (getComputedStyle(trk).overflowX !== "auto") c.replaceWith(fm);
  else {
    car = c;
    for (const m of FEEL_MAPS.slice(1)) {
      const sl = document.createElement("div"); sl.className = "fcar-sl";
      sl.innerHTML = `<div class="fm" style="height:${H}px;--ft:${m.ft};--fb:${m.fb}"><div class="fm-bg"></div><svg class="fm-svg" viewBox="0 0 ${W} ${H}" aria-hidden="true"></svg>${fmAxes(m)}</div>`;
      trk.appendChild(sl);
      maps.push({ m, svg: sl.querySelector("svg"), drawn: false, shown: false });
    }
    dotsEl = document.createElement("div"); dotsEl.className = "fcar-d"; dotsEl.innerHTML = "<i class=\"on\"></i><i></i><i></i><i></i>";
    car.after(dotsEl);
  }
  const root = car || fm;
  let tr = trailOk(f.space) ? f.space.trail : null;
  const draw = (all) => {
    for (const mp of maps) {
      if (mp.drawn) continue; mp.drawn = true;
      const { x, y, down } = mp.m;
      const P = (v) => [feelLin(v[x]) * W, (down ? feelLin(v[y]) : 1 - feelLin(v[y])) * H];
      mp.svg.insertAdjacentHTML("afterbegin", `<g class="fm-dots">${fmDots(all, P)}</g>`);
      fmTrail(mp.svg, P(tr.start), P(tr.peak), P(tr.dot), W, H);
      if (mp.shown && !calm()) fmAnim(mp.svg, known);
    }
  };
  const load = async () => {
    for (const mp of maps) { mp.svg.querySelector(".fm-pulse")?.remove(); mp.svg.parentElement.querySelector(".fm-retry")?.remove(); }
    if (!tr) {
      for (const mp of maps) mp.svg.insertAdjacentHTML("beforeend", `<circle class="fm-pulse" cx="${W / 2}" cy="${H / 2}" r="9"/>`);
      tr = (await spaceFetch(t, f))?.trail ?? null;
      if (!root.isConnected) return;
      for (const mp of maps) mp.svg.querySelector(".fm-pulse")?.remove();
      if (!tr) {
        for (const mp of maps) {
          mp.svg.parentElement.insertAdjacentHTML("beforeend", `<button class="fm-retry" aria-label="Try again">↻</button>`);
          mp.svg.parentElement.querySelector(".fm-retry").onclick = (e) => { e.stopPropagation(); load(); };
        }
        return;
      }
    }
    const d = await Promise.race([feelSpaceDots(), new Promise((r) => setTimeout(() => r(null), 2500))]);
    if (root.isConnected) draw(d || []);
  };
  load();
  if (!car) return;
  let cur = 0, nT = 0;
  const n = car.querySelector(".fcar-n");
  const fade = () => { clearTimeout(nT); n.style.opacity = "1"; nT = setTimeout(() => { n.style.opacity = "0"; }, 2200); };
  fade();
  trk.addEventListener("scroll", () => {
    const i = Math.round(trk.scrollLeft / Math.max(1, trk.clientWidth)); if (i === cur) return;
    cur = i; n.textContent = `${i + 1}/4`; fade();
    [...dotsEl.children].forEach((d, k) => d.classList.toggle("on", k === i));
    const mp = maps[i];
    if (mp && !mp.shown) { mp.shown = true; if (mp.drawn && !calm()) fmAnim(mp.svg, true); }
  }, { passive: true });
}
async function feelView(body, t) {
  const tok = body._fk = {};
  const m0 = FEEL_MAPS[0];
  body.innerHTML = `<div class="fm" style="--ft:${m0.ft};--fb:${m0.fb}"><div class="fm-bg"></div><svg class="fm-svg" aria-hidden="true"></svg>${fmAxes(m0)}</div><div class="ftiles">${'<div class="ft sk"></div>'.repeat(6)}</div>`;
  const fm = body.querySelector(".fm"), svg = fm.querySelector("svg");
  const W = Math.round(fm.clientWidth || 320), H = Math.round(W * 0.6);
  fm.style.height = H + "px"; svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const known = FEEL.got.get(t.id);
  if (!known) svg.insertAdjacentHTML("beforeend", `<circle class="fm-pulse" cx="${W / 2}" cy="${H / 2}" r="9"/>`);
  feelSpaceDots();
  let f = known;
  if (!f) { try { f = await feelFetch(t); } catch { f = null; } }
  if (body._fk !== tok || !body.isConnected) return;
  svg.querySelector(".fm-pulse")?.remove();
  const tilesEl = body.querySelector(".ftiles");
  if (!f) {
    tilesEl.innerHTML = "";
    fm.insertAdjacentHTML("beforeend", `<button class="fm-retry" aria-label="Try again">↻</button>`);
    fm.querySelector(".fm-retry").onclick = (e) => { e.stopPropagation(); feelView(body, t); };
    return;
  }
  feelMore(fm, f, t, W, H, !!known);
  const tiles = (f.tiles || []).slice(0, 6);
  // v2 tiles are free words: [word, level, emoji, family, base]; v1 tiles were base words only: [word, level]
  tilesEl.innerHTML = tiles.map(([w, lv, e, fm, base]) => {
    const [bf, be] = FEEL_WORDS[w] || FEEL_WORDS[base] || ["mind", "•"];
    const fam = FEEL_FAM[fm] ? fm : bf, emo = e || be;
    return `<div class="ft" style="--c:${FEEL_FAM[fam]}"><span class="fe">${emo}</span><b>${esc(w)}</b><i class="fb">${[1, 2, 3].map((k) => `<u${k <= lv ? ' class="on"' : ""}></u>`).join("")}</i></div>`;
  }).join("");
  if (!tiles.length) tilesEl.remove();
  if (calm()) return;
  // the feelings pop in one after another (each map's trail draws in from its start ring once it has its data)
  if (tiles.length) anim([...tilesEl.children], { opacity: [0, 1], scale: [0.86, 1], y: [8, 0] }, { ...SPRING_OPEN, step: 0.06, startDelay: known ? 0.25 : 0.45 });
}

// ---------- the same card on every other page (Matches, Library, Search, Usher, Lost & Found, Pick for tonight…) ----------
// Tapping a poster grows it into the full card from where it sat; it opens on the plain poster, with the same buttons as
// the deck. Its ⓘ also shows where everyone else has it and the buttons to move it. Drag the poster down, tap outside it
// or press Back to put it away (it shrinks back into its tile when that's still on screen).
const TV = { from: null, closing: null };
function tvEl() {
  let el = $("tv"); if (el) return el;
  el = document.createElement("div"); el.id = "tv"; el.className = "tv hidden";
  el.innerHTML = `<div class="tv-dim"></div><div class="tv-stage"></div>`;
  document.body.appendChild(el);
  el.querySelector(".tv-dim").onclick = () => closeViewer();
  el.querySelector(".tv-stage").addEventListener("click", (e) => { if (e.target.classList.contains("tv-stage")) closeViewer(); });
  cardActs(el.querySelector(".tv-stage"), (card) => card._t, { sim: (t) => closeViewer().then(() => { closeSheet(); showTab("swipe"); openSimilar(t); }) });
  return el;
}
tvEl();
function openViewer(t, opt = {}) {
  if (!t) return;
  const el = tvEl(), stage = el.querySelector(".tv-stage"), dim = el.querySelector(".tv-dim");
  if (sheetIsOpen()) closeSheet();
  TV.closing = null;
  const noSim = !$("usher").classList.contains("hidden");
  stage.innerHTML = "";
  const card = document.createElement("div"); card.className = "card tv-card"; card.dataset.id = t.id; card._t = t;
  card.style.backgroundImage = t.poster_path ? `url(${poster(t.poster_path)}), url(${poster(t.poster_path, "w342")})` : "";
  card.innerHTML = cardHTML(t, { page: true, noSim });
  tintCard(card, t);
  stage.appendChild(card);
  el.classList.remove("hidden");
  TV.from = opt.from || null;
  tvDrag(card);
  buzz("select");
  if (opt.open) return gbOpen(card, t, opt.open);
  if (calm()) return;
  dim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
  const src = opt.from?.querySelector?.("img") || null, b = card.getBoundingClientRect(), a = src?.getBoundingClientRect();
  if (a?.width && b.width) {
    card.style.transformOrigin = "0 0";
    src.style.visibility = "hidden";
    card.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width},${a.height / b.height})`, borderRadius: "10px" }, { transform: "none", borderRadius: "18px" }],
      { duration: 400, easing: "cubic-bezier(.2,.85,.2,1)" }).onfinish = () => { src.style.visibility = ""; card.style.transformOrigin = ""; };
    card.querySelector(".info")?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], { duration: 460 });
  } else card.animate([{ opacity: 0, transform: "translateY(30px) scale(.96)" }, { opacity: 1, transform: "none" }], { duration: 280, easing: "cubic-bezier(.2,.85,.2,1)" });
}
function closeViewer(o = {}) {
  const el = $("tv");
  if (!el || el.classList.contains("hidden")) return Promise.resolve();
  if (TV.closing) return TV.closing;
  const card = el.querySelector(".tv-card"), dim = el.querySelector(".tv-dim");
  if (PL.box && card?.contains(PL.box)) playerHide();
  const done = () => { el.classList.add("hidden"); el.querySelector(".tv-stage").innerHTML = ""; TV.closing = null; TV.from = null; };
  if (calm() || !card) { done(); return Promise.resolve(); }
  const src = TV.from?.isConnected && !TV.from.closest(".hidden") ? TV.from.querySelector?.("img") : null;
  const a = src?.getBoundingClientRect(), b = card.getBoundingClientRect(), dy = o.dy || 0;
  let mv;
  if (a?.width && a.bottom > 0 && a.top < innerHeight && !card.classList.contains("opened")) {
    card.style.transformOrigin = "0 0"; src.style.visibility = "hidden";
    mv = card.animate([{ transform: `translateY(${dy}px)`, borderRadius: "18px" }, { transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width},${a.height / b.height})`, borderRadius: "10px" }],
      { duration: 320, easing: "cubic-bezier(.3,.1,.2,1)", fill: "forwards" });
    card.querySelector(".info")?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, fill: "forwards" });
    mv.onfinish = () => { src.style.visibility = ""; };
  } else mv = card.animate([{ transform: `translateY(${dy}px)`, opacity: 1 }, { transform: `translateY(${dy + 60}px)`, opacity: 0 }], { duration: 220, easing: "ease-in", fill: "forwards" });
  dim.animate([{ opacity: +getComputedStyle(dim).opacity }, { opacity: 0 }], { duration: 260, fill: "forwards" });
  return TV.closing = new Promise((res) => { mv.onfinish = () => { if (src) src.style.visibility = ""; done(); res(); }; });
}
// drag the poster down to put it away (while it isn't open)
function tvDrag(card) {
  let d = null;
  const dim = () => $("tv").querySelector(".tv-dim");
  card.addEventListener("pointerdown", (e) => {
    if (card.classList.contains("opened") || e.target.closest("button, a")) return;
    d = { x0: e.clientX, y0: e.clientY, dy: 0, on: false, pts: [{ y: e.clientY, t: performance.now() }] };
    try { card.setPointerCapture(e.pointerId); } catch {}
  });
  card.addEventListener("pointermove", (e) => {
    if (!d) return; d.dy = e.clientY - d.y0;
    d.pts.push({ y: e.clientY, t: performance.now() }); if (d.pts.length > 8) d.pts.shift();
    if (!d.on && Math.abs(d.dy) + Math.abs(e.clientX - d.x0) > 6) d.on = true;
    if (!d.on) return;
    const y = d.dy > 0 ? d.dy : d.dy * 0.15;
    card.style.transform = `translateY(${y}px) scale(${1 - Math.min(0.08, Math.max(0, d.dy) / 2500)})`;
    dim().style.opacity = String(1 - Math.min(0.6, Math.max(0, d.dy) / 500));
  });
  const end = () => {
    if (!d) return; const x = d; d = null;
    if (!x.on) { card.classList.toggle("open"); return; }
    const a = x.pts[0], b = x.pts[x.pts.length - 1], v = (b.y - a.y) / Math.max(1, b.t - a.t) * 1000;
    if (x.dy > 110 || (x.dy > 30 && v > 700)) { card.style.transform = ""; dim().style.opacity = ""; return closeViewer({ dy: x.dy }); }
    card.style.transition = "transform .35s cubic-bezier(.3,1.35,.5,1)"; card.style.transform = ""; dim().style.opacity = "";
    setTimeout(() => { card.style.transition = ""; }, 360);
  };
  card.addEventListener("pointerup", end); card.addEventListener("pointercancel", end);
}

// ---------- "More like this": its own swipe deck of titles like one card ----------
// TMDB's recommendations for the title plus the closest titles already in the app, every one of them (earlier swipes are
// shown, tagged "You said …"), ordered by closeness. It can be finished: an end card says you've seen them all and takes
// you back to the main deck, which stays exactly where you left it. Swipes count like any swipe (matches included);
// a left swipe on a title you'd already answered just moves on, so "not tonight" never undoes a match.
// a phone can hold an older cached index.html while app.js always loads fresh, so build the deck's markup if it's missing
if (!$("sim")) $("deck-wrap").insertAdjacentHTML("afterend", `<div class="sim hidden" id="sim"><div class="sim-head"><button class="sim-x" id="sim-close" aria-label="Back to your deck">✕</button><div class="sim-t"><span class="muted small">More like</span><b id="sim-title"></b></div><div class="sim-n" id="sim-count"></div></div><div class="sim-bar"><i id="sim-prog"></i></div><div class="deck-wrap sim-wrap no-legend"><div class="deck" id="simdeck"></div><button id="sim-undo" class="rewind hidden" aria-label="Undo last swipe"></button></div></div>`);
var SIM = null;
const SAID = { want: "Want", maybe: "Maybe", no: "Not tonight" };
const saidOf = (x) => !x ? "" : x.status === "watched" ? seenLabel(verdictOf(x), false) : SAID[x.status] || "";
async function openSimilar(t) {
  const tok = {}; SIM = { src: t, list: null, i: 0, hist: [], tok };
  hideRewind($("sim-undo"));
  $("tab-swipe").classList.add("sim-on"); $("sim").classList.remove("hidden");
  $("sim-title").textContent = t.title; $("sim-count").textContent = ""; $("sim-prog").style.width = "0%";
  $("simdeck").innerHTML = `<div class="empty"><div class="sk sk-card" aria-hidden="true"></div><div>Finding titles like <b>${esc(t.title)}</b>…</div></div>`;
  buzz("select");
  if (!RM.matches) anim($("sim"), { opacity: [0, 1], y: [24, 0] }, SPRING_OPEN);
  try {
    // a list loaded ahead while the card sat on top opens at once; the "open" call then stores its light cards.
    // With nothing loaded ahead, the "open" call is the list itself.
    const ahead = simAhead.get(t.id);
    const open = fn({ action: "similar", title_id: t.id, n: 25, mode: "open" }, "title-info");
    SIM.ready = open.catch(() => {});
    let res = ahead ? await ahead.catch(() => null) : null;
    if (!res?.results?.length) res = await open;
    if (SIM?.tok !== tok) return;
    const results = res.results || [];
    for (const x of results) S.titles.set(x.id, { ...S.titles.get(x.id), ...x });
    SIM.list = results.map((x) => ({ ...x }));
    simAhead.set(t.id, Promise.resolve(res));
    if (results.some(isLite)) fillLite(tok);
  } catch (e) {
    if (SIM?.tok !== tok) return;
    console.error(e); SIM.list = []; SIM.err = friendly(e);
  }
  renderSim(true);
}
// Load ahead: when a card has sat on top of the main deck for a moment, quietly fetch its "More like this" list
// (read-only on the server), so tapping the button usually opens with no wait. Kept for the session, 30 titles at most.
const simAhead = new Map();
let aheadT = null;
// The same moment also readies the card's ▶ Trailer and ⓘ: the trailer's link and picture, who made it and who's in it,
// the blurred backdrop, and the first few faces (about 150-250 KB a card, mostly pictures). The YouTube player itself
// loads only once a card has stayed on top for 2 seconds (readyPlayerSoon, with the trailers below).
const infoAhead = new Set();
function loadAhead(t) {
  clearTimeout(aheadT);
  readyPlayerSoon(t);
  if (!SIM) feelRead(S.deck.slice(0, 4).filter((x) => !x.qcard).map((x) => x.id)).catch(() => {});
  if (!t || t.qcard || !/^(movie|tv):\d+$/.test(String(t.id)) || (simAhead.has(t.id) && infoAhead.has(t.id))) return;
  aheadT = setTimeout(() => {
    if (SIM || S.deck[0]?.id !== t.id || navigator.onLine === false) return;
    if (!simAhead.has(t.id)) {
      if (simAhead.size >= 30) simAhead.delete(simAhead.keys().next().value);
      simAhead.set(t.id, fn({ action: "similar", title_id: t.id, n: 25, mode: "peek" }, "title-info").catch((e) => { simAhead.delete(t.id); throw e; }));
    }
    readyInfo(t);
  }, 1200);
}
const pic = (src) => { if (src) { const i = new Image(); i.decoding = "async"; i.src = src; } };
function readyInfo(t) {
  if (infoAhead.has(t.id)) return; infoAhead.add(t.id);
  warmYouTube();
  trailerFor(t).then((v) => { if (v) pic(ytThumb(v.key)); });
  pic(backdrop(t.backdrop_path));
  loadCredits(t).then((c) => { for (const p of [...(c?.crew || []), ...(c?.cast || [])].filter((p) => p.photo).slice(0, 6)) pic(poster(p.photo, "w185")); })
    .catch(() => infoAhead.delete(t.id));
}
// a light card came straight from TMDB's list; its full details (where to stream, cast) arrive on the server a few
// seconds later, so read them back and fill in the cards still to come (the card on screen keeps its place)
const isLite = (x) => x && x.cast_names == null && x.directors == null;
async function fillLite(tok) {
  for (const wait of [4000, 8000, 15000]) {
    await new Promise((r) => setTimeout(r, wait));
    if (SIM?.tok !== tok || !SIM.list) return;
    const ids = SIM.list.slice(SIM.i).filter(isLite).map((x) => x.id);
    if (!ids.length) return;
    const { data } = await sb.from("titles").select(TCOLS).in("id", ids);
    if (SIM?.tok !== tok) return;
    for (const r of data || []) {
      if (isLite(r)) continue;
      S.titles.set(r.id, { ...S.titles.get(r.id), ...r });
      const k = SIM.list.findIndex((x, j) => j >= SIM.i && x.id === r.id);
      if (k >= 0) SIM.list[k] = { ...SIM.list[k], ...r };
    }
  }
}
function renderSim(deal) {
  if (!SIM?.list) return;
  const d = $("simdeck"), L = SIM.list, i = SIM.i;
  $("sim-count").textContent = L.length ? `${Math.min(i + 1, L.length)} of ${L.length}` : "";
  $("sim-prog").style.width = L.length ? `${Math.round((Math.min(i, L.length) / L.length) * 100)}%` : "0%";
  d.innerHTML = "";
  if (i >= L.length) {
    d.innerHTML = `<div class="empty sim-end">${L.length
      ? `<div style="font-size:44px">🎬</div><div><b>You've seen everything like ${esc(SIM.src.title)}</b></div><div class="muted small">That's all ${L.length} similar ${L.length === 1 ? "title" : "titles"}.</div>`
      : `<div style="font-size:40px">🔍</div><div>${SIM.err ? "Couldn't load similar titles." : `Nothing similar to <b>${esc(SIM.src.title)}</b> yet.`}</div>${SIM.err ? `<div class="muted small">${esc(SIM.err)}</div>` : ""}`}
      <button class="btn btn-red sm" id="sim-back">Back to your deck</button></div>`;
    $("sim-back").onclick = () => closeSimilar();
    if (L.length && !RM.matches) anim(d.firstElementChild.children, { opacity: [0, 1], y: [12, 0] }, { ...SPRING_OPEN, step: 0.05 });
    return;
  }
  const prep = (t) => ({ ...t, _prev: saidOf(S.swipes.get(t.id)) });
  const top = L[i], next = L[i + 1];
  if (next) d.appendChild(backCard(prep(next)));
  const c = document.createElement("div"); c.className = "card"; c.dataset.id = top.id;
  c.style.backgroundImage = `url(${poster(top.poster_path)})`; c.innerHTML = cardHTML(prep(top)); blurUp(c, top);
  d.appendChild(c); drag(c, top, simDecide);
  if (deal) dealIn(d, 0); else riseBehind(d);
  for (const t of L.slice(i + 2, i + 4)) { const im = new Image(); im.src = poster(t.poster_path); tintOf(t.poster_path); }
}
function simDecide(t, status, liked = null) {
  if (!SIM || SIM.list?.[SIM.i]?.id !== t.id) return;
  const prev = S.swipes.get(t.id), same = prev && prev.status === status && (status !== "watched" || prev.liked === liked);
  const u = { t, status, prev, local: S.localSwipes.get(t.id), saved: false };
  SIM.hist.push(u); SIM.i++;
  if (!(prev && (status === "no" || same))) {
    u.saved = true;
    u.saving = (SIM.ready || Promise.resolve()).then(() => saveSwipe(t, status, status === "watched" ? liked : null, { swipe: true }));
    // answered now, so the main deck won't deal it again
    if (S.deck.some((x) => x.id === t.id)) { S.deck = S.deck.filter((x) => x.id !== t.id); saveSnap(); }
    S.session.swipes++; if (S.session.swipes % 20 === 0) maybeLearn();
  }
  showRewind($("sim-undo"), t, status);
  renderSim();
}
async function simUndo() {
  const from = rwFrom($("sim-undo")); hideRewind($("sim-undo"));
  const u = SIM?.hist.pop(); if (!u) return;
  buzz("select");
  SIM.i = Math.max(0, SIM.i - 1); renderSim();
  const el = $("simdeck").querySelector(".card:not(.back)");
  if (el && !rewindIn(el, from, $("simdeck").querySelector(".card.back")) && !RM.matches) {
    const dir = ACT_DIR[u.status], x = { right: 600, left: -600, up: 0, down: 0 }[dir], y = { up: -900, down: 900, right: 60, left: 60 }[dir];
    el.animate([{ transform: `translate(${x}px, ${y}px) rotate(${x / 20}deg)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" });
  }
  if (u.saved) { S.session.swipes = Math.max(0, S.session.swipes - 1); await revertSwipe(u); renderSim(); }
}
function closeSimilar() {
  if (!SIM) return;
  SIM = null; hideRewind($("sim-undo"));
  $("sim").classList.add("hidden"); $("tab-swipe").classList.remove("sim-on"); $("simdeck").innerHTML = "";
  renderDeck(); moveChipPill(false);
}
$("sim-close").onclick = () => closeSimilar();
$("sim-undo").onclick = () => simUndo();
cardActs($("simdeck"), () => SIM?.list?.[SIM.i]);

// ---------- category switch transition ----------
// chip responds instantly (sliding pill + haptic), old deck slides out, new deck deals in from the other side;
// if the new cards take >300 ms, a skeleton stack deals in first.
const RM = matchMedia("(prefers-reduced-motion: reduce)");
const cardBase = (el) => el.classList.contains("back") ? " scale(.95) translateY(10px)" : "";
function startDeckSwitch(dir, label) {
  const d = $("deck"), old = S.sw;
  if (old) { clearTimeout(old.skel); clearTimeout(old.safety); }
  const sw = S.sw = { dir, label, ready: false, pending: false };
  const els = [...d.children];
  const out = RM.matches || !els.length ? 0 : 160;
  els.forEach((el) => el.animate(RM.matches ? [{ opacity: 1 }, { opacity: 0 }]
    : [{ transform: (cardBase(el) || "none"), opacity: 1 }, { transform: `translateX(${-dir * 60}%)${cardBase(el)} rotate(${-dir * 4}deg)`, opacity: 0 }],
  { duration: out || 100, easing: "ease-in", fill: "forwards" }));
  setTimeout(() => { if (S.sw !== sw) return; sw.ready = true; if (sw.pending) renderDeck(); }, out);
  sw.skel = setTimeout(() => { if (S.sw === sw && sw.ready) showDeckSkeleton(sw); }, 300);
  sw.safety = setTimeout(() => { if (S.sw === sw) { sw.ready = true; renderDeck(); } }, 8000); // never leave a blank/skeleton deck
}
function showDeckSkeleton(sw) {
  const d = $("deck");
  d.innerHTML = `<div class="card skeleton back"></div><div class="card skeleton"><div class="sk-info"><i></i><i></i><i class="short"></i></div></div>`;
  S.deckView = "other"; dealIn(d, sw.dir);
}
function dealIn(d, dir) {
  [...d.children].forEach((el, i) => {
    const b = cardBase(el);
    const from = RM.matches ? { opacity: 0 } : dir ? { transform: `translateX(${dir * 55}%)${b} rotate(${dir * 5}deg)`, opacity: 0 }
      : { transform: `translateY(28px)${b} scale(.97)`, opacity: 0 };
    el.animate([from, RM.matches ? { opacity: 1 } : { transform: b || "none", opacity: 1 }],
      { duration: RM.matches ? 150 : 270, delay: RM.matches ? 0 : i * 55, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" });
  });
}
function moveChipPill() { // the sliding pill only made sense with one chip on; several can be on now
  const row = $("mood-chips"); if (!row) return;
  row.classList.remove("has-pill"); row.querySelector(".chip-pill")?.remove();
}
addEventListener("resize", () => moveChipPill(false));
function renderDeck() {
  const sw = S.sw;
  if (sw && !sw.ready) { sw.pending = true; return; } // let the old deck finish leaving first
  const before = S.deckView;
  renderDeckNow(); syncLegend();
  const d = $("deck");
  S.deckView = d.querySelector(".card:not(.skeleton)") ? "cards" : "other";
  if (sw) { S.sw = null; clearTimeout(sw.skel); clearTimeout(sw.safety); dealIn(d, sw.dir); }
  else if (S.deckView === "cards" && before === "other") dealIn(d, 0); // posters arrived after a loading/empty state
}
function renderDeckNow() {
  const d = $("deck"); d.innerHTML = "";
  if (S.moodLoading !== S.moodLoadKey) { S.moodLoadKey = S.moodLoading; S.moodT0 = Date.now(); }
  if (S.moodLoading) {
    // a wait over a few seconds gets a bar that fills over the usual time (NN/g), carrying on where it was if redrawn
    const secs = customParts(S.mood).length ? 20 : 6, gone = (Date.now() - S.moodT0) / 1000;
    d.innerHTML = `<div class="empty"><div class="sk sk-card" aria-hidden="true"></div><div>Finding <b>${esc(S.moodLoading)}</b> ${S.media === "movie" ? "films" : "series"} for you…</div><div class="muted small">${S.moodTries ? "Still looking…" : customParts(S.mood).length ? "Usually takes 10–20 seconds" : "A few seconds"}</div>
      <div class="mload" role="progressbar" aria-label="Finding picks"><i style="animation-duration:${secs}s;animation-delay:-${gone.toFixed(2)}s"></i></div>
      <button class="btn btn-dark sm" id="btn-mood-any">Swipe other cards meanwhile</button></div>`;
    $("btn-mood-any").onclick = () => { S.moodLoading = null; S.moodBypass = true; loadDeck(); };
    return;
  }
  if (S.moodEmpty && !S.moodBypass) {
    d.innerHTML = `<div class="empty"><div style="font-size:40px">🔍</div><div>Still couldn't get picks for <b>${esc(S.moodEmpty)}</b> after trying for a while.</div><div class="muted small">The AI may be overloaded. Try again in a minute.</div>
      <button class="btn btn-red sm" id="btn-mood-retry">Try again</button><button class="btn btn-dark sm" id="btn-mood-any">Show all cards</button></div>`;
    $("btn-mood-retry").onclick = () => { S.moodRefilled?.delete(S.mood + S.media); S.moodEmpty = false; S.moodTries = 0; loadDeck(); };
    $("btn-mood-any").onclick = () => selectMood("any");
    return;
  }
  renderDeckCards();
}
function renderDeckCards() {
  const d = $("deck");
  const cur = d.querySelector(".card:not(.back):not(.skeleton)");
  if (!S.sw && cur && S.deck[0] && cur.dataset.id === String(S.deck[0].id) && !cur.dataset.flung) return renderBackCard(d, cur);
  d.innerHTML = "";
  if (!S.deck.length && S.loading) { d.innerHTML = `<div class="card skeleton"><div class="sk-info"><i></i><i></i><i class="short"></i></div></div>`; return; }
  if (!S.deck.length) {
    d.innerHTML = `<div class="empty">${S.refilling ? `<div class="sk sk-card" aria-hidden="true"></div><div>Finding ${S.media === "movie" ? "films" : "series"} you'll both like…</div>` : `<div style="font-size:40px">🎞️</div><div>You're all caught up.</div><button class="btn btn-red sm" id="btn-more">Get more picks</button>`}</div>`;
    const b = $("btn-more"); if (b) b.onclick = () => refill(true);
    return;
  }
  const [top, next] = S.deck;
  if (next && !next.qcard) d.appendChild(backCard(next));
  if (!S.sw) riseBehind(d);
  if (top.qcard) { const c = document.createElement("div"); c.className = "card qcard"; c.dataset.id = top.id; c.innerHTML = qcardHTML(top); d.appendChild(c); bindQcard(c, top); drag(c, top); return; }
  const c = document.createElement("div"); c.className = "card"; c.dataset.id = top.id; c.style.backgroundImage = `url(${poster(top.poster_path)})`; c.innerHTML = cardHTML(top);
  blurUp(c, top);
  const shown = JSON.parse(store.get("shown-" + S.user.id) || "{}"); shown[top.id] = Date.now(); store.set("shown-" + S.user.id, JSON.stringify(shown));
  countBack(top);
  d.appendChild(c); drag(c, top);
  if (!$("tab-swipe").classList.contains("hidden")) coach(c);
  saveSnap();
  // preload
  for (const t of S.deck.slice(2, 8)) { const i = new Image(); i.src = poster(t.poster_path); tintOf(t.poster_path); }
  loadAhead(top);
}

// after a throw, the new card behind the top one rises into its place instead of appearing in one frame
function riseBehind(d) {
  if (!S.afterThrow) return; S.afterThrow = false;
  const b = d.querySelector(":scope > .card.back"); if (!b || calm()) return;
  b.animate([{ opacity: 0, transform: "scale(.9) translateY(22px)" }, { opacity: 1, transform: "scale(.95) translateY(10px)" }], { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" });
}
function backCard(t) {
  const c = document.createElement("div"); c.className = "card back"; c.dataset.id = t.id;
  c.style.backgroundImage = `url(${poster(t.poster_path)})`; c.innerHTML = cardHTML(t); blurUp(c, t); return c;
}
// same card still on top (e.g. a refill landed while it was being read): leave it alone, only refresh the one behind
function renderBackCard(d, cur) {
  const next = S.deck[1], old = d.querySelector(".card.back");
  if (old && next && old.dataset.id === String(next.id)) return;
  old?.remove();
  if (next && !next.qcard) d.insertBefore(backCard(next), cur);
  for (const t of S.deck.slice(2, 8)) { const i = new Image(); i.src = poster(t.poster_path); tintOf(t.poster_path); }
}

// the card waiting behind a dragged one grows towards full size as the top card goes (Tinder), so it's ready when it lands
const behindOf = (el) => { const b = el?.parentElement?.querySelector(":scope > .card.back"); return b && b !== el ? b : null; };
function growBehind(el, p, dur = 0) {
  const b = behindOf(el); if (!b) return;
  b.style.transition = dur ? `transform ${dur}s cubic-bezier(.2,.8,.2,1), filter ${dur}s` : "none";
  if (p == null) { b.style.transform = ""; b.style.filter = ""; return; } // back to its resting place (style.css .card.back)
  b.style.transform = `scale(${0.95 + 0.05 * p}) translateY(${10 - 10 * p}px)`; b.style.filter = `brightness(${0.7 + 0.3 * p})`;
}
// One finger drag on a card. Let go past the line, or flick it (a quick short throw counts), and it flies off at the
// finger's speed; let go early and it springs back with a little overshoot. A light tick when the drag crosses the line
// where letting go would count, both ways, so you can feel it without looking (Android).
function drag(el, t, onDecide = decide) {
  let sx = 0, sy = 0, dx = 0, dy = 0, down = false, moved = false, armed = null, pts = [];
  const stamps = { right: el.querySelector(".stamp.want"), left: el.querySelector(".stamp.no"), up: el.querySelector(".stamp.seen"), down: el.querySelector(".stamp.maybe") };
  el.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button") || el.classList.contains("opened")) return;
    el.getAnimations().forEach((a) => a.finish()); down = true; moved = false; armed = null; dx = dy = 0;
    sx = e.clientX; sy = e.clientY; pts = [{ x: sx, y: sy, t: performance.now() }];
    el.setPointerCapture(e.pointerId); el.style.transition = "none";
  });
  el.addEventListener("pointermove", (e) => {
    if (!down) return; dx = e.clientX - sx; dy = e.clientY - sy;
    pts.push({ x: e.clientX, y: e.clientY, t: performance.now() }); if (pts.length > 14) pts.shift();
    if (!moved && Math.abs(dx) + Math.abs(dy) > 6) { moved = true; lift(el, true); }
    if (!moved) return;
    el.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
    const dir = dirOf(dx, dy, 0), v = G.seenVerdict(dx, dy);
    for (const [k, s] of Object.entries(stamps)) if (s) s.style.opacity = k === dir ? Math.min(1, Math.max(Math.abs(dx), Math.abs(dy)) / 110) : 0;
    if (v) setSeenStamp(stamps.up, v);
    legendDir(dirOf(dx, dy, 25), G.seenVerdict(dx, dy, 25));
    growBehind(el, G.progress(dx, dy));
    const now = dirOf(dx, dy, G.COMMIT); if (now !== armed) { if (now) buzz("tick"); armed = now; }
  });
  const end = () => {
    if (!down) return; down = false;
    if (!moved) { el.classList.toggle("open"); return; }
    const { vx, vy } = G.speed2(pts), dir = G.throwDir(dx, dy, vx, vy);
    legendDir(null);
    if (dir) return fling(el, dir, t, dir === "up" ? G.seenVerdict(dx, Math.min(dy, -1)) || "meh" : null, onDecide, { vx, vy });
    el.style.transition = calm() ? "transform .15s" : "transform .45s cubic-bezier(.3,1.45,.55,1)"; el.style.transform = "";
    growBehind(el, null, 0.3); lift(el, false);
    Object.values(stamps).forEach((s) => s && (s.style.transition = "opacity .2s", s.style.opacity = 0));
    setTimeout(() => Object.values(stamps).forEach((s) => s && (s.style.transition = "")), 220);
  };
  el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
// a picked-up card rises off the table: its shadow deepens while held and settles back when it lands (Material elevation)
const LIFT = ["0 10px 30px rgba(0,0,0,.5)", "0 24px 54px rgba(0,0,0,.66)"];
function lift(el, up) {
  if (calm()) return;
  el.getAnimations().filter((a) => a.id === "lift").forEach((a) => a.cancel());
  const a = el.animate([{ boxShadow: up ? LIFT[0] : LIFT[1] }, { boxShadow: up ? LIFT[1] : LIFT[0] }], { duration: up ? 180 : 320, easing: "ease-out", fill: up ? "forwards" : "none" });
  a.id = "lift";
}
const dirOf = G.dirOf;
const SEEN_OF_GESTURE = { liked: "liked", meh: "meh", nope: "disliked" };
// the SEEN stamp's verdict line, coloured like the bar target it matches
function setSeenStamp(st, v) {
  if (!st || st.dataset.v === v) return;
  st.dataset.v = v; st.querySelector("span").textContent = G.seenWord(SEEN_OF_GESTURE[v]).toUpperCase();
  buzz("select"); // a tick each time the verdict changes (Android only; iPhone has the colours)
}
const DIR_ACT = { right: "want", left: "no", up: "watched", down: "maybe" };
const ACT_DIR = { want: "right", no: "left", watched: "up", maybe: "down" };

// throw a card off in `dir`. v = the finger's speed when it let go ({ vx, vy } px/s): a hard flick leaves quicker.
function fling(el, dir, t, verdict = "meh", onDecide = decide, v = {}) {
  verdict = verdict || "meh";
  if (el) el.dataset.flung = 1;
  const x = { right: 600, left: -600, up: { liked: 260, nope: -260, meh: 0 }[verdict] ?? 0, down: 0 }[dir], y = { up: -900, down: 900, right: 60, left: 60 }[dir];
  if (dir === "up") setSeenStamp(el.querySelector(".stamp.seen"), verdict);
  const dur = G.throwTime(dir === "left" || dir === "right" ? v.vx || 0 : v.vy || 0, dir === "up" || dir === "down" ? 900 : 600);
  noteFlingExit(el, x, y, dur);
  el.style.transition = `transform ${dur}s cubic-bezier(.25,.6,.4,1)`; el.style.transform = `translate(${x}px, ${y}px) rotate(${x / 20}deg)`;
  const st = el.querySelector(`.stamp.${{ right: "want", left: "no", up: "seen", down: "maybe" }[dir]}`); if (st) st.style.opacity = 1;
  growBehind(el, 1, dur);
  S.afterThrow = true; // the next deck draw lets the new card behind rise in, instead of appearing in one frame
  setTimeout(() => onDecide(t, DIR_ACT[dir], dir === "up" ? G.VERDICT_LIKED[verdict] ?? null : null), Math.max(130, dur * 1000 - 70));
}

// while dragging up, the "seen it" bar at the top lights the verdict the drag is heading for
function legendDir(dir, verdict) {
  const w = $("deck-wrap"); if (dir) w.dataset.dir = dir; else delete w.dataset.dir;
  if (dir === "up" && verdict) w.dataset.seen = verdict; else delete w.dataset.seen;
}
// the legend only means something on a normal title card (not question cards, loading or empty)
function syncLegend() {
  const top = $("deck").querySelector(".card:not(.back):not(.skeleton)"), w = $("deck-wrap");
  w.classList.toggle("no-legend", !top || top.classList.contains("qcard"));
  // full (quiet) for the first 15 swipes, fading to nothing by 20; the dragged-toward label still shows after that
  const n = +(store.get("legendSwipes-" + S.user?.id) || 0), o = n < 15 ? 0.45 : n < 20 ? 0.45 * (20 - n) / 5 : 0;
  w.style.setProperty("--o", o.toFixed(2));
  // the seen-it bar has its own count (up-swipes are rarer): full for the first 3, gone after 6
  const u = +(store.get("seenSwipes-" + S.user?.id) || 0);
  w.style.setProperty("--ob", (u < 3 ? 1 : u < 6 ? (6 - u) / 3 : 0).toFixed(2));
}
function replayTips() {
  store.set("coached-" + S.user.id, null); store.set("legendSwipes-" + S.user.id, "0"); store.set("seenSwipes-" + S.user.id, "0");
  showTab("swipe"); syncLegend();
  const el = $("deck").querySelector(".card:not(.back):not(.skeleton):not(.qcard)");
  if (el) coach(el); else toast("Tips will show on the next card");
}
// arrow keys on a computer stand in for the old buttons; Ctrl/Cmd+Z undoes
document.addEventListener("keydown", (e) => {
  if (e.target.closest?.("input, textarea, [contenteditable]") || $("tab-swipe").classList.contains("hidden") || !$("sheet").classList.contains("hidden") || !$("usher").classList.contains("hidden")) return;
  if (!$("tv").classList.contains("hidden")) { if (e.key === "Escape") closeViewer(); return; }
  const opened = document.querySelector("#deck .card.opened, #simdeck .card.opened");
  if (opened) { if (e.key === "Escape") gbClose(opened); return; }
  const dir = { ArrowRight: "right", ArrowLeft: "left", ArrowUp: "up", ArrowDown: "down" }[e.key];
  if (SIM) {
    if (e.key === "Escape") return closeSimilar();
    if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); return simUndo(); }
    const st = SIM.list?.[SIM.i], sel = $("simdeck").querySelector(".card:not(.back)");
    if (!dir || !st || !sel || sel.dataset.flung) return;
    e.preventDefault(); return fling(sel, dir, st, "meh", simDecide);
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); return undoSwipe(); }
  const top = S.deck[0], el = $("deck").querySelector(".card:not(.back):not(.skeleton)");
  if (!dir || !top || !el || el.dataset.flung) return;
  e.preventDefault(); fling(el, dir, top);
});

// ---------- undo the last swipe (Tinder's rewind): one step back, offered for 3 seconds ----------
// (Dec 19 2026) The card you just swiped shrinks down to the bottom-left corner, over the Swipe tab (like the iPhone's
// screenshot thumbnail): its poster, a dot in the colour of your answer and a yellow back arrow, with a yellow ring that
// runs out in 3 s. The next swipe swaps it straight away; tapping it brings the card back on top. It straddles the card's
// bottom edge and the tab bar, so it covers only the tab you're already on and stays clear of ▶ Trailer, ⓘ, MAYBE and
// where down swipes start. It lives on <body> (the swipe tab clips anything below the card), placed from the deck's
// bottom-left corner each time. Built in JS, so an older cached index.html still works.
const RW_MS = 3000, RW_DOT = { no: ["no", "✕"], want: ["want", "♥"], watched: ["seen", "✓"], maybe: ["maybe", "?"] };
for (const id of ["btn-undo", "sim-undo"]) {
  const b = $(id); if (!b) continue;
  b._wrap = b.closest(".deck-wrap"); b.className = "rewind hidden"; b.textContent = ""; b.title = ""; b.setAttribute("aria-label", "Undo last swipe");
  document.body.appendChild(b);
}
// Where a thrown card leaves the screen (Dec 19 2026): from the card's centre at release, along the way it's thrown, to the
// screen's edge. Any angle, any point. The corner card then comes back in from exactly there (see rwArrive).
function noteFlingExit(el, x, y, dur) {
  try {
    const r = el.getBoundingClientRect(), m = new DOMMatrix(getComputedStyle(el).transform);
    let dx = x - (m.m41 || 0), dy = y - (m.m42 || 0); const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2, W = innerWidth, H = innerHeight;
    const ts = [dx > 0 ? (W - cx) / dx : dx < 0 ? -cx / dx : Infinity, dy > 0 ? (H - cy) / dy : dy < 0 ? -cy / dy : Infinity].filter((v) => v >= 0);
    const k = Math.min(...ts, 2000);
    S.flingExit = { x: cx + dx * k, y: cy + dy * k, dx, dy, rot: x / 20, at: Date.now() + dur * 1000 };
  } catch { S.flingExit = null; }
}
// The corner card's arrival after a swipe: the card you threw comes back in from the very spot it left the screen,
// still tilted the way you threw it and at card size, then glides along the screen's edge into the corner, shrinking
// and straightening as it goes (the iPhone's screenshot thumbnail, macOS's genie into the Dock, Material's motion along
// an arc). It travels as a plain poster; its dot, arrow and ring appear as it lands, and the 3 s count from then.
const RW_ARRIVE = 620;
function rwArrive(b, fe) {
  b.classList.add("rw-arriving"); // before anything is measured, so the dot and arrow never flash in the corner first
  const p = b.querySelector(".rw-p").getBoundingClientRect(), Tx = p.left + p.width / 2, Ty = p.top + p.height / 2;
  const P0 = { x: fe.x + fe.dx * 70, y: fe.y + fe.dy * 70 };            // just past the edge, where the card went
  const P1 = fe.dx < -0.5 || fe.dy < -0.5 ? { x: Tx, y: fe.y } : { x: fe.x, y: Ty }; // hug the edge on the way to the corner
  const s0 = Math.min(3.2, (innerWidth * 0.45) / p.width), N = 16, kf = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N, a = (1 - u) * (1 - u), bq = 2 * (1 - u) * u, c = u * u;
    const X = a * P0.x + bq * P1.x + c * Tx, Y = a * P0.y + bq * P1.y + c * Ty, sc = s0 + (1 - s0) * (1 - Math.pow(1 - u, 2));
    kf.push({ transform: `translate(${(X - Tx).toFixed(1)}px, ${(Y - Ty).toFixed(1)}px) scale(${sc.toFixed(3)}) rotate(${(fe.rot * (1 - u)).toFixed(1)}deg)` });
  }
  const a = b.animate(kf, { duration: RW_ARRIVE, easing: "cubic-bezier(.3,.7,.25,1)" });
  const land = () => b.classList.remove("rw-arriving"); a.finished.then(land, land);
  return RW_ARRIVE;
}
function showRewind(b, t, status, onEnd) {
  if (!b || !t) return;
  clearTimeout(b._rw); b.getAnimations().forEach((a) => a.cancel());
  const [dot, sym] = RW_DOT[status] || RW_DOT.no;
  const r = (b._wrap || $("deck-wrap")).getBoundingClientRect();
  b.style.left = Math.round(r.left + 4) + "px"; b.style.top = Math.round(r.bottom - 12) + "px";
  b.innerHTML = `<span class="rw-p"${t.poster_path ? ` style="background-image:url(${poster(t.poster_path, "w342")})"` : ""}>${t.poster_path ? "" : `<em>${esc(t.title)}</em>`}</span>`
    + `<svg class="rw-ring" viewBox="0 0 54 72" aria-hidden="true"><rect class="rw-track" x="2" y="2" width="50" height="68" rx="11"/><rect class="rw-left" x="2" y="2" width="50" height="68" rx="11" pathLength="100" style="animation-duration:${RW_MS}ms"/></svg>`
    + `<i class="rw-dot d-${dot}" aria-hidden="true">${sym}</i><b class="rw-go" aria-hidden="true">↶</b>`;
  b.classList.remove("hidden", "rw-out", "rw-arriving");
  const fe = S.flingExit; S.flingExit = null;
  let wait = 0;
  if (RM.matches) b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150 });
  else if (fe && Math.abs(Date.now() - fe.at) < 1500) wait = rwArrive(b, fe);
  else b.animate([{ transform: "scale(.6)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" }); // no throw to follow (a question card, keys)
  b.querySelector(".rw-left").style.animationDelay = wait + "ms"; // the ring starts counting once it has landed
  b._rw = setTimeout(() => { b.classList.add("rw-out"); b._rw = setTimeout(() => { hideRewind(b); onEnd?.(); }, 220); }, RW_MS + wait);
}
// Undo's way back (Dec 19 2026): the corner card grows back into the full card on top of the deck as one shape changing
// size and corners (Material's "container transform", the iPhone's zoom out of a screenshot thumbnail), on a spring that
// overshoots a touch and settles (Tinder's rewind drops the card back onto the pile with a little bounce). The card it
// covers eases back one step instead of jumping. Reduce motion: a short fade.
const rwFrom = (b) => (b && !b.classList.contains("hidden") ? b.querySelector(".rw-p")?.getBoundingClientRect() || null : null);
const RW_SPRING = (() => {
  // a damped spring (damping ratio .7, about 4% overshoot) sampled into CSS linear(); browsers without linear() get a curve
  const z = 0.7, ms = 560, w = 6.2 / (z * ms / 1000), wd = w * Math.sqrt(1 - z * z), pts = [];
  for (let i = 0; i <= 48; i++) { const t = (i / 48) * ms / 1000; pts.push((1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t))).toFixed(4)); }
  pts[48] = "1";
  let ok = false; try { ok = CSS.supports("animation-timing-function", "linear(0, 1)"); } catch {}
  return { ms, easing: ok ? `linear(${pts.join(", ")})` : "cubic-bezier(.2,1.15,.35,1)" };
})();
function rewindIn(el, from, back) {
  if (!el) return;
  if (RM.matches) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" }); return; }
  const r = el.getBoundingClientRect(); if (!from || !r.width || !r.height) return false;
  const s = Math.max(from.width / r.width, from.height / r.height);
  const dx = from.left + from.width / 2 - (r.left + r.width / 2), dy = from.top + from.height / 2 - (r.top + r.height / 2);
  const ix = Math.max(0, (r.width - from.width / s) / 2), iy = Math.max(0, (r.height - from.height / s) / 2);
  const tab = $("tab-swipe"); tab.classList.add("rw-flying"); // the tab clips below the card, where the corner card sat
  const a = el.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(-5deg)`, clipPath: `inset(${iy}px ${ix}px round ${(8 / s).toFixed(1)}px)` },
    { transform: "none", clipPath: "inset(0px 0px round 18px)" },
  ], { duration: RW_SPRING.ms, easing: RW_SPRING.easing });
  const done = () => tab.classList.remove("rw-flying"); a.finished.then(done, done);
  if (back) back.animate([{ transform: "none", filter: "brightness(1)" }, { transform: "scale(.95) translateY(10px)", filter: "brightness(.7)" }], { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" });
  return true;
}
function hideRewind(b) { if (!b) return; clearTimeout(b._rw); b.classList.add("hidden"); b.classList.remove("rw-out"); }
function offerUndo() {
  const u = S.lastSwipe;
  showRewind($("btn-undo"), u?.t, u?.status, () => { if (S.lastSwipe === u) S.lastSwipe = null; });
}
$("btn-undo").onclick = () => undoSwipe();
$("btn-replay-tips").onclick = () => replayTips();
async function undoSwipe() {
  const u = S.lastSwipe, from = rwFrom($("btn-undo")); hideRewind($("btn-undo"));
  if (!u || u.media !== S.media) { S.lastSwipe = null; return; }
  buzz("select");
  S.lastSwipe = null; u.undone = true;
  const t = u.t, id = t.id;
  S.deck = S.deck.filter((x) => x.id !== id); S.deck.unshift(t);
  S.session.swipes = Math.max(0, S.session.swipes - 1); S.session.sinceQ = Math.max(0, S.session.sinceQ - 1);
  renderDeck();
  const el = $("deck").querySelector(".card:not(.back)");
  // from the corner card when it was tapped; with Ctrl+Z (no corner card) it flies back in from the side it left
  if (el && !rewindIn(el, from, $("deck").querySelector(".card.back")) && !RM.matches) {
    const x = { right: 600, left: -600, up: 0, down: 0 }[u.dir], y = { up: -900, down: 900, right: 60, left: 60 }[u.dir];
    el.animate([{ transform: `translate(${x}px, ${y}px) rotate(${x / 20}deg)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" });
  }
  if (u.seasonKey) { const g = JSON.parse(store.get("seasonGone") || "{}"); delete g[u.seasonKey]; store.set("seasonGone", JSON.stringify(g)); return; }
  await revertSwipe(u);
}
// puts a swipe back to how it was before (the earlier answer, or no answer at all), on the phone and the server
async function revertSwipe(u) {
  const id = u.t.id;
  await u.saving?.catch(() => {}); // let the swipe land first, so the undo can't be overtaken by it
  if (S.swipes.get(id)?.status === "watched" && u.prev?.status !== "watched") unaskTogether(id);
  const box = outbox(); delete box[id]; saveOutbox(box);
  if (u.prev) {
    S.swipes.set(id, u.prev); if (u.local) S.localSwipes.set(id, u.local); else S.localSwipes.delete(id);
    const { titles, ...row } = u.prev; const { error } = await sb.from("swipes").upsert(row);
    if (error) { box[id] = u.prev; saveOutbox(box); }
  } else {
    S.swipes.delete(id); S.localSwipes.delete(id);
    await sb.from("swipes").delete().eq("user_id", S.user.id).eq("title_id", id);
  }
  if (!u.prev && u.status !== "no") { // a match this swipe made goes back too: no pop-up memory, no push to the others
    const popped = JSON.parse(store.get("popped") || "{}");
    if (popped[id]) { delete popped[id]; store.set("popped", JSON.stringify(popped)); }
    if (S.room) fn({ action: "unqueue_match", room_id: S.room.id, title_id: id }, "extras").catch(() => {});
  }
  tasteCache.clear(); updateBadge();
}

// ---------- one-time coach: the top card nudges each way once, with its stamp and edge label lit ----------
function coach(el) {
  const key = "coached-" + S.user.id; if (store.get(key)) return;
  store.set(key, "1");
  const w = $("deck-wrap"), tip = document.createElement("div"); tip.className = "coach";
  tip.innerHTML = `<b>Swipe any of 4 ways</b>→ want · ← nope · ↑ seen it · ↓ maybe<br><span class="small">Seen it? Lean ↗ ${seenLabel("liked")} · ↑ ${seenLabel("meh")} · ↖ ${seenLabel("disliked")}</span><br><span class="muted small">Tap the card for more. Changed your mind? Tap the little card that pops up at the bottom.</span><br><button class="btn btn-red sm">Got it</button>`;
  w.appendChild(tip);
  const timers = [], stop = () => { timers.forEach(clearTimeout); legendDir(null); tip.remove(); };
  tip.querySelector("button").onclick = stop; el.addEventListener("pointerdown", stop, { once: true });
  S.coachStop = stop;
  if (RM.matches) return;
  const moves = { right: [50, 0], left: [-50, 0], up: [0, -45], down: [0, 45] }, st = { right: "want", left: "no", up: "seen", down: "maybe" };
  Object.keys(moves).forEach((d, i) => timers.push(setTimeout(() => {
    if (!el.isConnected || el.dataset.flung) return;
    const [x, y] = moves[d]; legendDir(d);
    el.animate([{ transform: "none" }, { transform: `translate(${x}px, ${y}px) rotate(${x / 18}deg)`, offset: 0.45 }, { transform: "none" }], { duration: 900, easing: "ease-in-out" });
    el.querySelector(`.stamp.${st[d]}`)?.animate([{ opacity: 0 }, { opacity: 0.8, offset: 0.45 }, { opacity: 0 }], { duration: 900 });
    timers.push(setTimeout(() => legendDir(null), 900));
  }, 700 + i * 1100)));
}

async function decide(t, status, liked = null) {
  if (t.qcard) { S.qTop = null; S.deck.shift(); renderDeck(); return t.qcard === "taste" ? null : skipQuestion(t.qcard); }
  S.coachStop?.(); S.coachStop = null;
  store.set("legendSwipes-" + S.user.id, String(+(store.get("legendSwipes-" + S.user.id) || 0) + 1));
  if (status === "watched") store.set("seenSwipes-" + S.user.id, String(+(store.get("seenSwipes-" + S.user.id) || 0) + 1));
  const u = S.lastSwipe = { t, status, dir: ACT_DIR[status], media: S.media, prev: S.swipes.get(t.id), local: S.localSwipes.get(t.id) };
  offerUndo();
  S.deck.shift(); S.session.sinceQ++; S.session.swipes++;
  saveSnap(); // the saved cards drop this one straight away, whatever shows next (question card, empty screen, loading)
  maybeQuestion(); renderDeck();
  if (S.session.swipes % 20 === 0) maybeLearn();
  if (S.deck.length < REFILL_AT) refill();
  if (t.season && status === "no") { const g = JSON.parse(store.get("seasonGone") || "{}"); g[t.seasonKey] = 1; store.set("seasonGone", JSON.stringify(g)); u.seasonKey = t.seasonKey; return; }
  u.saving = saveSwipe(t, status, status === "watched" ? liked : null, { swipe: true }); // the verdict comes with the swipe: no follow-up question
}

// how long until a swiped title may come back, by answer and how many times it's been given ([min, max] days; null = never).
// Each title gets its own spot in the range, so a big swiping session doesn't all come due on the same day.
// "Seen, liked it" (and not rated yet) may come back once after a year, for a rewatch; "Seen, meh" and "Seen, didn't like it" never on their own
const LADDER = { no: [[30, 45], [90, 120], null], maybe: [[60, 80], [90, 120], null], want: [[60, 80], [90, 120], null], liked: [[365, 400], null], unrated: [[365, 400], null], meh: [null], disliked: [null] };
const jitter01 = (id) => { let h = 2166136261; for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
function waitDays(status, liked, rounds, id, unrated = false) {
  const key = status === "watched" ? verdictOf({ status, liked, unrated }) : status;
  const steps = LADDER[key]; if (!steps) return null;
  const r = steps[Math.min(rounds || 1, steps.length) - 1];
  return r == null ? null : r[0] + (r[1] - r[0]) * jitter01(id);
}
// worked out from the swipe itself, so swipes saved under the old, shorter ladder follow the new waits too
function dueAt(s) {
  if (!s) return null;
  const d = waitDays(s.status, s.liked, s.rounds, s.title_id, s.unrated); return d == null ? null : new Date(s.updated_at).getTime() + d * 864e5;
}
function resurfaceAt(status, liked, rounds, id, unrated = false) {
  const d = waitDays(status, liked, rounds, id, unrated);
  return d == null ? null : new Date(Date.now() + d * 864e5).toISOString();
}
async function saveSwipe(t, status, liked, opts = {}) {
  const prev = S.swipes.get(t.id);
  const before = groupTier(t)?.tier;
  // adding a 👍/👎 right after "seen it" is the same decision, not a new round
  const ratingOnly = prev && prev.status === "watched" && status === "watched" && prev.liked == null && liked != null && daysAgo(prev.updated_at) < 1;
  // "We watched it" / "Yes, together" before anyone rated it: seen, not rated yet (kept apart from "Seen, meh")
  const unrated = status === "watched" && liked == null && !!opts.unrated;
  const rounds = ratingOnly ? (prev.rounds || 1) : prev && prev.status === status ? (prev.rounds || 1) + 1 : 1;
  const row = { user_id: S.user.id, title_id: t.id, status, liked, unrated, rounds, resurface_at: resurfaceAt(status, liked, rounds, t.id, unrated), updated_at: new Date().toISOString() };
  S.swipes.set(t.id, { ...row, titles: t }); S.titles.set(t.id, t); S.localSwipes.set(t.id, { ...row, titles: t });
  const box = outbox(); box[t.id] = { ...row, titles: t }; saveOutbox(box); // on the phone first, so a closed app or no signal can't lose it
  const error = await sendSwipe({ ...row, titles: t });
  if (error) toast(navigator.onLine === false ? "Offline: your swipe is saved and will be sent later" : "Your swipe isn't saved yet, and the app will keep trying");
  tasteCache.clear();
  const firstSeen = status === "watched" && !opts.review && !opts.restore && prev?.status !== "watched";
  // "We watched it" on a film someone had marked seen on their own: now it counts as watched together
  if (opts.together && status === "watched" && S.room) sb.from("room_watched").update({ together: true }).eq("room_id", S.room.id).eq("title_id", t.id).then(() => {});
  // marking a match as watched = "we watched it": no pop-up, everyone else gets asked (politely) to review
  if (firstSeen && (opts.together || MATCHED.has(before))) {
    await sb.from("room_watched").upsert({ room_id: S.room.id, title_id: t.id, marked_by: S.user.id }, { onConflict: "room_id,title_id", ignoreDuplicates: true });
    notify("rate", "🍿 Watched it?", `${nameOf(S.user.id)} marked ${t.title} as watched. Did you watch it together?`, `./?room=${S.room.id}&tab=matches&review=${encodeURIComponent(t.id)}`);
  } else if (status === "watched" && MATCHED.has(before)) { /* a rating on a film we watched: no alert */ }
  else {
    // (Dec 16 2026, owner) seen it, marked anywhere but the swipe cards (Search, Library, details, Usher, Lost & Found):
    // the others are asked on Matches whether they watched it together. Once per film per room, no push.
    if (firstSeen && !opts.swipe) askTogether(t);
    // a liked "seen it" can make a match; meh / not for me can't on their own
    if (status === "want" || status === "maybe" || (status === "watched" && liked === true)) checkPop(t);
  }
  updateBadge();
  if (status === "watched" && !unrated) revealRatings(t);
}

// The first match of a sitting gets the full pop-up (perfect) or banner (good); later ones fly into the Matches tab
// (Tinder: one big "It's a match", the rest wait in the list; Amazon/Duolingo: the item flies into its counter).
function checkPop(t, fromRemote = false) {
  const g = groupTier(t), kind = g?.tier;
  if (kind !== "perfect" && kind !== "good") return;
  const popped = JSON.parse(store.get("popped") || "{}");
  if (popped[t.id] === kind || (kind === "good" && popped[t.id])) return;
  popped[t.id] = kind; store.set("popped", JSON.stringify(popped));
  if (!fromRemote && kind === "perfect") queueMatchPush(t);
  const grouped = S.session.matchShown;
  S.session.matchShown = true;
  if (grouped) flyToMatches(t); else if (kind === "perfect") matchPop(t); else matchBanner(t);
}
// the others hear once, after this sitting: the server sends one push 10 minutes after the swiping stops
function queueMatchPush(t) {
  if (!S.room || S.members.length < 2) return;
  fn({ action: "queue_match", room_id: S.room.id, title_id: t.id }, "extras").catch((e) => console.warn("queue match", e.message));
}
function flyToMatches(t) {
  const btn = document.querySelector('.bottom button[data-tab="matches"]');
  const bump = () => { btn.classList.remove("bump"); void btn.offsetWidth; btn.classList.add("bump"); buzz("light"); matchHint(btn); };
  const deck = $("deck").getBoundingClientRect(), to = btn.getBoundingClientRect();
  if (RM.matches || !deck.width || $("tab-swipe").classList.contains("hidden")) return bump();
  const f = document.createElement("div"); f.className = "fly";
  f.innerHTML = `${t.poster_path ? `<img src="${poster(t.poster_path, "w185")}" alt="">` : ""}<b>💞</b>`;
  const x0 = deck.left + deck.width / 2 - 45, y0 = deck.top + deck.height / 3 - 67;
  f.style.left = x0 + "px"; f.style.top = y0 + "px"; document.body.appendChild(f);
  const dx = to.left + to.width / 2 - (x0 + 45), dy = to.top + to.height / 2 - (y0 + 67);
  const a = f.animate([
    { transform: "translate(0,0) scale(.6)", opacity: 0 },
    { transform: "translate(0,-14px) scale(1)", opacity: 1, offset: 0.25 },
    { transform: `translate(${dx}px, ${dy}px) scale(.12)`, opacity: 0.85 },
  ], { duration: 700, easing: "cubic-bezier(.5,0,.3,1)" });
  a.onfinish = () => { f.remove(); bump(); };
}
// first time a match is grouped: say once where they go
function matchHint(btn) {
  if (store.get("matchHint")) return;
  store.set("matchHint", "1");
  const r = btn.getBoundingClientRect(), h = document.createElement("div");
  h.className = "match-hint"; h.textContent = "More matches collect here 💞";
  h.style.bottom = (innerHeight - r.top + 10) + "px"; document.body.appendChild(h);
  h.style.left = Math.max(10, Math.min(innerWidth - h.offsetWidth - 10, r.left + r.width / 2 - h.offsetWidth / 2)) + "px";
  h.style.setProperty("--ax", (r.left + r.width / 2 - parseFloat(h.style.left)) + "px");
  setTimeout(() => h.remove(), 4000);
}
// after 30+ minutes away it is a new sitting, so the next match gets the full pop-up again
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { hiddenAt = Date.now(); saveSwipeCache(); return; }
  const away = hiddenAt ? Date.now() - hiddenAt : 0; hiddenAt = 0;
  if (away > 1800e3) S.session.matchShown = false;
});
// 👍 matches: a small tappable banner at the top for 3 s, no sound (Gmail-snackbar style)
function matchBanner(t) {
  const b = $("match-banner");
  b.innerHTML = `${t.poster_path ? `<img src="${poster(t.poster_path, "w92")}">` : ""}<div><b>👍 You're all in</b><span>${esc(t.title)}</span></div>`;
  b.classList.remove("hidden"); b.onclick = () => { b.classList.add("hidden"); titleSheet(t); };
  clearTimeout(matchBanner.tm); matchBanner.tm = setTimeout(() => b.classList.add("hidden"), 3200);
}
// once everyone has rated a film watched together, show both ratings
function revealRatings(t) {
  const all = S.members.map((m) => ({ id: m.id, s: swipeOf(m.id, t.id) }));
  if (S.members.length < 2 || !all.every((x) => SEEN[verdictOf(x.s)])) return;
  toast(all.map((x) => `${x.id === S.user.id ? "You" : nameOf(x.id)} ${SEEN[verdictOf(x.s)].icon}`).join(" · ") + ` — ${t.title}`);
}
// the others' "Did you watch it together?" on Matches, for a film one person marked seen. together: false until
// someone says "Yes, together", so "our year together" only counts films watched as a room.
function askTogether(t) {
  if (!S.room || S.members.length < 2) return;
  sb.from("room_watched").upsert({ room_id: S.room.id, title_id: t.id, marked_by: S.user.id, together: false }, { onConflict: "room_id,title_id", ignoreDuplicates: true })
    .then(({ error }) => error && console.warn("ask together", error.message));
}
// an undone "seen it" takes its question back from the others (only a row this person made)
function unaskTogether(id) {
  if (!S.room) return;
  sb.from("room_watched").delete().eq("room_id", S.room.id).eq("title_id", id).eq("marked_by", S.user.id).then(({ error }) => error && console.warn("unask together", error.message));
}
const seenBtns = (cls = "btn btn-dark", attr = "data-l") => G.SEEN_KEYS.map((k) => `<button class="${cls}" ${attr}="${k}">${seenLabel(k)}</button>`).join("");
function askLiked(t) {
  sheet(`<div class="sh-head"><img src="${poster(t.poster_path, "w185")}"><div><h3>${esc(t.title)}</h3><div class="muted">How did you find it?</div></div></div>
    <div class="opts">${seenBtns()}</div>
    <button class="btn btn-ghost" data-l="">Skip</button>`, (v) => { if (SEEN[v]) saveSwipe(t, "watched", SEEN[v].liked); else checkPop(t); });
}

// ---------- trailers: TMDB's best YouTube video, played in a sheet; YouTube search if TMDB has none ----------
// The link is usually ready before the tap (loadAhead, above), so the sheet opens on the trailer's own picture.
// One YouTube player lives outside the sheet for the whole session (#yt-dock, built here so an older index.html works).
// When a swipe card has stayed on top for 2 seconds, that card's trailer is loaded into it with no video yet: YouTube's
// page and player code are in, so a tap only has to start the video. While open, the player sits exactly over the
// sheet's picture box and follows it (an iframe moved into the sheet would load again from zero). With no ready player,
// the tap loads it as before, once the slide-up has finished (loading mid-slide makes the slide stutter).
// Later step, not built: also fetch the first seconds of video during those 2 seconds (more data per card).
const trailers = new Map(), trailerKnown = new Map(); // title id → promise of { key, name } | null / the answer once in
function trailerFor(t) {
  if (!trailers.has(t.id)) trailers.set(t.id, fn({ action: "trailer", tmdb_id: t.tmdb_id, media_type: t.media_type })
    .then((r) => { trailerKnown.set(t.id, r.trailer || null); return r.trailer || null; }).catch(() => { trailers.delete(t.id); return null; }));
  return trailers.get(t.id);
}
const ytThumb = (key) => `https://i.ytimg.com/vi/${encodeURIComponent(key)}/hqdefault.jpg`;
let ytWarm = false, trailerTok = 0;
function warmYouTube() { // open the connections early, once a session
  if (ytWarm) return; ytWarm = true;
  for (const h of ["https://www.youtube-nocookie.com", "https://i.ytimg.com", "https://www.google.com"]) {
    const l = document.createElement("link"); l.rel = "preconnect"; l.href = h; l.crossOrigin = ""; document.head.appendChild(l);
  }
}
const YT = "https://www.youtube-nocookie.com";
// the player: key = its trailer, ready = YouTube's player answered, wantPlay = play as soon as it's ready, shown = over the sheet
const PL = { el: null, frame: null, key: null, ready: false, wantPlay: false, shown: false, raf: 0, poll: 0, dwell: null };
function playerDock() {
  if (PL.el) return PL.el;
  const d = document.createElement("div"); d.id = "yt-dock";
  // hidden = see-through, untouchable and still on screen (players off screen or display:none are held back by the phone)
  d.style.cssText = "position:fixed;left:0;top:0;width:320px;height:180px;opacity:0;pointer-events:none;z-index:29;border-radius:12px;overflow:hidden;background:#000;transform-origin:0 0";
  d.appendChild(playerFrame()); document.body.appendChild(d);
  PL.el = d; PL.frame = d.firstChild;
  return d;
}
function playerFrame() {
  const f = document.createElement("iframe");
  f.title = "Trailer"; f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen"; f.allowFullscreen = true;
  f.style.cssText = "width:100%;height:100%;border:0;display:block";
  f.onload = () => { if (PL.key) playerListen(); };
  return f;
}
const playerSay = (func, args = []) => { try { PL.frame?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), YT); } catch {} };
// YouTube's player only talks back once told someone is listening; say so until it answers
function playerListen() {
  clearInterval(PL.poll); let n = 0;
  const hi = () => { try { PL.frame?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), YT); } catch {} };
  hi(); PL.poll = setInterval(() => { if (PL.ready || ++n > 40) clearInterval(PL.poll); else hi(); }, 250);
}
window.addEventListener("message", (e) => {
  if (e.origin !== YT || !PL.frame || e.source !== PL.frame.contentWindow) return;
  let m; try { m = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
  if (!m || !/^(onReady|initialDelivery|infoDelivery)$/.test(m.event)) return;
  if (!PL.ready) { PL.ready = true; clearInterval(PL.poll); if (PL.wantPlay) { PL.wantPlay = false; playerSay("playVideo"); } }
});
// load a trailer into the player; autoplay = start by itself once in (used when nothing was readied ahead)
function playerLoad(key, autoplay) {
  playerDock();
  PL.key = key; PL.ready = false; PL.wantPlay = false; clearInterval(PL.poll);
  const url = `${YT}/embed/${encodeURIComponent(key)}?enablejsapi=1&playsinline=1&rel=0${autoplay ? "&autoplay=1" : ""}&origin=${encodeURIComponent(location.origin)}`;
  // Setting a loaded iframe's src again adds a step to the phone's back history, one per trailer readied (every card
  // left on top for 2 s), so back had to walk through them all before the app could close (Dec 19 2026). Swap the
  // page in place instead (replace, no new step), the way YouTube's own embeds move between videos.
  if (PL.frame.dataset.used) {
    try { PL.frame.contentWindow.location.replace(url); return; }
    catch { const f = playerFrame(); PL.frame.replaceWith(f); PL.frame = f; }   // a brand-new frame's first page adds no step either
  }
  PL.frame.dataset.used = "1"; PL.frame.src = url;
}
// after 2 seconds with this card on top of the deck, load its trailer's player (no video yet)
function readyPlayerSoon(t) {
  clearTimeout(PL.dwell);
  if (!t || t.qcard || !/^(movie|tv):\d+$/.test(String(t.id))) return;
  PL.dwell = setTimeout(() => {
    const still = () => !SIM && S.deck[0]?.id === t.id && !$("tab-swipe").classList.contains("hidden") && !document.hidden;
    if (still() && navigator.onLine !== false) feelSoon();
    if (!still() || navigator.onLine === false || navigator.connection?.saveData || PL.shown) return;
    trailerFor(t).then((v) => { if (v && v.key !== PL.key && still() && !PL.shown) { warmYouTube(); playerLoad(v.key, false); } });
  }, 2000);
}
// keep the player over the sheet's picture box, frame by frame (it moves with the slide, a drag and the sheet's scroll)
function playerFollow() {
  cancelAnimationFrame(PL.raf);
  const step = () => {
    if (!PL.shown) return;
    const box = PL.box;
    if (!box || !box.isConnected || (PL.inSheet ? !sheetIsOpen() : !box.closest(".card.opened[data-lit=trailer]"))) return playerHide();
    const r = box.getBoundingClientRect(), s = PL.el.style;
    s.width = r.width + "px"; s.height = r.height + "px"; s.transform = `translate(${r.left}px,${r.top}px)`;
    s.zIndex = String(PL.z || 29);
    // cut to the scrolling panel, so it never draws over the grab bar or the buttons
    const clip = box.closest(".gb-body, .sheet-body, #sheet-body")?.getBoundingClientRect();
    if (clip) { const top = Math.max(0, clip.top - r.top), bot = Math.max(0, r.bottom - clip.bottom); s.clipPath = top || bot ? `inset(${top}px 0 ${bot}px 0 round 12px)` : ""; }
    PL.raf = requestAnimationFrame(step);
  };
  step();
}
function playerShow() {
  PL.shown = true; const s = PL.el.style;
  s.opacity = "1"; s.pointerEvents = "auto"; playerFollow();
}
// out of sight and stopped; the trailer stays loaded, so opening it again starts straight away too
function playerHide() {
  if (!PL.el || !PL.shown) return;
  PL.shown = false; PL.wantPlay = false; cancelAnimationFrame(PL.raf);
  PL.box = null;
  const s = PL.el.style; s.opacity = "0"; s.pointerEvents = "none"; s.transform = ""; s.width = "320px"; s.height = "180px"; s.clipPath = ""; s.zIndex = "29";
  playerSay("pauseVideo"); playerSay("seekTo", [0, true]);
}
async function playTrailer(t) {
  if (!t) return;
  const search = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${t.title} ${t.year || ""} ${t.media_type === "tv" ? "series" : ""} trailer`)}`;
  const p = trailerFor(t), known = trailerKnown.get(t.id), tok = ++trailerTok;
  warmYouTube(); clearTimeout(PL.dwell);
  const opened = sheet(`<h3 style="margin:0">▶ ${esc(t.title)} <span class="muted">${t.year || ""}</span></h3><div class="trailer-box"${known ? ` style="background-image:url(${ytThumb(known.key)})"` : ""}><i class="tb-wait"></i></div>`, () => {});
  const body = $("sheet-body");
  const box0 = body.querySelector(".trailer-box");
  PL.box = box0; PL.inSheet = true; PL.z = 29;
  // readied ahead: it rides up with the sheet and plays once the slide has landed
  if (known && PL.key === known.key) { playerShow(); opened.then(() => { if (tok !== trailerTok || !PL.shown) return; if (PL.ready) playerSay("playVideo"); else PL.wantPlay = true; }); }
  const [v] = await Promise.all([p, opened]);
  const el = body.querySelector(".trailer-box"); if (!el || el !== box0 || !sheetIsOpen() || tok !== trailerTok) return;
  if (!v) { el.outerHTML = `<div class="muted small">No trailer listed for this one.</div><a class="btn btn-dark" href="${search}" target="_blank" rel="noopener">Search YouTube ↗</a>`; return; }
  el.style.backgroundImage = `url(${ytThumb(v.key)})`;
  if (!PL.shown) { playerLoad(v.key, true); playerShow(); }
  el.insertAdjacentHTML("afterend", `<a class="btn btn-dark" href="https://www.youtube.com/watch?v=${encodeURIComponent(v.key)}" target="_blank" rel="noopener">Open in YouTube ↗</a>`);
}

function sheet(html, onPick) {
  const ready = openSheet(html);
  $("sheet-body").querySelectorAll("[data-l]").forEach((b) => b.onclick = () => { closeSheet(); onPick(b.dataset.l); });
  return ready;
}

// ---------- sheets: every bottom panel in the app (one #sheet) ----------
// Slides up on a spring with the page dimming behind it, like the apps' own sheets. Drag the top strip (the grab bar
// and title), or the content when it's scrolled to the top, down to close; a quick flick works too. Tapping the dim
// page or Back also closes it. Closing always stops a playing trailer. The dim layer is built here, so a phone
// still holding an older index.html gets it too.
const SH = { state: "closed", tok: 0, mv: null, dimMv: null };
const sheetDim = () => $("sheet-dim") || (() => { const d = document.createElement("div"); d.id = "sheet-dim"; d.className = "sheet-dim"; $("sheet").prepend(d); return d; })();
const sheetIsOpen = () => !$("sheet").classList.contains("hidden") && SH.state !== "closing";
function sheetStop() { SH.mv?.stop(); SH.dimMv?.stop(); SH.mv = SH.dimMv = null; }
function openSheet(html) {
  const wrap = $("sheet"), body = $("sheet-body"), dim = sheetDim();
  if (html != null && FLY) { FLY.g?.remove(); const i = FLY.from?.querySelector("img"); if (i) i.style.visibility = ""; FLY = null; }
  if (html != null) { body.innerHTML = html; body.scrollTop = 0; }
  if (sheetIsOpen()) return Promise.resolve(); // already up: just new content
  const tok = ++SH.tok, from = wrap.classList.contains("hidden") ? null : Mv.slideOf(body);
  const dimFrom = from == null ? 0 : +getComputedStyle(dim).opacity;
  sheetStop(); wrap.classList.remove("hidden"); SH.state = "open";
  if (RM.matches) { body.style.transform = ""; SH.dimMv = MOVES.move(dim, { opacity: [dimFrom, 1] }, { duration: 0.15 }); return SH.dimMv.finished; }
  const y0 = from ?? body.offsetHeight + 24;
  body.style.transform = `translateY(${y0}px)`;
  SH.mv = MOVES.move(body, { y: [y0, 0] }, Mv.SPRING.sheet);
  SH.dimMv = MOVES.move(dim, { opacity: [dimFrom, 1] }, { duration: 0.22 });
  return SH.mv.finished.then(() => { if (tok === SH.tok) body.style.transform = ""; });
}
// closeSheet({ from, v }): from = where a drag left it (px), v = the flick's speed, so the slide carries on from the finger
function closeSheet(o = {}) {
  const wrap = $("sheet"), body = $("sheet-body"), dim = sheetDim();
  if (wrap.classList.contains("hidden")) return Promise.resolve();
  if (SH.state === "closing") return SH.closing;
  body.querySelector("iframe")?.remove(); playerHide(); // stop the trailer at once
  flyBack();
  const tok = ++SH.tok, from = o.from ?? Mv.slideOf(body), dimFrom = +getComputedStyle(dim).opacity;
  sheetStop(); SH.state = "closing";
  const h = body.offsetHeight + 24;
  SH.mv = RM.matches ? MOVES.move(body, { opacity: [1, 0] }, { duration: 0.12 }) : MOVES.move(body, { y: [from, h] }, { ...Mv.SPRING.sheetAway, velocity: Math.max(0, o.v || 0) });
  SH.dimMv = MOVES.move(dim, { opacity: [dimFrom, 0] }, { duration: RM.matches ? 0.12 : 0.24 });
  return SH.closing = Promise.all([SH.mv.finished, SH.dimMv.finished]).then(() => {
    if (tok !== SH.tok) return; // opened again meanwhile
    wrap.classList.add("hidden"); body.style.transform = ""; body.style.opacity = ""; dim.style.opacity = "";
    body.querySelector("iframe")?.remove(); SH.state = "closed"; SH.closing = null;
  });
}
$("sheet").onclick = (e) => { if (e.target.id === "sheet" || e.target.id === "sheet-dim") closeSheet(); };
(function sheetDrag() {
  const body = $("sheet-body");
  let d = null; // { x0, y0, h, grab, on, pts }
  const blocked = (t) => t.closest?.("input, textarea, select, [contenteditable], emoji-picker, iframe");
  // a scrolled box between the finger and the sheet (the sheet itself included) gets the drag, not the sheet
  const scrolled = (t) => { for (let el = t; el && el !== body.parentNode; el = el.parentNode) if (el.scrollTop > 0) return true; return false; };
  function begin(x, y, target) {
    if (!sheetIsOpen()) return;
    const grab = y - body.getBoundingClientRect().top < 56; // the grab bar and title strip
    if (!grab && blocked(target)) return;
    d = { x0: x, y0: y, h: body.offsetHeight, grab, ok: grab || !scrolled(target), on: false, pts: [] };
  }
  function moveTo(x, y, e) {
    if (!d) return;
    if (!sheetIsOpen()) { d = null; return; } // closed some other way mid-drag
    const dx = x - d.x0, dy = y - d.y0;
    if (!d.on) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (!d.ok || Math.abs(dx) > Math.abs(dy) || (dy < 0 && !d.grab)) { d = null; return; } // a scroll or a sideways swipe
      d.on = true; sheetStop(); d.base = Mv.slideOf(body); d.y0 = y - d.base;
    }
    if (e.cancelable) e.preventDefault();
    const off = Mv.rubber(y - d.y0);
    body.style.transform = `translateY(${off}px)`;
    sheetDim().style.opacity = String(Math.max(0, 1 - Math.max(0, off) / (d.h * 1.2)));
    d.pts.push({ y, t: performance.now() }); if (d.pts.length > 12) d.pts.shift();
  }
  function end() {
    if (!d) return; const was = d; d = null;
    if (!was.on || !sheetIsOpen()) return;
    const off = Mv.slideOf(body), v = Mv.speed(was.pts);
    if (Mv.sheetDismiss(off, v, was.h)) return closeSheet({ from: off, v });
    const dim = sheetDim(), tok = SH.tok;
    SH.mv = MOVES.move(body, { y: [off, 0] }, { ...Mv.SPRING.sheetBack, velocity: v });
    SH.dimMv = MOVES.move(dim, { opacity: [+getComputedStyle(dim).opacity, 1] }, { duration: 0.2 });
    SH.mv.finished.then(() => { if (tok === SH.tok && SH.state === "open") body.style.transform = ""; });
  }
  body.addEventListener("touchstart", (e) => { if (e.touches.length === 1) begin(e.touches[0].clientX, e.touches[0].clientY, e.target); else d = null; }, { passive: true });
  body.addEventListener("touchmove", (e) => { if (e.touches.length === 1) moveTo(e.touches[0].clientX, e.touches[0].clientY, e); }, { passive: false });
  body.addEventListener("touchend", end); body.addEventListener("touchcancel", end);
  // a mouse can drag the grab strip too
  body.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || e.clientY - body.getBoundingClientRect().top >= 56) return;
    begin(e.clientX, e.clientY, e.target);
    const mm = (ev) => moveTo(ev.clientX, ev.clientY, ev), up = () => { removeEventListener("pointermove", mm); removeEventListener("pointerup", up); end(); };
    addEventListener("pointermove", mm); addEventListener("pointerup", up);
  });
})();

// the match moment: the page dims, the title pops, the poster springs up with a little overshoot and hearts burst
// out of it (the Tinder/Hinge "It's a match" beat), then the rest fades in
function matchPop(t, kind = "perfect") {
  const pop = $("match-pop"), img = $("mp-img"), title = pop.querySelector(".mp-title"), yay = pop.querySelector("button");
  title.textContent = kind === "perfect" ? "It's a match! 💞" : "You're all up for this 👍";
  img.src = poster(t.poster_path, "w342"); $("mp-name").textContent = t.title; pop.classList.remove("hidden");
  if (yay) yay.onclick = closeMatchPop;
  delete pop.dataset.closing;
  pop.querySelectorAll(".mp-heart").forEach((h) => h.remove());
  if (!calm()) {
    const E = "cubic-bezier(.2,.8,.2,1)";
    pop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
    title.animate([{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "scale(1.08)", offset: 0.7 }, { opacity: 1, transform: "none" }], { duration: 420, delay: 60, easing: E, fill: "backwards" });
    img.animate([{ opacity: 0, transform: "translateY(40px) scale(.7) rotate(-6deg)" }, { opacity: 1, transform: "translateY(0) scale(1.04) rotate(1deg)", offset: 0.65 }, { opacity: 1, transform: "none" }], { duration: 560, delay: 110, easing: E, fill: "backwards" });
    [$("mp-name"), yay].forEach((el, i) => el?.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: 380 + i * 70, easing: "ease-out", fill: "backwards" }));
    const cx = img.offsetLeft + img.offsetWidth / 2, cy = img.offsetTop + (img.offsetHeight || 300) / 2;
    for (let i = 0; i < 14; i++) {
      const h = document.createElement("i"); h.className = "mp-heart"; h.textContent = "♥"; h.setAttribute("aria-hidden", "true");
      h.style.left = cx + "px"; h.style.top = cy + "px"; h.style.fontSize = 14 + Math.random() * 16 + "px"; pop.appendChild(h);
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4, d = 130 + Math.random() * 90, x = Math.cos(a) * d, y = Math.sin(a) * d * 1.2;
      h.animate([{ opacity: 0, transform: "translate(-50%,-50%) scale(.3)" }, { opacity: 1, transform: `translate(calc(-50% + ${x * 0.6}px), calc(-50% + ${y * 0.6}px)) scale(1)`, offset: 0.45 },
        { opacity: 0, transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y - 30}px)) scale(.8)` }], { duration: 1000 + Math.random() * 300, delay: 260 + Math.random() * 120, easing: "cubic-bezier(.15,.7,.3,1)", fill: "both" }).onfinish = () => h.remove();
    }
  }
  buzz("match");
  if (store.get("jingle") !== "0") sound().then((m) => m.jingle());
}

function closeMatchPop() {
  const pop = $("match-pop"); if (pop.classList.contains("hidden")) return;
  if (calm()) return pop.classList.add("hidden");
  pop.dataset.closing = 1;
  pop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: "ease-in" }).onfinish = () => { if (!pop.dataset.closing) return; delete pop.dataset.closing; pop.classList.add("hidden"); pop.querySelectorAll(".mp-heart").forEach((h) => h.remove()); };
}
async function onRemoteSwipe(p) {
  // (Dec 16 2026) someone cleared some of their swipes: drop them here too, so a match that no longer exists disappears
  if (p.eventType === "DELETE") {
    const o = p.old; if (!o?.user_id || o.user_id === S.user.id || !S.others.has(o.title_id)) return;
    const a = S.others.get(o.title_id).filter((x) => x.user_id !== o.user_id);
    if (a.length) S.others.set(o.title_id, a); else S.others.delete(o.title_id);
    tasteCache.clear(); updateBadge(); return;
  }
  const s = p.new; if (!s?.user_id || s.user_id === S.user.id || !S.members.some((m) => m.id === s.user_id)) return;
  let t = S.titles.get(s.title_id);
  if (!t) { const { data } = await sb.from("titles").select(TCOLS).eq("id", s.title_id).single(); t = data; if (t) S.titles.set(t.id, t); }
  tasteCache.clear();
  const before = t && groupTier(t)?.tier;
  const a = (S.others.get(s.title_id) || []).filter((o) => o.user_id !== s.user_id); a.push(s); S.others.set(s.title_id, a);
  tasteCache.clear();
  // someone marked a match as watched (or rated it): a review, not a new match — no pop-up
  if (t && s.status === "watched" && MATCHED.has(before)) { if (verdictOf(s) !== "unrated") revealRatings(t); else setTimeout(pendingRatings, 1500); if (!$("tab-matches").classList.contains("hidden")) renderMatches(); return updateBadge(); }
  if (t && s.status === "watched") { clearTimeout(onRemoteSwipe.rv); onRemoteSwipe.rv = setTimeout(pendingRatings, 1500); }
  if (t) checkPop(t, true);
  updateBadge();
}

// ---------- matches & library ----------
function tiers() {
  tasteCache.clear();
  const ids = new Set([...S.swipes.keys(), ...S.others.keys()]);
  const out = { perfect: [], good: [], maybe: [], vote: [], rewatch: [] };
  for (const id of ids) {
    const t = S.titles.get(id); if (!t) continue;
    const g = groupTier(t); if (g) out[g.tier].push({ t, ...g });
  }
  for (const k in out) out[k].sort((a, b) => b.score - a.score);
  return out;
}
function matchIds() { const x = tiers(); return [...x.perfect, ...x.good].map((m) => m.t.id); }
// badge: red number = new 💞 matches; grey dot = something quieter is new (👍, 🤔, or a film to review)
function updateBadge() {
  // (Dec 23 2026, owner: "There is no update, why is the page showing the dot?") count only what the page itself marks NEW:
  // first watches for everyone, films or series (the switch's red dot shows the other side). A match one of you has already
  // seen sits in "More in this room", never gets a NEW tag and is never marked seen, so it used to keep the dot on for good.
  const x = tiers(), fresh = (a) => a.filter((m) => !S.seenMatches.has(m.t.id) && !seenBy(m.t).length).length;
  const n = fresh(x.perfect), quiet = fresh(x.good) + fresh(x.maybe) + (S.reviews || []).filter((r) => r.titles).length;
  const b = $("match-badge");
  b.textContent = n || ""; b.classList.toggle("dot", !n && quiet > 0); b.classList.toggle("hidden", !n && !quiet);
  liveNew(); mediaDots();
}
// ---------- new matches (Dec 19 2026, owner: "when I click that one new match, it does not show anything") ----------
// A match stays new until its card is opened or you leave the Matches page (or the app) after seeing it; a redraw (a
// mood chip, See all, a sync) no longer wipes it. "N new" is a red pill with the new posters' faces (X's new-posts pill):
// tap it and a red New chip shows only the new ones, glowing, in their own sections (WhatsApp's Unread filter); tap again
// for everything, new ones first in each section. A match that lands while you're scrolled down floats the same pill in
// at the top. The Films/Series switch gets a red dot on the side with new matches waiting. Same for every member.
S.mNewOnly = false; S.mVisit = new Set(); S.mShown = null;
document.addEventListener("visibilitychange", () => { if (document.hidden && onMatches()) markVisitSeen(); });
function firstWatchPool(x, media) { return [...x.perfect, ...x.good, ...x.maybe].filter((m) => m.t.media_type === media && !seenBy(m.t).length); }
function newIdsFor(media, x = tiers()) { return byNewest(firstWatchPool(x, media)).map((m) => m.t.id).filter((id) => !S.seenMatches.has(id)); }
// when a title became what it is on Matches: the latest vote on it from anyone in the room (the vote that made the match)
function matchedAt(t) { let max = 0; for (const m of S.members) { const u = Date.parse(swipeOf(m.id, t.id)?.updated_at || "") || 0; if (u > max) max = u; } return max; }
function byNewest(list) { return list.map((m) => ({ m, at: matchedAt(m.t) })).sort((a, b) => b.at - a.at).map((o) => o.m); }
function saveSeenMatches() { store.set("seenMatches", JSON.stringify([...S.seenMatches])); }
function onMatches() { return !$("tab-matches")?.classList.contains("hidden"); }
// leaving the page (or the app): what was on screen as new counts as seen
function markVisitSeen() {
  if (!S.mVisit.size) return;
  S.mVisit.forEach((id) => S.seenMatches.add(id)); S.mVisit.clear(); saveSeenMatches();
}
// opening one card: just that one is seen; its tag and the pill's count update in place (the page isn't redrawn under the card)
function seeMatch(id, el) {
  if (S.seenMatches.has(id)) return;
  S.seenMatches.add(id); saveSeenMatches();
  el?.querySelector(".newtag")?.remove();
  const left = [...(S.mShown || [])].filter((k) => !S.seenMatches.has(k)), pill = $("m-newpill");
  if (pill) { if (left.length || S.mNewOnly) pill.querySelector("b").textContent = `${left.length} new`; else pill.remove(); }
  updateBadge();
}
function newFaces(ts) { return `<span class="np-faces">${ts.slice(0, 3).map((t) => `<i>${t.poster_path ? `<img src="${poster(t.poster_path, "w92")}" alt="">` : ""}</i>`).join("")}</span>`; }
function mediaDots() {
  const on = onMatches() && !!S.mShown, x = on ? tiers() : null;
  $("media-seg")?.querySelectorAll("button").forEach((b) => b.classList.toggle("newdot", !!on && b.dataset.media !== S.media && newIdsFor(b.dataset.media, x).length > 0));
}
// a match that lands while the page is open: at the top it just joins; further down the pill floats in
function liveNew() {
  if (!onMatches() || !S.mShown || swipesPending()) return;
  const x = tiers(), ids = newIdsFor(S.media, x).filter((id) => !S.mShown.has(id));
  if (!ids.length) return;
  const sc = $("tab-matches"), tv = $("tv"), busy = (tv && !tv.classList.contains("hidden")) || sheetIsOpen();
  if (sc.scrollTop < 60 && !busy) { hideFloat(); return flip(sc, renderMatches); }
  showFloat(ids.map((id) => S.titles.get(id)).filter(Boolean));
}
function showFloat(ts) {
  let f = $("m-float");
  const fresh = !f;
  if (!f) { f = document.createElement("button"); f.id = "m-float"; f.className = "newpill float"; document.body.appendChild(f); }
  f.innerHTML = `<svg viewBox="0 0 12 14" width="11" height="13" aria-hidden="true"><path d="M6 13V2M1.5 6.5 6 2l4.5 4.5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>${newFaces(ts)}<b>${ts.length} new</b>`;
  f.onclick = () => { buzz("select"); hideFloat(); S.mNewOnly = true; const sc = $("tab-matches"); flip(sc, renderMatches); sc.scrollTo({ top: 0, behavior: calm() ? "auto" : "smooth" }); };
  if (fresh) { buzz("light"); if (!calm()) f.animate([{ opacity: 0, transform: "translate(-50%, -18px) scale(.9)" }, { opacity: 1, transform: "translate(-50%, 0) scale(1)" }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" }); }
}
function hideFloat() {
  const f = $("m-float"); if (!f) return;
  f.id = ""; if (calm()) return f.remove();
  f.animate([{ opacity: 1 }, { opacity: 0, transform: "translate(-50%, -12px) scale(.94)" }], { duration: 180, easing: "ease-in" }).onfinish = () => f.remove();
}
const MARK = { perfect: "💞", good: "👍", maybe: "🤔", rewatch: "🔁" };
function tile(t, tag, opt = {}) {
  return `<div class="tile" data-id="${esc(t.id)}">${t.poster_path ? `<img loading="lazy" src="${poster(t.poster_path, "w342")}">` : ""}${opt.mark ? `<div class="mark">${opt.mark}</div>` : ""}${opt.isNew ? `<div class="newtag">NEW</div>` : ""}${tag ? `<div class="tag">${tag}</div>` : ""}<div class="cap">${esc(t.title)}</div></div>`;
}
// ---------- Matches page ----------
// Built for one job: agree on something to watch now. Header → Pick for tonight / Just decide → mood chips (several at once)
// → first watches for everyone, in three sections (4 posters each, See all) → "More in this room": seen by some, rewatch, waiting.
// Phones can hold an older saved index.html, so this builds every piece it needs and hides the old ones.
const ICON_LIST = `<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M2 5h1.5M7 5h11M2 10h1.5M7 10h11M2 15h1.5M7 15h11" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>`;
const ICON_SHUFFLE = `<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M2 5h3.5l7 10H18M2 15h3.5l7-10H18M15.5 2.5 18 5l-2.5 2.5M15.5 12.5 18 15l-2.5 2.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`;
function matchesShell() {
  const tab = $("tab-matches");
  if ($("m-head")) return;
  tab.classList.add("mpage");
  tab.querySelector(":scope > h2")?.classList.add("hidden");
  $("new-strip")?.classList.add("hidden");
  const head = document.createElement("div"); head.id = "m-head"; head.className = "m-head";
  head.innerHTML = `<div class="m-title">Matches</div><div class="m-sub" id="m-sub"></div>`;
  tab.prepend(head);
  let row = tab.querySelector(".tonight-row");
  if (!row) { row = document.createElement("div"); row.className = "tonight-row"; row.innerHTML = `<button id="btn-tonight"></button><button id="btn-decide"></button>`; $("review-box").after(row); }
  row.classList.add("m-actions");
  $("btn-tonight").className = "mbtn"; $("btn-tonight").innerHTML = `${ICON_LIST}<span>Pick for tonight</span>`;
  $("btn-decide").className = "mbtn"; $("btn-decide").innerHTML = `${ICON_SHUFFLE}<span>Just decide</span>`;
  const chips = document.createElement("div"); chips.id = "m-chips"; chips.className = "chips mchips m-chips";
  const sum = document.createElement("div"); sum.id = "m-sum"; sum.className = "mood-sum hidden";
  row.after(chips); chips.after(sum);
  $("matches").className = "m-body";
}
// first watch for everyone vs. someone has already seen it
const seenBy = (t) => S.members.filter((m) => swipeOf(m.id, t.id)?.status === "watched");
const fmtLen = (t) => t.media_type === "tv" ? (t.seasons ? `${t.seasons} season${t.seasons > 1 ? "s" : ""}` : t.year ? String(t.year) : "")
  : t.runtime ? (t.runtime >= 60 ? `${Math.floor(t.runtime / 60)}h ${t.runtime % 60}m` : `${t.runtime}m`) : t.year ? String(t.year) : "";
function mtile(t, opt = {}) {
  return `<div class="mtile${opt.glow ? " glow" : ""}" data-id="${esc(t.id)}"><div class="mpost">${t.poster_path ? `<img loading="lazy" src="${poster(t.poster_path, "w342")}" alt="">` : ""}${opt.isNew ? `<span class="newtag">NEW</span>` : ""}</div>
    <div class="mt">${esc(t.title)}</div><div class="mi">${esc(opt.info ?? fmtLen(t))}</div></div>`;
}
S.tonightMood = validMoodLoose(store.get("mmood") || "any");
function validMoodLoose(m) { return moodParts(m).filter((k) => MOOD_NAMES[k] || k.startsWith("c:")).join("+") || "any"; }
S.mOpen = new Set(); // sections / rows opened with See all
function renderMatches() {
  matchesShell();
  if (swipesPending()) { // still loading: the shape of the page, not "No matches yet"
    S.listsWaiting = "matches";
    $("m-sub").innerHTML = ""; $("m-chips").innerHTML = ""; $("m-sum").classList.add("hidden");
    $("matches").innerHTML = `<section class="msec"><div class="msec-h"><i class="skl" style="width:40%;height:14px"></i></div>${skGrid(4, "mgrid")}</section>`;
    return;
  }
  const two = S.members.length === 2, other = two ? S.members.find((m) => m.id !== S.user.id) : null, oname = other ? nameOf(other.id) : "";
  const x = tiers(), only = (a) => a.filter((m) => m.t.media_type === S.media);
  const all = [...x.perfect, ...x.good, ...x.maybe];
  const isNew = new Set(all.filter((m) => !S.seenMatches.has(m.t.id)).map((m) => m.t.id));
  const firstWatch = (a) => only(a).filter((m) => !seenBy(m.t).length);
  const SECS = [
    { key: "perfect", name: two ? "Both want it" : "Everyone wants it", sub: two ? "You both said yes" : "Everyone said yes", list: firstWatch(x.perfect) },
    { key: "good", name: two ? "One of you is keen" : "Some of you are keen", sub: two ? "One yes, one maybe" : "Yes from some, maybe from the rest", list: firstWatch(x.good) },
    { key: "maybe", name: two ? "Both maybe" : "Everyone's a maybe", sub: "Nobody against, nobody sure", list: firstWatch(x.maybe) },
  ];
  const seen = only(all).filter((m) => seenBy(m.t).length);
  const ROWS = [
    { key: "seen", name: two ? "One of you has seen it" : "Some of you have seen it", sub: two ? "A first watch for the other" : "A first watch for the rest", list: seen,
      info: (t) => "Seen by " + seenBy(t).map((m) => `${m.id === S.user.id ? "you" : nameOf(m.id)} ${(SEEN[verdictOf(swipeOf(m.id, t.id))] || G.UNRATED).icon}`).join(", ") },
    { key: "rewatch", name: "Rewatch together", sub: two ? "You both saw it and liked it" : "You've all seen it and liked it", list: only(x.rewatch) },
    { key: "vote", name: two ? `Waiting on ${oname}` : "Waiting on others", sub: two ? `Your votes ${oname} hasn't seen yet` : "You've voted, others haven't yet", list: only(x.vote),
      info: two ? null : (t) => "Waiting on " + (x.vote.find((m) => m.t.id === t.id)?.waiting || []).map(nameOf).join(", ") },
  ];
  const pool = SECS.flatMap((c) => c.list);
  const newPool = byNewest(pool.filter((m) => isNew.has(m.t.id))), newOnly = S.mNewOnly = S.mNewOnly && newPool.length > 0;
  S.mShown = new Set(newPool.map((m) => m.t.id));
  if (onMatches()) newPool.forEach((m) => S.mVisit.add(m.t.id));
  const mood = S.tonightMood = validMood(S.tonightMood);
  const lims = moodParts(mood).filter((k) => LIMIT_MOODS.has(k)), kinds = moodKinds(mood);
  const count = (k) => pool.filter((m) => LIMIT_MOODS.has(k) ? fitsMood(m.t, [...kinds, ...lims, k].join("+")) : fitsMood(m.t, [k, ...lims].join("+"))).length;
  // new ones first in each section; with the New chip on, only the new ones (whatever the mood)
  // (Dec 23 2026, owner: "Everything should be by the newest") every section and row lists the newest match first, and it
  // stays there after it's been seen; a mood or the New chip only narrows the list, it never reorders it
  const pick = (list) => byNewest(newOnly ? list.filter((m) => isNew.has(m.t.id)) : list.filter((m) => fitsMood(m.t, mood)));
  const shown = pool.filter((m) => fitsMood(m.t, mood)).length;
  const fresh = newPool.length, noun = S.media === "movie" ? "film" : "series";
  $("m-sub").innerHTML = pool.length ? `<span>${pool.length} to pick from</span>${fresh ? `<button class="newpill${newOnly ? " on" : ""}" id="m-newpill" aria-pressed="${newOnly}">${newFaces(newPool.map((m) => m.t))}<b>${fresh} new</b></button>` : ""}` : "";
  const newToggle = () => {
    S.mNewOnly = !S.mNewOnly; buzz("select"); hideFloat();
    const sc = $("tab-matches"); flip(sc, renderMatches);
    if (S.mNewOnly && sc.scrollTop > 0) sc.scrollTo({ top: 0, behavior: calm() ? "auto" : "smooth" });
    $("m-chips").scrollTo({ left: 0, behavior: calm() ? "auto" : "smooth" });
  };
  $("m-newpill")?.addEventListener("click", newToggle);
  const chips = $("m-chips");
  chips.innerHTML = !pool.length ? "" : newOnly
    ? `<button class="clr" data-newoff="1" aria-label="Show all">✕</button><button class="newchip on" data-newoff="1"><i class="ndot"></i>New <span class="n">${fresh}</span></button>` + moodChipsHTML("any", { count, hideEmpty: true }).replace(/^<button class="on" data-mood="any">Any<\/button>/, "")
    : moodChipsHTML(mood, { count, hideEmpty: true });
  chips.querySelectorAll("[data-newoff]").forEach((b) => b.onclick = newToggle);
  chips.querySelectorAll("[data-mood]").forEach((b) => b.onclick = () => {
    if (S.mNewOnly) { S.mNewOnly = false; S.tonightMood = b.dataset.mood; } // a mood picked from the New view starts fresh
    else S.tonightMood = togglePart(S.tonightMood, b.dataset.mood);
    store.set("mmood", S.tonightMood);
    buzz("select");
    flip($("tab-matches"), renderMatches); $("m-chips").scrollTo({ left: 0, behavior: calm() ? "auto" : "smooth" });
  });
  const sum = $("m-sum"); sum.classList.toggle("hidden", mood === "any" || !pool.length || newOnly);
  sum.innerHTML = `<b>${esc(moodLabel(mood))}</b><span> · ${shown} ${noun}${shown === 1 || S.media === "tv" ? "" : "s"}</span>`;
  const seeAll = (key, n, lim) => n > lim ? `<button class="see${S.mOpen.has(key) ? " open" : ""}" data-open="${key}">${S.mOpen.has(key) ? "Show less" : "See all"}<i class="see-ar"><svg viewBox="0 0 8 12" width="7" height="11" aria-hidden="true"><path d="M1.5 1.5 6 6l-4.5 4.5" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg></i></button>` : "";
  let html = "";
  for (const c of SECS) {
    const list = pick(c.list); if (!list.length) continue;
    const vis = S.mOpen.has(c.key) || newOnly ? list : list.slice(0, 4);
    html += `<section class="msec"><div class="msec-h"><b>${c.name}</b><span class="n">${list.length}</span>${newOnly ? "" : seeAll(c.key, list.length, 4)}</div><div class="msec-s">${c.sub}</div>
      <div class="mgrid">${vis.map((m) => mtile(m.t, { isNew: isNew.has(m.t.id), glow: newOnly })).join("")}</div>${!newOnly && S.mOpen.has(c.key) && list.length > 4 ? `<button class="mbtn sm see-end" data-open="${c.key}">Show less</button>` : ""}</section>`;
  }
  if (!html && pool.length) html = `<div class="m-empty">Nothing you agree on fits <b>${esc(moodLabel(mood))}</b> yet.<button class="mbtn sm" id="m-swipe-mood">Swipe ${moodKinds(mood).length > 1 ? "these moods" : "this mood"}</button></div>`;
  const rows = newOnly ? [] : ROWS.map((r) => ({ ...r, list: pick(r.list) })).filter((r) => r.list.length);
  if (rows.length) {
    html += `<div class="mmore-h">${pool.length ? "More in this room" : `Nothing new to pick from yet`}</div><div class="mgroup">` + rows.map((r) => {
      const open = S.mOpen.has(r.key), vis = S.mOpen.has(r.key + "+") ? r.list : r.list.slice(0, 12);
      return `<button class="mrow${open ? " open" : ""}" data-open="${r.key}"><span class="mrow-t"><b>${esc(r.name)}</b><small>${esc(r.sub)}</small></span><span class="n">${r.list.length}</span><svg class="chev" viewBox="0 0 8 12" width="8" height="12" aria-hidden="true"><path d="M1.5 1.5 6 6l-4.5 4.5" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg></button>`
        + (open ? `<div class="mrow-body"><div class="mrow-in"><div class="mgrid">${vis.map((m) => mtile(m.t, { info: r.info ? r.info(m.t) : undefined })).join("")}</div>${r.list.length > vis.length ? `<button class="mbtn sm" data-open="${r.key}+">Show all ${r.list.length}</button>` : ""}</div></div>` : "");
    }).join("") + `</div>`;
  }
  $("matches").innerHTML = html || `<div class="none empty"><div class="em-ic">♥</div><b>No matches yet</b><span>When the room agrees on a ${S.media === "movie" ? "film" : "series"}, it shows up here.</span><button class="mbtn sm" id="m-go">Go to Swipe</button></div>`;
  $("m-go")?.addEventListener("click", () => showTab("swipe"));
  $("matches").querySelectorAll(".mtile").forEach((el) => el.onclick = () => { seeMatch(el.dataset.id, el); titleSheet(S.titles.get(el.dataset.id), { from: el }); });
  $("matches").querySelectorAll("[data-open]").forEach((b) => b.onclick = () => toggleOpen(b.dataset.open));
  const sm = $("m-swipe-mood"); if (sm) sm.onclick = () => { showTab("swipe"); selectMood(mood); };
  renderReviews(); updateBadge();
}
// See all, the rows at the bottom and their Show all slide open and shut (moves.js "grow"): the box keeps its old height
// for a moment and grows or folds to the new one, the new posters rise in one after another, and the page glides with
// it ("follow"), so the new posters come onto the screen even when the button sat at the bottom of it, and a list
// folding shut brings its title back into view. The arrow by See all points down when shut and up when open.
async function toggleOpen(k) {
  const root = $("matches"), sc = $("tab-matches"), q = (sel) => root.querySelector(sel), key = CSS.escape(k.replace(/\+$/, ""));
  const secEl = () => q(`.see[data-open="${key}"]`)?.closest(".msec");
  const sec = () => secEl()?.querySelector(".mgrid");
  const row = () => q(`.mrow[data-open="${key}"]`);
  const body = () => { const b = row()?.nextElementSibling; return b?.classList.contains("mrow-body") ? b : null; };
  const opening = !S.mOpen.has(k), flip = () => { opening ? S.mOpen.add(k) : S.mOpen.delete(k); renderMatches(); };
  if (RM.matches) return flip();
  const isRow = !!row() && !k.endsWith("+"), box = isRow || k.endsWith("+") ? body() : sec();
  const head = () => (isRow || k.endsWith("+") ? row() : secEl()); // the title that should stay on screen
  const top = () => sc.getBoundingClientRect().top + 8;
  // folding shut: fold the open box to its new height first, then redraw (the redraw then lands with no jump)
  if (!opening && box) {
    const tiles = [...box.querySelectorAll(".mtile")], keep = isRow ? 0 : 4;
    const h0 = box.offsetHeight, br = box.getBoundingClientRect().top;
    const h1 = isRow || !tiles[keep - 1] ? 0 : Math.ceil(tiles[keep - 1].getBoundingClientRect().bottom - br);
    const ht = head()?.getBoundingClientRect().top ?? top(), s0 = sc.scrollTop;
    const s1 = ht < top() ? Math.max(0, s0 - (top() - ht)) : s0; // title above the screen: bring it back
    if (isRow) anim(row()?.querySelector(".chev"), { rotate: [90, 0] }, Mv.SPRING.close);
    else anim(secEl()?.querySelector(".see-ar"), { rotate: [-90, 90] }, Mv.SPRING.close);
    const done = MOVES.grow(box, h0, h1, Mv.SPRING.close);
    MOVES.follow(sc, box, h0, h1, s0, s1, done);
    await Promise.all([done, anim(tiles.slice(keep), { opacity: [1, 0.25] }, { duration: 0.2 })]);
    return flip();
  }
  const h0 = isRow ? 0 : box?.offsetHeight ?? 0, n0 = isRow ? 0 : box?.querySelectorAll(".mtile").length ?? 0;
  flip();
  const now = isRow || k.endsWith("+") ? body() : sec(); if (!now) return;
  if (isRow) anim(row()?.querySelector(".chev"), { rotate: [0, 90] }, Mv.SPRING.open);
  else if (!k.endsWith("+")) anim(secEl()?.querySelector(".see-ar"), { rotate: [90, -90] }, Mv.SPRING.open);
  // where things land once open (the layout is final already; only the clip moves)
  const fresh = [...now.querySelectorAll(".mtile")].slice(n0), first = fresh[0];
  const h1 = now.scrollHeight, s0 = sc.scrollTop, view = sc.getBoundingClientRect();
  let s1 = s0;
  if (first) {
    const want = first.getBoundingClientRect().bottom + 28 - view.bottom;          // the first new row in full on screen
    const room = (head()?.getBoundingClientRect().top ?? view.top) - (view.top + 8); // but never push the title off the top
    s1 = s0 + Math.max(0, Math.min(want, room, h1 - h0));
  }
  const show = fresh.slice(0, 12);
  for (const el of show) el.style.opacity = "0"; // hidden from the first frame; they rise in below
  const done = MOVES.grow(now, h0, h1);
  MOVES.follow(sc, now, h0, h1, s0, s1, done);
  anim(show, { opacity: [0, 1], y: [18, 0] }, { ...Mv.SPRING.open, step: 0.045, startDelay: 0.06 });
}
function renderLibrary() {
  libChips();
  if (swipesPending()) { S.listsWaiting = "library"; $("library").innerHTML = Array.from({ length: 6 }, () => `<div class="tile sk"></div>`).join(""); return; }
  // "Seen, not rated yet" (We watched it, before rating) sits with "Seen, meh" until it's rated, marked on its tile
  const f = { want: (s) => s.status === "want", maybe: (s) => s.status === "maybe", liked: (s) => verdictOf(s) === "liked", meh: (s) => ["meh", "unrated"].includes(verdictOf(s)), disliked: (s) => verdictOf(s) === "disliked", no: (s) => s.status === "no" }[S.lib] || (() => false);
  const list = [...S.swipes.values()].filter(f).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((s) => S.titles.get(s.title_id)).filter((t) => t && t.media_type === S.media);
  const ptag = (id) => { const me = S.swipes.get(id); if (verdictOf(me) === "unrated") return seenLabel("unrated"); if (verdictOf(me) === "meh") return ""; const o = (S.others.get(id) || [])[0]; return o ? (o.status === "watched" ? (SEEN[verdictOf(o)] || G.UNRATED).icon : { want: "♥", maybe: "?", no: "✕" }[o.status]) + " " + esc(nameOf(o.user_id)) : ""; };
  const e = LIB_EMPTY[S.lib], noun = S.media === "movie" ? "films" : "series";
  $("library").innerHTML = list.length ? list.map((t) => tile(t, ptag(t.id))).join("")
    : `<div class="none empty"><div class="em-ic">${e[0]}</div><b>${e[1].replace("{n}", noun)}</b><span>${e[2]}</span>${e[3] ? `<button class="mbtn sm" id="lib-go">Go to Swipe</button>` : ""}</div>`;
  $("lib-go")?.addEventListener("click", () => showTab("swipe"));
  bindTiles($("library"));
}
// an empty list says what goes there and how, with a way to get going (instead of "Nothing here yet")
const LIB_EMPTY = {
  want: ["♥", "No {n} you want yet", "Swipe right on a card and it lands here.", true],
  maybe: ["?", "No maybes yet", "Swipe down on a card you're not sure about.", true],
  liked: [SEEN.liked.icon, `Nothing on ${SEEN.liked.label} yet`, "Swipe up on a card you've seen, leaning right.", true],
  meh: [SEEN.meh.icon, `Nothing on ${SEEN.meh.label} yet`, "Swipe straight up on a card you've seen.", true],
  disliked: [SEEN.disliked.icon, `Nothing on ${SEEN.disliked.label} yet`, "Swipe up on a card you've seen, leaning left.", false],
  no: ["✕", "Nothing set aside", "Swipe left on a card and it waits here for another night.", false],
};
function libFade() {
  renderLibrary();
  if (!calm()) $("library").animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
}
// the Library chips come from here (not the page), so they always carry the same words as everywhere else
function libChips() {
  const box = $("lib-chips"); if (!box) return;
  const LIB_CHIPS = [["want", "Want"], ["maybe", "Maybe"], ...G.SEEN_KEYS.map((k) => [k, seenLabel(k)]), ["no", "Not for me"]];
  const key = LIB_CHIPS.map((c) => c.join(":")).join("|");
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.innerHTML = LIB_CHIPS.map(([k, l]) => `<button data-lib="${k}">${esc(l)}</button>`).join("");
    box.querySelectorAll("button").forEach((b) => b.onclick = () => {
      if (S.lib === b.dataset.lib) return;
      S.lib = b.dataset.lib; buzz("select");
      box.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      libFade();
    });
  }
  box.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.lib === S.lib));
}
function bindTiles(root) { root.querySelectorAll(".tile").forEach((el) => el.onclick = () => titleSheet(S.titles.get(el.dataset.id), { from: el })); }

// every page opens a title as the same card as the swipe deck (openViewer, with the card code)
function titleSheet(t, opt = {}) { if (t) openViewer(t, opt); }
// one place for "Move to" (details panel and the long-press menu): save, then let the lists rearrange smoothly
const MOVED = { want: "Want", maybe: "Maybe", liked: SEEN.liked.label, meh: SEEN.meh.label, disliked: SEEN.disliked.label, no: "Not for me", del: "back to the deck" };
async function moveTitle(t, v, opts = {}) {
  // (Dec 16 2026, owner: marking a film watched from Usher's Info panel didn't save) a film Usher found outside the app
  // isn't stored yet, and the save was refused; it's added first
  if (t.fresh || !S.titles.get(t.id) || S.titles.get(t.id).fresh) t = (await ensureTitle(t.id)) || t;
  if (t.fresh) { toast(`Couldn't save ${t.title} just now. Try again in a moment.`); return; }
  if (U.fun && U.talk && v !== "del") return libMark(t.id, v, "info");
  if (v === "del") { S.swipes.delete(t.id); await sb.from("swipes").delete().eq("user_id", S.user.id).eq("title_id", t.id); await loadDeck(); }
  else if (SEEN[v]) await saveSwipe(t, "watched", SEEN[v].liked);
  else await saveSwipe(t, v, null);
  flip($("library"), renderLibrary); flip($("tab-matches"), renderMatches);
  buzz("select"); toast(v === "del" ? `${t.title} is back in the deck` : `${opts.verb || "Moved to"} ${MOVED[v]}`, 2200, true);
  if (!$("tab-search")?.classList.contains("hidden")) paintResults(); // the result rows show where it went
}

// ---------- Search tab ----------
// (Dec 16 2026, owner: "I just wanted it to add to want") its own tab, as in Spotify, IMDb, Letterboxd and JustWatch.
// Results come as you type. Each row has "♥ Want" (also puts the title in everyone else's deck, so it can become a match;
// this replaced "+ Deck") and "Seen ▾" (the three seen answers, same words as everywhere). Tapping the poster or name opens
// the details panel with every list. A title already in one of your lists says which, and the buttons show it.
const SR = { q: "", seq: 0, timer: 0, results: null, people: [], person: null };
const recentKey = () => `recent-search-${S.user?.id || ""}`;
const recents = () => { try { return JSON.parse(store.get(recentKey()) || "[]"); } catch { return []; } };
function rememberSearch(q) {
  q = (q || "").trim(); if (q.length < 2) return;
  store.set(recentKey(), JSON.stringify([q, ...recents().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8)));
}
const srId = (r) => `${r.media_type || S.media}:${r.tmdb_id}`;
const srRow = (id) => (SR.person?.results || SR.results || []).find((r) => srId(r) === id);
// where a title already sits for you, in the same words as the Library and the details panel
function srWhere(s) {
  const v = verdictOf(s);
  if (v) return seenLabel(v);
  return s?.status === "maybe" ? "? Maybe" : s?.status === "no" ? "✕ Not for me" : "";
}
const resultRows = (results) => results.map((r) => {
  const id = srId(r), s = S.swipes.get(id), want = s?.status === "want", seen = !!verdictOf(s), where = srWhere(s);
  return `<div class="sr" data-open="${esc(id)}" role="button" tabindex="0"><img loading="lazy" src="${poster(r.poster_path, "w92")}" alt=""><div class="n">${esc(r.title)} <span class="muted">${esc(r.year || "")}</span>${where ? `<div class="sr-where">${esc(where)}</div>` : ""}</div>
      <div class="btns"><button class="btn btn-dark sm sr-want${want ? " on" : ""}" data-want="${esc(id)}" aria-pressed="${want}">${want ? TICK + "Want" : "♥ Want"}</button><button class="btn btn-dark sm sr-seen${seen ? " on" : ""}" data-seen="${esc(id)}">Seen ▾</button></div></div>`;
}).join("");
// the title a result stands for: stored first if it's new to the app (and put in the room's deck when asked)
async function srTitle(id, toDeck) {
  if (!toDeck) { const t = await ensureTitle(id); if (t) return t; }
  const [media, tmdb] = id.split(":");
  const { title } = await fn({ action: "add", tmdb_id: tmdb, media_type: media, ...(toDeck && S.room ? { room_id: S.room.id } : {}) });
  S.titles.set(title.id, { ...S.titles.get(title.id), ...title, fresh: false });
  return S.titles.get(title.id);
}
function bindResults() {
  const box = $("search-results");
  box.querySelectorAll("[data-want]").forEach((b) => b.onclick = async (e) => {
    e.stopPropagation(); rememberSearch(SR.q);
    const id = b.dataset.want, on = S.swipes.get(id)?.status === "want";
    b.disabled = true; b.classList.add("busy");
    try { const t = await srTitle(id, !on); await moveTitle(t, on ? "del" : "want", { verb: "Saved to" }); }
    catch (err) { toast("Couldn't do that. " + friendly(err), 3500); }
    paintResults();
  });
  box.querySelectorAll("[data-seen]").forEach((b) => b.onclick = (e) => {
    e.stopPropagation(); rememberSearch(SR.q);
    const id = b.dataset.seen, r = srRow(id) || {}, v = verdictOf(S.swipes.get(id));
    sheet(`<div class="sh-head"><img src="${poster(r.poster_path, "w185")}" alt=""><div><h3>${esc(r.title || "")} <span class="muted">${esc(r.year || "")}</span></h3><div class="muted">How did you find it?</div></div></div>
      <div class="opts">${seenBtns()}</div>`, async (k) => {
      if (!SEEN[k] || k === v) return;
      try { const t = await srTitle(id, false); await moveTitle(t, k, { verb: "Saved as" }); }
      catch (err) { toast("Couldn't do that. " + friendly(err), 3500); }
      paintResults();
    });
    $("sheet-body").querySelector(`[data-l="${v}"]`)?.classList.add("on");
  });
  box.querySelectorAll("[data-open]").forEach((row) => {
    const open = async () => {
      if (row.classList.contains("opening")) return;
      rememberSearch(SR.q); row.classList.add("opening");
      try { titleSheet(await srTitle(row.dataset.open, false), { from: row }); }
      catch (err) { toast("Couldn't open that. " + friendly(err), 3500); }
      row.classList.remove("opening");
    };
    row.onclick = open;
    row.onkeydown = (e) => { if (e.key === "Enter" && e.target === row) open(); };
  });
  box.querySelectorAll("[data-person]").forEach((b) => b.onclick = () => { rememberSearch(SR.q); personTitles(b.dataset.person, b.dataset.name); });
}
// before anything is typed: recent searches (Spotify, Netflix), or a line on what search finds
function searchStart() {
  const r = recents();
  $("search-results").innerHTML = r.length
    ? `<div class="sr-recent-h"><span class="muted small">Recent searches</span><button class="btn-link small" id="sr-clear-all">Clear</button></div>`
      + r.map((q) => `<div class="sr-recent"><button class="sr-rq" data-q="${esc(q)}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>${esc(q)}</button><button class="sr-rx" data-x="${esc(q)}" aria-label="Remove ${esc(q)}">✕</button></div>`).join("")
    : `<div class="none empty sm"><div class="em-ic">🔍</div><b>Find any ${S.media === "tv" ? "series" : "film"}</b><span>Search by title, or by an actor or director. Save it to Want, or say you've seen it.</span></div>`;
  $("search-results").querySelectorAll("[data-q]").forEach((b) => b.onclick = () => { $("search-q").value = b.dataset.q; syncClear(); runSearch(b.dataset.q); });
  $("search-results").querySelectorAll("[data-x]").forEach((b) => b.onclick = () => { store.set(recentKey(), JSON.stringify(recents().filter((x) => x !== b.dataset.x))); searchStart(); });
  const all = $("sr-clear-all"); if (all) all.onclick = () => { store.set(recentKey(), null); searchStart(); };
}
function paintResults() {
  const box = $("search-results"); if (!box) return;
  if (SR.person) {
    const { name, results } = SR.person;
    box.innerHTML = `<div class="sr-ph"><button class="btn btn-ghost sm" id="sr-back" aria-label="Back to the results">←</button><b>${esc(name)}</b><span class="muted small">${S.media === "movie" ? "Films" : "Series"}, best known first</span></div>`
      + (results.length ? resultRows(results) : `<div class="muted small">Nothing found.</div>`);
    $("sr-back").onclick = () => { SR.person = null; paintResults(); };
    return bindResults();
  }
  if (!SR.q) return searchStart();
  if (!SR.results) return;
  const q = SR.q, ppl = SR.people.length ? `<div class="muted small">People</div><div class="people-row">${SR.people.map((p) => `<button class="person-pill" data-person="${p.id}" data-name="${esc(p.name)}">${p.profile_path ? `<img src="${poster(p.profile_path, "w92")}" alt="">` : "<i></i>"}${esc(p.name)}</button>`).join("")}</div>` : "";
  box.innerHTML = ppl + (SR.results.length ? (ppl ? `<div class="muted small">${S.media === "movie" ? "Films" : "Series"}</div>` : "") + resultRows(SR.results)
    : !ppl ? `<div class="none empty sm"><div class="em-ic">🔍</div><b>Nothing found for “${esc(q)}”</b><span>Check the spelling, or try the original title or a person's name${S.media === "movie" ? ", or switch to Series at the top" : ", or switch to Films at the top"}.</span></div>` : "");
  bindResults();
}
async function runSearch(q = $("search-q").value) {
  q = q.trim(); clearTimeout(SR.timer);
  const seq = ++SR.seq; SR.q = q; SR.person = null;
  if (!q) { SR.results = null; SR.people = []; return searchStart(); }
  const box = $("search-results");
  if (SR.results && box.querySelector(".sr:not(.sk-row)")) box.classList.add("stale"); else box.innerHTML = SK_ROWS(5);
  try {
    const { results, people = [] } = await fn({ action: "search", query: q, media_type: S.media });
    if (seq !== SR.seq) return; // a newer search is on its way
    SR.results = results.map((r) => ({ ...r, media_type: r.media_type || S.media })); SR.people = people;
    box.classList.remove("stale"); paintResults();
  } catch (e) { if (seq === SR.seq) { box.classList.remove("stale"); searchFailed(e, () => runSearch(q)); } }
}
// a failed search says what happened in plain words and offers one tap to try again
function searchFailed(e, again) {
  $("search-results").innerHTML = `<div class="sr-err"><span>${esc(friendly(e))}.</span><button class="btn btn-dark sm" id="sr-again">Try again</button></div>`;
  $("sr-again").onclick = again;
}
// a person's best-known films (or series, in Series mode)
async function personTitles(id, name) {
  $("search-results").innerHTML = `<div class="sr-ph"><b>${esc(name)}</b></div>` + SK_ROWS(4);
  const seq = ++SR.seq;
  try {
    const { results } = await fn({ action: "person", person_id: id, media_type: S.media });
    if (seq !== SR.seq) return;
    SR.person = { id, name, results: results.map((r) => ({ ...r, media_type: r.media_type || S.media })) };
    paintResults();
  } catch (e) { if (seq === SR.seq) searchFailed(e, () => personTitles(id, name)); }
}
const syncClear = () => $("search-clear").classList.toggle("hidden", !$("search-q").value);
$("search-q").addEventListener("input", () => {
  syncClear(); clearTimeout(SR.timer);
  const q = $("search-q").value.trim();
  if (!q) return runSearch("");
  if (q.length >= 2) SR.timer = setTimeout(() => runSearch(q), 320);
});
$("search-q").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); rememberSearch($("search-q").value); runSearch(); $("search-q").blur(); } });
$("search-clear").onclick = () => { $("search-q").value = ""; syncClear(); runSearch(""); $("search-q").focus(); };
// opening the tab: an empty box takes the keyboard at once; a search already there keeps its results, with fresh marks
function openSearchTab() {
  if (!$("search-q").value) { if (!SR.q) searchStart(); try { $("search-q").focus({ preventScroll: true }); } catch {} }
  else paintResults();
}

// ---------- our year together: plain counts from what the room marked watched + everyone's ratings ----------
$("btn-recap").onclick = async () => {
  openSheet(`<div class="muted small">Adding it up…</div>`);
  const year = new Date().getFullYear(), from = `${year}-01-01`;
  const { data } = await sb.from("room_watched").select(`title_id, watched_at, titles(${TCOLS})`).eq("room_id", S.room.id).eq("together", true).gte("watched_at", from);
  const ts = (data || []).map((r) => r.titles).filter(Boolean);
  for (const t of ts) S.titles.set(t.id, { ...S.titles.get(t.id), ...t });
  if (!ts.length) return openSheet(`<h3>📊 ${year} together</h3><div class="muted">Nothing marked watched together yet this year. Use “🍿 Pick for tonight” → “We watched it”, and it'll show up here.</div>`);
  const films = ts.filter((t) => t.media_type === "movie"), series = ts.filter((t) => t.media_type === "tv");
  const hours = Math.round(films.reduce((a, t) => a + (t.runtime || 0), 0) / 60);
  const top = (arr, n = 3) => Object.entries(arr.reduce((m, k) => ((m[k] = (m[k] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]).slice(0, n);
  const genres = top(ts.flatMap((t) => t.genres || []));
  const people = top(ts.flatMap((t) => [...(t.directors || []), ...(t.cast_names || []).slice(0, 3)]), 3).filter(([, n]) => n >= 2);
  const LN = { en: "English", hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", ko: "Korean", ja: "Japanese", es: "Spanish", fr: "French" };
  const langs = top(ts.map((t) => LN[t.original_language] || t.original_language).filter(Boolean), 3);
  const verdicts = (t) => S.members.map((m) => verdictOf(swipeOf(m.id, t.id))).filter((v) => SEEN[v]);
  const loved = ts.filter((t) => { const v = verdicts(t); return v.length >= 2 && v.every((x) => x === "liked"); }).sort((a, b) => (b.rating || 0) - (a.rating || 0)).slice(0, 3);
  const split = ts.filter((t) => new Set(verdicts(t)).size > 1).slice(0, 3);
  const months = top(data.map((r) => new Date(r.watched_at).toLocaleDateString("en-IN", { month: "long" })), 1);
  const li = (arr) => arr.map((x) => `<div>• ${x}</div>`).join("");
  openSheet(`<h3>📊 ${year} together</h3>
    <div class="recap">
      <div class="stat"><b data-count="${films.length}">${films.length}</b><span>film${films.length === 1 ? "" : "s"}</span></div>
      <div class="stat"><b data-count="${series.length}">${series.length}</b><span>series</span></div>
      <div class="stat"><b data-count="${hours}" data-suf="h">${hours}h</b><span>of films</span></div>
      <div class="stat"><b>${esc(months[0]?.[0] || "–")}</b><span>busiest month</span></div>
    </div>
    ${genres.length ? `<div class="muted small">Top genres</div><div class="recap-list">${li(genres.map(([g, n]) => `${esc(g)} <span class="muted">×${n}</span>`))}</div>` : ""}
    ${langs.length > 1 ? `<div class="muted small">Languages</div><div class="recap-list">${li(langs.map(([l, n]) => `${esc(l)} <span class="muted">×${n}</span>`))}</div>` : ""}
    ${people.length ? `<div class="muted small">You kept coming back to</div><div class="recap-list">${li(people.map(([p, n]) => `${esc(p)} <span class="muted">×${n}</span>`))}</div>` : ""}
    ${loved.length ? `<div class="muted small">Everyone loved</div><div class="recap-list">${li(loved.map((t) => `${esc(t.title)} <span class="muted">${t.year || ""}</span>`))}</div>` : ""}
    ${split.length ? `<div class="muted small">Where you disagreed</div><div class="recap-list">${li(split.map((t) => `${esc(t.title)} <span class="muted">${S.members.map((m) => { const s = swipeOf(m.id, t.id); const v = verdictOf(s); return SEEN[v] ? `${esc(nameOf(m.id))} ${SEEN[v].icon}` : ""; }).filter(Boolean).join(" · ")}</span>`))}</div>` : ""}`);
  countUp($("sheet-body"));
};

// ---------- tabs & media ----------
function showTab(name) {
  if (name !== "swipe") { hideRewind($("btn-undo")); hideRewind($("sim-undo")); }
  const was = TABS.find((t) => !$("tab-" + t).classList.contains("hidden"));
  if (was === "matches" && name !== "matches") { markVisitSeen(); S.mNewOnly = false; hideFloat(); updateBadge(); }
  // the Room tab's pages: tapping Room again goes back to the room page; leaving the tab closes them quietly
  if (RP.page) { if (name === "room" && was === "room") rpBack(); else if (name !== "room") rpBack({ instant: true }); }
  if (name === "room") renderRoomPage();
  document.querySelectorAll(".bottom button").forEach((b) => { b.classList.toggle("on", b.dataset.tab === name); if (b.dataset.tab === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  for (const t of TABS) $("tab-" + t).classList.toggle("hidden", t !== name);
  S.showTop?.(); // the top bar may have slid away on a long list
  // Material's "fade through": the new page rises in softly instead of swapping in one frame
  // (the Swipe page only fades: its cards measure where they are, and a moving page would throw that off)
  if (was && was !== name && !calm()) $("tab-" + name).animate(name === "swipe" ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 210, easing: "cubic-bezier(.2,.8,.2,1)" });
  if (name === "swipe") requestAnimationFrame(() => moveChipPill(false));
  if (name === "matches") renderMatches();
  if (name === "library") renderLibrary();
  if (name === "search") openSearchTab();
  mediaDots();
}
// tapping the tab you're already on takes that page back to the top (as Instagram, YouTube and the App Store do)
document.querySelectorAll(".bottom button").forEach((b) => b.onclick = () => {
  const page = $("tab-" + b.dataset.tab);
  if (b.classList.contains("on") && !page.classList.contains("hidden")) { if (page.scrollTop > 0) page.scrollTo({ top: 0, behavior: calm() ? "auto" : "smooth" }); return; }
  buzz("tick"); showTab(b.dataset.tab);
});
// ---------- mood row: ＋ (add your own) · Any · the room's own categories · built-in moods ----------
S.customMoods = [];
// One row for the swipe page, the Matches page and Pick for tonight. Tap a chip to add it, tap again to take it off;
// picked chips move to the front (white, with a tick) and ✕ clears them. Limits sit after a small divider.
function moodChipsHTML(sel, opt = {}) {
  const on = new Set(moodParts(sel)), count = opt.count || (() => null);
  const btn = (k, cls = "") => {
    const c = count(k);
    if (opt.hideEmpty && c === 0 && !on.has(k)) return "";
    return `<button class="${cls}${on.has(k) ? " on" : ""}" data-mood="${esc(k)}">${esc(moodName(k))}${c != null ? ` <span class="n">${c}</span>` : ""}</button>`;
  };
  const kinds = [...S.customMoods.map((m) => ["c:" + m.id, "custom"]), ...MOOD_LIST.filter(([k]) => !LIMIT_MOODS.has(k)).map(([k]) => [k, ""])];
  return (opt.add ? `<button class="addchip" data-add="1" title="Add your own category">＋</button>` : "")
    + (on.size ? `<button class="clr" data-mood="any" aria-label="Clear picks">✕</button>` : `<button class="on" data-mood="any">Any</button>`)
    + [...kinds.filter(([k]) => on.has(k)), ...kinds.filter(([k]) => !on.has(k))].map(([k, c]) => btn(k, c)).join("")
    + `<span class="cdiv" aria-hidden="true"></span>`
    + [...LIMIT_MOODS].map((k) => btn(k)).join("");
}
// add or take off one chip from a picked set ("any" clears)
const togglePartOff = (sel, k) => moodParts(sel).filter((x) => x !== k).join("+") || "any";
function togglePart(sel, k) {
  if (k === "any") return "any";
  const p = moodParts(sel), i = p.indexOf(k);
  if (i >= 0) p.splice(i, 1); else p.push(k);
  return p.length ? p.join("+") : "any";
}
const validMood = (m) => moodParts(m).filter((k) => MOOD_NAMES[k] || S.customMoods.some((x) => "c:" + x.id === k)).join("+") || "any";
function selectMood(mood, dir = 1) {
  const changed = mood !== S.mood;
  S.mood = mood; store.set("mood", mood); S.moodBypass = false; S.moodEmpty = false; S.moodTries = 0;
  renderMoodChips();
  if (changed) {
    buzz("select");
    $("mood-chips").scrollTo({ left: 0, behavior: RM.matches ? "auto" : "smooth" });
    startDeckSwitch(dir, moodLabel(mood));
  }
  for (const id of customParts(mood)) sb.from("room_moods").update({ last_used_at: new Date().toISOString() }).eq("id", id).then(() => {});
  loadDeck();
}
function renderMoodChips() {
  const row = $("mood-chips");
  row.classList.add("mchips");
  const valid = validMood(S.mood); if (valid !== S.mood) { S.mood = valid; store.set("mood", valid); }
  row.innerHTML = moodChipsHTML(S.mood, { add: true });
  // a plain line saying what the deck holds, once two or more chips are on
  let sum = $("mood-sum");
  if (!sum) { sum = document.createElement("div"); sum.id = "mood-sum"; sum.className = "mood-sum"; row.after(sum); }
  const n = moodParts(S.mood).length, kinds = moodKinds(S.mood).length;
  sum.innerHTML = n >= 2 ? `<b>${esc(moodLabel(S.mood))}</b>${kinds >= 2 ? `<span> · cards from each, taken in turns</span>` : ""}` : "";
  sum.classList.toggle("hidden", n < 2);
  row.querySelectorAll("[data-mood]").forEach((b) => {
    let timer, long = false;
    if (b.classList.contains("custom")) {
      b.addEventListener("pointerdown", () => { long = false; timer = setTimeout(() => { long = true; removeCustomMood(b.dataset.mood.slice(2)); }, 600); });
      for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, () => clearTimeout(timer));
      b.addEventListener("contextmenu", (e) => e.preventDefault());
    }
    b.onclick = () => { if (long) return; const k = b.dataset.mood; selectMood(togglePart(S.mood, k), k === "any" || b.classList.contains("on") ? -1 : 1); };
  });
  row.querySelector("[data-add]").onclick = addCustomMood;
}
async function loadCustomMoods() {
  const { data } = await sb.from("room_moods").select(MOOD_COLS).eq("room_id", S.room.id).order("last_used_at", { ascending: false });
  const stale = (data || []).filter((m) => daysAgo(m.last_used_at) > 30);
  if (stale.length) sb.from("room_moods").delete().in("id", stale.map((m) => m.id)).then(() => {});
  S.customMoods = (data || []).filter((m) => daysAgo(m.last_used_at) <= 30);
  renderMoodChips();
  for (const m of S.customMoods) if (!m.labelled_at) labelCategory(m.id); // categories made before labels existed
  if (S.customMoods.length) labelNew(null); // anything that arrived (or got its fingerprint) since last time
}
// match freshly added deck cards against the room's categories; cat = the category a refill was for
async function labelNew(cat) {
  try { const r = await fn({ action: "label_new", room_id: S.room.id, force_cat: cat }, "labels"); return r?.labelled || 0; }
  catch (e) { console.warn("labelNew", e.message); return 0; }
}
// find every title in the catalogue that fits a category (server: fingerprint match + one Gemini check); runs once per category
async function labelCategory(id) {
  if (labelling.has(id)) return; labelling.add(id);
  try {
    await fn({ action: "label_category", room_id: S.room.id, mood_id: id }, "labels");
    const m = S.customMoods.find((x) => x.id === id); if (m) m.labelled_at = new Date().toISOString();
    if (moodParts(S.mood).includes("c:" + id)) loadDeck({ keepFront: true });
  } catch (e) { console.warn("label", e.message); labelling.delete(id); }
}
// 🏷 chips in a card's details jump straight into that category
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-jump]"); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const card = b.closest(".card.opened"); if (card) gbClose(card);
  closeViewer(); closeSheet();
  showTab("swipe"); selectMood(b.dataset.jump);
}, true);
function addCustomMood() {
  openSheet(`<h3>Add your own category</h3>
    <div class="muted small">Anything, in your words. It's saved for everyone in this room.</div>
    <input id="cm-label" class="input" maxlength="40" placeholder="e.g. Heist, 90s Bollywood, Cozy rainy evening">
    <div class="qopts">${["Heist", "Feel-good", "Like Midnight in Paris", "Underrated gems", "Based on a true story"].map((x) => `<button data-x="${esc(x)}">${esc(x)}</button>`).join("")}</div>
    <button class="btn btn-red" id="cm-add">Add &amp; find picks</button>`);
  $("sheet-body").querySelectorAll("[data-x]").forEach((b) => b.onclick = () => { $("cm-label").value = b.dataset.x; });
  setTimeout(() => $("cm-label").focus(), 50);
  $("cm-add").onclick = async () => {
    const label = $("cm-label").value.trim(); if (!label) return;
    closeSheet();
    const data = await createCategory(label);
    if (data) toast(`Finding picks for "${label}"…`);
  };
}
async function createCategory(label, select = true) {
  const { data, error } = await sb.from("room_moods").insert({ room_id: S.room.id, label: label.slice(0, 40) }).select(MOOD_COLS).single();
  if (error) { toast(friendly(error)); return null; }
  labelCategory(data.id);
  S.customMoods.unshift(data);
  if (S.customMoods.length > 5) { const old = S.customMoods.pop(); sb.from("room_moods").delete().eq("id", old.id).then(() => {}); }
  renderMoodChips(); if (select) selectMood("c:" + data.id);
  return data;
}
async function deleteCategory(id) {
  await sb.from("room_moods").delete().eq("id", id);
  S.customMoods = S.customMoods.filter((x) => x.id !== id);
  S.mood = togglePartOff(S.mood, "c:" + id); S.tonightMood = togglePartOff(S.tonightMood, "c:" + id);
  renderMoodChips(); loadDeck();
}
function removeCustomMood(id) {
  const m = S.customMoods.find((x) => x.id === id); if (!m) return;
  buzz("light");
  openSheet(`<h3>Remove 🏷 ${esc(m.label)}?</h3><div class="muted small">It's removed for everyone in the room.</div>
    <button class="btn btn-red" id="cm-del">Remove</button><button class="btn btn-ghost" id="cm-keep">Keep</button>`);
  $("cm-keep").onclick = closeSheet;
  $("cm-del").onclick = async () => {
    await sb.from("room_moods").delete().eq("id", id);
    S.customMoods = S.customMoods.filter((x) => x.id !== id);
    closeSheet(); S.mood = togglePartOff(S.mood, "c:" + id); S.tonightMood = togglePartOff(S.tonightMood, "c:" + id); renderMoodChips(); loadDeck();
  };
}
$("media-seg").querySelectorAll("button").forEach((b) => b.onclick = () => {
  if (S.media === b.dataset.media) return;
  closeSimilar();
  $("media-seg").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  buzz("select");
  startDeckSwitch(b.dataset.media === "tv" ? 1 : -1, b.dataset.media === "tv" ? "📺 Series" : "🎬 Films");
  hideRewind($("btn-undo")); S.media = b.dataset.media; S.refilling = false; loadDeck(); renderMatches(); renderLibrary();
  if (SR.q) runSearch(SR.q); else if (!$("tab-search").classList.contains("hidden")) searchStart();
});

// initial: don't wait for the sign-in check (it can be a network round trip to refresh the token); the saved screen
// (instantPaint, at the end of this file) shows at once, and onAuthStateChange boots or shows the login when it answers
sb.auth.getSession().then(({ data: { session } }) => { if (!session) show("login"); }).catch(() => {});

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

// ---------- Tonight picker ----------
function tonightPool() {
  const x = tiers(), only = (a) => a.filter((m) => m.t.media_type === S.media);
  let pool = [...only(x.perfect), ...only(x.good)];
  if (!pool.length) pool = only(x.vote);
  const recent = recentGenres();
  // variety: lightly push down genres watched this week
  return pool.map((m) => ({ ...m, s: m.score - 0.15 * (m.t.genres || []).reduce((a, g) => a + (recent[g] || 0), 0) }));
}


// both buttons use the moods picked on the Matches page
$("btn-decide").onclick = () => {
  const all = tonightPool();
  if (!all.length) return toast("No matches yet — keep swiping!");
  const pool = all.filter((m) => fitsMood(m.t, S.tonightMood));
  if (!pool.length) return toast(`Nothing you agree on fits ${moodLabel(S.tonightMood)} yet`);
  decideForUs(pool);
};
$("btn-tonight").onclick = () => {
  const all = tonightPool();
  if (!all.length) return toast("No matches yet — keep swiping!");
  const pool = all.filter((m) => fitsMood(m.t, S.tonightMood));
  const plural = S.media === "movie" && pool.length !== 1 ? "s" : "";
  openSheet(`<h3>Pick for tonight</h3>
    <div class="muted small">${pool.length} ${S.media === "movie" ? "film" : "series"}${plural} you agree on${S.tonightMood !== "any" ? ` · <b>${esc(moodLabel(S.tonightMood))}</b>` : ""}</div>
    ${pool.length ? "" : `<div class="muted small">Nothing agreed here yet. <button class="btn btn-dark sm" id="pk-swipe-mood">Swipe ${moodKinds(S.tonightMood).length > 1 ? "these moods" : "this mood"}</button></div>`}
    <div class="pick-modes">
      <button class="btn btn-red" data-m="decide">🤖 Just decide for us<small>AI weighs everyone's votes, the mood and your notes, and picks one</small></button>
      <button class="btn btn-dark" data-m="best">⭐ Best fit<small>Top of your shared list — tap Next if you're not feeling it</small></button>
      <button class="btn btn-dark" data-m="random">🎲 Random spin<small>Let fate decide</small></button>
      <button class="btn btn-dark" data-m="duel" ${pool.length < 2 ? "disabled" : ""}>⚔️ Showdown<small>Two at a time — tap the one you'd rather watch, till one is left</small></button>
    </div>`);
  const sm = $("pk-swipe-mood");
  if (sm) sm.onclick = () => { closeSheet(); showTab("swipe"); selectMood(S.tonightMood); };
  if (!pool.length) $("sheet-body").querySelectorAll("[data-m]").forEach((b) => (b.disabled = true));
  $("sheet-body").querySelectorAll("[data-m]").forEach((b) => b.onclick = () => {
    const m = b.dataset.m;
    if (m === "decide") decideForUs(pool);
    if (m === "best") bestFit(pool.sort((a, b) => b.s - a.s), 0);
    if (m === "random") spin(pool);
    if (m === "duel") duel(pool.sort(() => Math.random() - 0.5).slice(0, 8));
  });
};

function pickResult(t, extra = "") {
  const prov = t.providers?.stream?.length ? `Stream on ${t.providers.stream.join(", ")}` : t.providers?.rent?.length ? `Rent on ${t.providers.rent.join(", ")}` : "";
  const sig = S.members.map((m) => { const s = swipeOf(m.id, t.id); return `${esc(nameOf(m.id))} ${s ? (s.status === "watched" ? (SEEN[verdictOf(s)] || G.UNRATED).icon : { want: "♥", maybe: "?", no: "✕" }[s.status]) : "–"}`; }).join(" · ");
  return `<div class="pick-hero">${t.backdrop_path ? `<div class="pick-bd" style="background-image:url(${backdrop(t.backdrop_path)})"></div>` : ""}<div class="muted small">Tonight's pick</div><img src="${poster(t.poster_path, "w342")}"><h3>${esc(t.title)} <span class="muted">${t.year || ""}</span></h3>
    <div class="why">${t.rating ? "★ " + t.rating + " · " : ""}${esc((t.genres || []).slice(0, 3).join(", "))}</div><div class="why">${sig}</div>
    ${prov ? `<div class="why">${esc(prov)}</div>` : ""}</div>${extra}
    <button class="btn btn-red" id="pk-watched">✅ We watched it</button>`;
}
function bindWatched(t) { $("pk-watched").onclick = () => markWatchedTogether(t); }

// "Just decide for us": the Gemini Decisions API picks one of the agreed titles; if it can't be reached, Best fit takes over
async function decideForUs(pool) {
  if (pool.length === 1) { openSheet(pickResult(pool[0].t)); return bindWatched(pool[0].t); }
  openSheet(`<div class="pick-hero"><div class="muted small">Weighing it up…</div><div class="u-orb thinking" style="margin:24px auto"></div></div>`);
  const r = await fn({ action: "decide", room_id: S.room.id, ids: pool.map((m) => m.t.id), mood: S.tonightMood === "any" ? "" : moodLabel(S.tonightMood) }, "extras").catch((e) => ({ error: e.message }));
  const t = r?.choice && S.titles.get(r.choice);
  if (!t) { toast("Couldn't reach the decider — here's the best fit instead"); return bestFit(pool.sort((a, b) => b.s - a.s), 0); }
  const sure = r.confidence == null ? "" : r.confidence >= 0.7 ? "Pretty sure about this one" : r.confidence >= 0.4 ? "A good bet" : "A close call";
  const runner = Object.entries(r.probabilities || {}).filter(([id]) => id !== t.id).sort((a, b) => b[1] - a[1])[0];
  const rt = runner && S.titles.get(runner[0]);
  openSheet(pickResult(t, `<div class="muted small" style="text-align:center">🤖 ${sure}${rt ? ` · runner-up: ${esc(rt.title)}` : ""}</div>
    <div class="opts"><button class="btn btn-dark" id="pk-again">Ask again</button><button class="btn btn-dark" id="pk-back">Back</button></div>`));
  bindWatched(t);
  const rest = pool.filter((m) => m.t.id !== t.id);
  $("pk-again").onclick = () => decideForUs(rest.length > 1 ? rest : pool);
  $("pk-back").onclick = () => $("btn-tonight").onclick();
}

// ---------- sound: match jingle (sound.js loads only when first needed) ----------
const SOUND_V = Date.now();
const sound = () => import("./sound.js?v=" + SOUND_V);
$("snd-jingle").checked = store.get("jingle") !== "0";
$("snd-jingle").onchange = (e) => { store.set("jingle", e.target.checked ? "1" : "0"); if (e.target.checked) sound().then((m) => m.jingle()); };

function bestFit(list, i) {
  const t = list[i].t;
  openSheet(pickResult(t, `<div class="opts"><button class="btn btn-dark" id="pk-next" ${i + 1 >= list.length ? "disabled" : ""}>Next ›</button><button class="btn btn-dark" id="pk-back">Back</button></div>`));
  bindWatched(t);
  $("pk-next").onclick = () => bestFit(list, i + 1);
  $("pk-back").onclick = () => $("btn-tonight").onclick();
}

function spin(pool) {
  openSheet(`<div class="pick-hero"><div class="muted small">Spinning…</div><img id="spin-img"><h3 id="spin-name"></h3></div>`);
  let n = 0, delay = 60; const total = 18 + Math.floor(Math.random() * pool.length);
  const step = () => {
    const t = pool[n % pool.length].t; $("spin-img").src = poster(t.poster_path, "w342"); $("spin-name").textContent = t.title;
    if (++n >= total) { setTimeout(() => { openSheet(pickResult(t, `<button class="btn btn-dark" id="pk-again">Spin again</button>`)); bindWatched(t); $("pk-again").onclick = () => spin(pool); buzz("confirm"); }, 400); return; }
    delay *= 1.12; setTimeout(step, delay);
  };
  step();
}

function duel(contenders, round = 1) {
  if (contenders.length === 1) { const t = contenders[0].t; openSheet(pickResult(t, `<button class="btn btn-dark" id="pk-again">New showdown</button>`)); bindWatched(t); $("pk-again").onclick = () => duel(tonightPool().filter((m) => fitsMood(m.t, S.tonightMood)).sort(() => Math.random() - 0.5).slice(0, 8)); return; }
  const winners = []; let i = 0;
  const next = () => {
    if (i >= contenders.length) return duel(winners, round + 1);
    if (i + 1 >= contenders.length) { winners.push(contenders[i]); i++; return next(); } // bye
    const a = contenders[i], b = contenders[i + 1];
    openSheet(`<div class="duel-round">Round ${round} · which would you rather watch?</div><div class="duel">
      <button data-w="0"><img src="${poster(a.t.poster_path, "w342")}">${esc(a.t.title)}</button>
      <button data-w="1"><img src="${poster(b.t.poster_path, "w342")}">${esc(b.t.title)}</button></div>`);
    $("sheet-body").querySelectorAll("[data-w]").forEach((btn) => btn.onclick = () => { winners.push(btn.dataset.w === "0" ? a : b); i += 2; next(); });
  };
  next();
}

async function markWatchedTogether(t) {
  closeSheet();
  await saveSwipe(t, "watched", null, { together: true, unrated: true });
  askLiked(t);
  renderMatches();
}

// ---------- reviews: someone marked a match as watched → everyone else is asked, gently, on the Matches tab ----------
// Yes, together → 👍/👎.  Not yet → nothing changes (normal rules).  Later → asked once more the next day, then dropped.
async function pendingRatings() {
  const { data } = await sb.from("room_watched").select(`title_id, marked_by, watched_at, titles(${TCOLS})`).eq("room_id", S.room.id).neq("marked_by", S.user.id).order("watched_at", { ascending: false }).limit(20);
  const st = JSON.parse(store.get("rev-" + S.user.id) || "{}");
  S.reviews = (data || []).filter((r) => {
    const mine = S.swipes.get(r.title_id), s = st[r.title_id];
    if (SEEN[verdictOf(mine)]) return false;
    if (s?.done) return false;
    if (s?.later && (s.later >= 2 || Date.now() - s.at < 864e5)) return false;
    return daysAgo(r.watched_at) < 30;
  });
  for (const r of S.reviews) if (r.titles) S.titles.set(r.title_id, r.titles);
  updateBadge();
  if (!$("tab-matches").classList.contains("hidden")) renderReviews();
}
// tapped "Watched it?" notification: put that title's question on top of the Matches tab (even if "Later" was picked)
async function focusReview(titleId) {
  const st = JSON.parse(store.get("rev-" + S.user.id) || "{}");
  if (st[titleId]?.later) { delete st[titleId]; store.set("rev-" + S.user.id, JSON.stringify(st)); }
  await pendingRatings();
  const i = (S.reviews || []).findIndex((r) => r.title_id === titleId);
  if (i > 0) S.reviews.unshift(...S.reviews.splice(i, 1));
  showTab("matches");
  if (i < 0) { const mine = S.swipes.get(titleId); if (SEEN[verdictOf(mine)]) toast(`You've already rated this one: ${seenLabel(verdictOf(mine))}`); }
  requestAnimationFrame(() => $("review-box").scrollIntoView({ behavior: "smooth", block: "start" }));
}
function renderReviews() {
  const r = (S.reviews || [])[0], box = $("review-box");
  if (!r?.titles) return (box.innerHTML = "");
  const t = r.titles, mine = S.swipes.get(t.id), rateOnly = mine?.status === "watched";
  box.innerHTML = `<div class="review"><img src="${poster(t.poster_path, "w185")}"><div>
    <div class="small muted">${esc(nameOf(r.marked_by))} marked <b>${esc(t.title)}</b> as watched 🍿</div>
    <div class="q">${rateOnly ? "How did you find it?" : "Did you watch it together?"}</div>
    <div class="opts">${rateOnly
      ? seenBtns("btn btn-dark sm", "data-r")
      : `<button class="btn btn-red sm" data-r="yes">Yes, together</button><button class="btn btn-dark sm" data-r="no">Not yet</button><button class="btn btn-ghost sm" data-r="later">Later</button>`}</div>
    </div></div>`;
  box.querySelectorAll("[data-r]").forEach((b) => b.onclick = async () => {
    const st = JSON.parse(store.get("rev-" + S.user.id) || "{}"), v = b.dataset.r;
    if (v === "later") st[t.id] = { later: (st[t.id]?.later || 0) + 1, at: Date.now() };
    else st[t.id] = { done: 1 };
    store.set("rev-" + S.user.id, JSON.stringify(st));
    S.reviews = S.reviews.filter((x) => x.title_id !== t.id);
    if (v === "yes") { sb.from("room_watched").update({ together: true }).eq("room_id", S.room.id).eq("title_id", t.id).then(({ error }) => error && console.warn("together", error.message)); await saveSwipe(t, "watched", null, { review: true, unrated: true }); S.reviews.unshift(r); st[t.id] = {}; store.set("rev-" + S.user.id, JSON.stringify(st)); }
    if (SEEN[v]) await saveSwipe(t, "watched", SEEN[v].liked);
    renderMatches();
  });
}

// ---------- no Google "Touch to Search" panel when a tap lands on a card's words (Dec 19 2026) ----------
// Chrome on Android opens it for a tap on plain text unless the page answers the click. Our taps are handled on
// pointerup (cards, tiles), so the click itself went unanswered. Answering every click (preventDefault, after the
// element's own handlers ran) tells Chrome the app used the tap. Links, forms, labels and fields keep their defaults.
document.addEventListener("click", (e) => {
  if (!e.defaultPrevented && e.target instanceof Element && !e.target.closest("a, label, input, textarea, select, form, summary, [contenteditable]")) e.preventDefault();
});

// ---------- back button: one history step per open layer, the way Android apps keep a back stack ----------
// Each thing that opens on top (another tab, a room page, More like this, an open card, Usher, the title viewer,
// a sheet, the match pop-up) gets its own history step, added right after the tap that opened it. Back removes one
// step and we close the top layer. We never add a step in answer to back: Chrome skips steps a page adds without a
// fresh tap, and once one is skipped it skips them all, so the next back closed the app (Dec 19 2026).
// Steps freed by closing something on screen are kept and reused by the next thing opened; only when everything is
// closed do we fold them away, so back from the swipe screen still leaves the app in one press.
(function backNav() {
  const vis = (id) => !$(id).classList.contains("hidden");
  const asked = new Set();                       // layers we've already asked to close (they may still be animating out)
  function layers() {                            // bottom to top
    const L = [], add = (node, close) => L.push({ node, close });
    if (vis("main")) {
      if (!vis("tab-swipe")) add($("tab-swipe"), () => showTab("swipe"));
      if (vis("tab-room") && RP.page) add($("rp-p-" + RP.page), () => rpBack());
      if (vis("tab-swipe") && vis("sim")) add($("sim"), () => closeSimilar());
    }
    if (vis("setup") && S.room) add($("setup"), () => show("main"));
    const dc = document.querySelector("#deck .card.opened, #simdeck .card.opened");
    if (dc) add(dc, () => gbClose(dc));
    if (vis("usher")) add($("usher"), () => closeUsher());
    if (vis("tv") && !TV.closing) {
      add($("tv"), () => closeViewer());
      const tc = $("tv").querySelector(".card.opened");
      if (tc) add(tc, () => gbClose(tc));
    }
    if (vis("sheet")) add($("sheet"), () => closeSheet());
    if (vis("match-pop")) add($("match-pop"), () => $("match-pop").classList.add("hidden"));
    for (const n of asked) if (!L.some((l) => l.node === n)) asked.delete(n);   // gone now: forget it, so it can open again
    return L.filter((l) => !asked.has(l.node));
  }
  let depth = history.state?.msDepth || 0, ignore = 0, tapAt = 0;
  // only a tap since the last back may add a step (that's what Chrome counts)
  for (const ev of ["pointerdown", "pointerup", "touchend", "mousedown", "keydown", "click"])
    addEventListener(ev, (e) => { if (e.isTrusted) tapAt = performance.now(); }, true);
  const canAdd = () => tapAt && performance.now() - tapAt < 4500 && (navigator.userActivation ? navigator.userActivation.isActive : true);
  function sync() {
    const n = layers().length;
    if (n > depth && canAdd()) { while (depth < n) history.pushState({ msDepth: ++depth }, ""); }
    else if (n === 0 && depth > 0) { ignore++; history.go(-depth); depth = 0; }
  }
  function closeTop() { const L = layers(), top = L[L.length - 1]; if (!top) return; asked.add(top.node); top.close(); }
  addEventListener("popstate", (e) => {
    const to = e.state?.msDepth || 0;
    if (ignore) { ignore--; depth = to; return; }
    tapAt = 0;
    const n = layers().length;
    if (n > to) { for (let i = n; i > to; i--) closeTop(); }  // back one step = close one layer
    else closeTop();                                          // spare steps left from an on-screen close
    depth = to; schedule();
  });
  let queued = false;
  const schedule = () => { if (!queued) { queued = true; setTimeout(() => { queued = false; sync(); }, 0); } };
  const obs = new MutationObserver(schedule);
  for (const id of ["sheet", "match-pop", "usher", "login", "setup", "main", "tab-swipe", "tab-matches", "tab-search", "tab-library", "tab-room", "sim"])
    obs.observe($(id), { attributes: true, attributeFilter: ["class"] });
  obs.observe($("tab-room"), { attributes: true, attributeFilter: ["class"], subtree: true });
  obs.observe($("tv"), { attributes: true, attributeFilter: ["class"], subtree: true });
  for (const id of ["deck", "simdeck"]) if ($(id)) obs.observe($(id), { attributes: true, attributeFilter: ["class"], subtree: true });
})();


// ---------- Today's 5: a small daily set of titles someone else in the room liked, for you to weigh in on ----------
// (Hinge-style: a few chosen cards a day rather than a pile; no notifications, and their vote stays hidden.)
function dayKey() { return new Date().toLocaleDateString("en-CA"); } // YYYY-MM-DD in local time (a declaration, so it works before this line runs)
function todaySet() {
  const k = `today5-${S.user.id}-${S.room.id}-${S.media}`;
  const saved = JSON.parse(store.get(k) || "null");
  return { k, saved: saved?.day === dayKey() ? saved.ids : null };
}
function placeToday(sc, pinned) {
  const { k, saved } = todaySet();
  let ids = saved;
  if (!ids) {
    // others said want/maybe, you haven't swiped it; prefer the ones the app is least sure about for you
    const cands = S.deck.filter((t) => !t.back && !S.swipes.has(t.id) && (S.others.get(t.id) || []).some((o) => o.user_id !== S.user.id && (o.status === "want" || o.status === "maybe")));
    if (!cands.length) return;
    const xs = cands.map((t) => sc.get(t.id)).sort((a, b) => a - b), mid = xs[Math.floor(xs.length / 2)];
    const wanted = (t) => (S.others.get(t.id) || []).some((o) => o.status === "want") ? 0.3 : 0;
    ids = cands.sort((a, b) => (Math.abs(sc.get(a.id) - mid) - wanted(a)) - (Math.abs(sc.get(b.id) - mid) - wanted(b))).slice(0, 5).map((t) => t.id);
    store.set(k, JSON.stringify({ day: dayKey(), ids }));
  }
  const today = ids.map((id) => S.deck.find((t) => t.id === id && !S.swipes.has(id))).filter(Boolean);
  if (!today.length) return;
  for (const t of today) { t.today = `${ids.indexOf(t.id) + 1} of ${ids.length}`; S.deck.splice(S.deck.indexOf(t), 1); }
  // spread them through the first dozen cards, never in front of the card being read
  today.forEach((t, i) => S.deck.splice(Math.min(S.deck.length, pinned + 1 + i * 3), 0, t));
}

// ---------- one taste question a day: "Aakash has been loving films like A, B and C. Good for a movie night?" ----------
var tasteQBusy = false;
async function prepareTasteQ() {
  if (tasteQBusy || S.tasteQ || store.get(`tasteQ-${S.user.id}`) === dayKey() || S.members.length < 2) return;
  tasteQBusy = true;
  try {
    const mine = S.prefs.get(S.user.id) || {};
    const others = S.members.filter((m) => m.id !== S.user.id).sort(() => Math.random() - 0.5);
    for (const m of others) {
      const loves = [...S.others.values()].flat().filter((o) => o.user_id === m.id && (o.status === "want" || (o.status === "watched" && o.liked === true)))
        .map((o) => S.titles.get(o.title_id) || o.titles).filter((t) => t?.media_type === S.media && t.poster_path);
      if (loves.length < 6) continue;
      const lovedIds = new Set(loves.map((t) => t.id));
      for (const seed of loves.sort(() => Math.random() - 0.5).slice(0, 4)) {
        if (mine["taste:" + seed.id] || S.swipes.get(seed.id)?.status === "no") continue; // already swiped it is fine: the question is about the kind of film, so the heavier swiper gets one too
        const { data } = await sb.rpc("similar_titles", { tid: seed.id, n: 30 });
        const near = (data || []).filter((t) => lovedIds.has(t.id) && t.id !== seed.id).slice(0, 2);
        if (near.length < 2) continue;
        S.tasteQ = { owner: m.id, seed, near };
        return;
      }
    }
  } catch (e) { console.warn("taste question", e.message); } finally { tasteQBusy = false; }
}
function maybeTasteQ() {
  if (!S.tasteQ || S.qTop || catMode() || S.session.sinceQ < 10 || store.get(`tasteQ-${S.user.id}`) === dayKey()) return false;
  store.set(`tasteQ-${S.user.id}`, dayKey()); S.session.sinceQ = 0;
  S.qTop = { qcard: "taste", id: "q:taste", taste: S.tasteQ }; S.tasteQ = null;
  S.deck.unshift(S.qTop);
  return true;
}

// ---------- question cards: scheduling, answering, skipping ----------
const QLADDER = [0, 3, 7, 30]; // days until a skipped question returns (0 = next session)
function dueQuestion() {
  const mine = S.prefs.get(S.user.id) || {}, now = Date.now();
  for (const q of QUESTIONS) {
    if (S.session.asked.has(q.key)) continue;
    const r = mine[q.key];
    if (!r || !r.next_ask_at || new Date(r.next_ask_at).getTime() <= now) return q;
  }
  return null;
}
function maybeQuestion() {
  if (S.qTop || catMode() || S.session.sinceQ < 10) return;
  if (S.session.qShown >= 2) return maybeTasteQ();
  const calibLeft = S.deck.some((t) => t.source === "calibration");
  if (calibLeft && S.swipes.size < 10) return;
  const q = dueQuestion(); if (!q) return maybeTasteQ();
  S.session.asked.add(q.key); S.session.qShown++; S.session.sinceQ = 0;
  S.qTop = { qcard: q.key, id: "q:" + q.key };
  S.deck.unshift(S.qTop);
}
var TASTE_OPTS = [["yes", "Yes, count me in"], ["some", "Sometimes"], ["no", "Not my thing"]];
function qcardHTML(t) {
  if (t.qcard === "taste") {
    const { owner, seed, near } = t.taste, kind = S.media === "movie" ? "films" : "series";
    const names = [seed, ...near].map((x) => `<b>${esc(x.title)}</b>`);
    return `<div class="qicon">🍿</div>
    <div class="qsub">Quick question · once a day at most</div>
    <div class="qtitle">${esc(nameOf(owner))} has been loving ${kind} like ${names[0]}, ${names[1]} and ${names[2]}. Good for a movie night?</div>
    <div class="qopts">${TASTE_OPTS.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join("")}</div>
    <div class="qsub">Swipe away to skip</div>`;
  }
  const q = QUESTIONS.find((x) => x.key === t.qcard);
  const prev = ans(S.user.id, q.key) || [];
  const refresh = prev.length > 0;
  return `<div class="qicon">${q.icon}</div>
    <div class="qsub">${refresh ? "Still true? Your answer from before is ticked" : "Quick question · helps us pick better"}</div>
    <div class="qtitle">${esc(q.q)}</div>
    <div class="qopts">${q.opts.map(([v, l]) => `<button data-v="${esc(v)}" class="${prev.includes(v) ? "on" : ""}">${esc(l)}</button>`).join("")}</div>
    <button class="btn btn-red qdone">${refresh ? "Yes, still true" : "Done"}</button>
    <div class="qsub">${q.multi ? "Pick any · " : ""}Swipe away to skip for now</div>`;
}
function bindQcard(el, t) {
  if (t.qcard === "taste") {
    el.querySelectorAll(".qopts button").forEach((b) => b.onclick = async () => {
      S.qTop = null; S.deck.shift(); renderDeck();
      await savePref("taste:" + t.taste.seed.id, { answer: [b.dataset.v], answered_at: new Date().toISOString(), skips: 0, next_ask_at: null });
      toast(b.dataset.v === "no" ? "Got it, fewer of those for you 👍" : "Thanks, noted 👍");
    });
    return;
  }
  const q = QUESTIONS.find((x) => x.key === t.qcard);
  const btns = [...el.querySelectorAll(".qopts button")], done = el.querySelector(".qdone");
  const sync = () => { done.textContent = btns.some((b) => b.classList.contains("on")) ? (ans(S.user.id, q.key) ? "Save" : "Done") : "Done"; };
  btns.forEach((b) => b.onclick = () => {
    if (!q.multi) btns.forEach((x) => x !== b && x.classList.remove("on"));
    b.classList.toggle("on"); sync();
  });
  done.onclick = async () => {
    const vals = btns.filter((b) => b.classList.contains("on")).map((b) => b.dataset.v);
    S.qTop = null; S.deck.shift(); renderDeck();
    if (!vals.length) return skipQuestion(q.key);
    await answerQuestion(q.key, vals); toast("Thanks — noted 👍");
  };
}
async function savePref(key, patch) {
  const mine = S.prefs.get(S.user.id) || S.prefs.set(S.user.id, {}).get(S.user.id);
  const row = { ...(mine[key] || {}), ...patch, user_id: S.user.id, key };
  mine[key] = row; tasteCache.clear();
  const { error } = await sb.from("user_prefs").upsert({ user_id: S.user.id, key, answer: row.answer ?? null, answered_at: row.answered_at ?? null, skips: row.skips ?? 0, next_ask_at: row.next_ask_at ?? null });
  if (error) toast("Couldn't save. " + friendly(error));
  renderPeople();
}
const inDays = (d) => new Date(Date.now() + d * 864e5).toISOString();
async function answerQuestion(key, vals) {
  await savePref(key, { answer: vals, answered_at: new Date().toISOString(), skips: 0, next_ask_at: inDays(60) });
}
async function skipQuestion(key) {
  const r = S.prefs.get(S.user.id)?.[key];
  if (r?.answer) return savePref(key, { next_ask_at: inDays(14) }); // skipped a "still true?" check: keep answer, ask again later
  const skips = (r?.skips || 0) + 1;
  await savePref(key, { skips, next_ask_at: inDays(QLADDER[Math.min(skips, QLADDER.length) - 1]) });
}

// ---------- Room tab: each person + what we've learned ----------
function prefSummary(uid) {
  const out = [];
  for (const q of QUESTIONS) {
    const a = ans(uid, q.key); if (!a?.length) continue;
    out.push(`${q.icon} ${a.map((v) => q.opts.find((o) => o[0] === v)?.[1] || v).join(", ")}`);
  }
  return out;
}
function renderPeople() {
  if (!$("people-prefs")) return;
  $("people-prefs").innerHTML = S.members.map((m) => {
    const lines = prefSummary(m.id);
    return `<div class="person"><b>${esc(m.name)}${m.id === S.user.id ? " (you)" : ""}</b>
      ${lines.length ? lines.map((l) => `<div>${esc(l)}</div>`).join("") : `<div class="muted">No answers yet</div>`}
      ${m.note ? `<div>📝 ${esc(m.note)}</div>` : ""}
      ${m.id === S.user.id ? `<button class="btn btn-dark sm" id="btn-edit-prefs" style="align-self:flex-start">Edit mine</button>` : ""}</div>`;
  }).join("");
  const b = $("btn-edit-prefs"); if (b) b.onclick = editPrefs;
}
// (Dec 16 2026) shown on the Room tab's "Your preferences" page when box is given, else in a sheet as before
function editPrefs(box) {
  const inPage = box instanceof Element;
  const me = S.members.find((m) => m.id === S.user.id);
  const html = `${inPage ? "" : `<h3>Your preferences</h3><div class="muted small">Used in every room you're in.</div>`}
    ${QUESTIONS.map((q) => { const a = ans(S.user.id, q.key) || []; return `<div class="pref-group" data-k="${q.key}" data-multi="${q.multi ? 1 : 0}"><b>${q.icon} ${esc(q.q)}</b><div class="qopts">${q.opts.map(([v, l]) => `<button data-v="${esc(v)}" class="${a.includes(v) ? "on" : ""}">${esc(l)}</button>`).join("")}</div></div>`; }).join("")}
    <b>📝 Anything else, in your words</b>
    <textarea id="my-note" class="input" rows="2" placeholder="e.g. nothing too scary, love a good twist">${esc(me?.note || "")}</textarea>
    <button class="btn btn-red" id="prefs-save">Save</button>`;
  if (inPage) box.innerHTML = `<div class="rp-group rp-pad rp-prefs">${html}</div>`; else openSheet(html);
  const root = inPage ? box : $("sheet-body");
  root.querySelectorAll(".pref-group").forEach((g) => {
    const btns = [...g.querySelectorAll("button")];
    btns.forEach((b) => b.onclick = () => { if (g.dataset.multi === "0") btns.forEach((x) => x !== b && x.classList.remove("on")); b.classList.toggle("on"); });
  });
  $("prefs-save").onclick = async () => {
    for (const g of root.querySelectorAll(".pref-group")) {
      const vals = [...g.querySelectorAll("button.on")].map((b) => b.dataset.v), key = g.dataset.k;
      const had = ans(S.user.id, key);
      if (vals.length) { if (JSON.stringify(vals) !== JSON.stringify(had)) await answerQuestion(key, vals); }
      else if (had) await savePref(key, { answer: null, answered_at: null, skips: 0, next_ask_at: null });
    }
    const note = $("my-note").value.trim() || null;
    await sb.from("profiles").update({ note }).eq("id", S.user.id);
    if (me) me.note = note;
    if (inPage) rpBack(); else closeSheet();
    renderPeople(); renderRoomPage(); toast("Saved", 2200, true); loadDeck();
  };
}
// ---------- What we've learned: topics per person (Instagram "Your Algorithm" pattern: a one-line summary, then chips you can tune) ----------
// which of the room's topics a card belongs to (anyone's "more" chips first, then learned ones); at most two
function topicLabels(t) {
  const mine = S.members.flatMap((m) => Object.entries(chipsOf(m.id)).filter(([, v]) => v === "more").map(([k]) => k));
  const learned = S.members.flatMap((m) => learnedOf(m.id).slice(0, 6).map((x) => x.topic));
  return [...new Set([...mine, ...learned])].filter((k) => Topics.hasTopic(t, k)).slice(0, 2);
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function summaryText() {
  const tops = S.members.map((m) => ({ m, list: learnedOf(m.id).map((x) => x.topic) })).filter((p) => p.list.length);
  if (!tops.length) return "";
  const first = (m) => String(m.name || "").split(" ")[0];
  // shared = in everyone's top list
  const shared = tops.length > 1 ? tops[0].list.filter((k) => tops.every((p) => p.list.includes(k))).slice(0, 3) : [];
  const lines = [];
  if (tops.length === 1) lines.push(`Lately ${tops[0].m.id === S.user.id ? "you've" : first(tops[0].m) + " has"} been into ${Topics.listText(tops[0].list.slice(0, 3))}.`);
  else {
    if (shared.length) lines.push(`Lately you've ${tops.length === 2 ? "both" : "all"} been into ${Topics.listText(shared)}.`);
    for (const p of tops) { const own = p.list.filter((k) => !shared.includes(k)).slice(0, 3); if (own.length) lines.push(`${first(p.m)} leans toward ${Topics.listText(own)}.`); }
  }
  return lines.join(" ");
}
function renderLearned() {
  const r = S.room; if (!r || !$("learned")) return;
  const sum = summaryText();
  $("learned").innerHTML = (sum ? `<div class="learned-sum">${esc(sum)}</div>` : `<div class="muted small">Swipe a bit and what you've each been into shows up here.</div>`)
    + S.members.map((m) => {
      const me = m.id === S.user.id, chips = chipsOf(m.id), learned = learnedOf(m.id).map((x) => x.topic);
      const all = [...new Set([...Object.keys(chips).filter((k) => chips[k] === "more"), ...learned, ...Object.keys(chips).filter((k) => chips[k] === "less")])];
      if (!all.length && !me) return "";
      return `<div class="topic-person"><b>${esc(m.name)}${me ? " (you)" : ""}</b><div class="topic-chips">${all.map((k) => {
        const v = chips[k] || "";
        return `<button class="tchip ${v}" ${me ? `data-topic="${esc(k)}"` : "disabled"}>${v === "more" ? "↑ " : v === "less" ? "↓ " : ""}${esc(cap(k))}</button>`;
      }).join("")}${me ? `<button class="tchip add" id="topic-add">＋ Add</button>` : ""}</div></div>`;
    }).join("")
    + `<div class="muted small">Tap your own topics: once for more, twice for less, again to reset. It's a gentle nudge — you'll still get surprises.</div>`;
  $("learned").querySelectorAll("[data-topic]").forEach((b) => b.onclick = () => {
    const k = b.dataset.topic, v = chipsOf(S.user.id)[k];
    setChip(k, v === "more" ? "less" : v === "less" ? null : "more");
  });
  const add = $("topic-add"); if (add) add.onclick = () => {
    openSheet(`<h3>Add a topic</h3><div class="muted small">Something you'd like a bit more of — a theme, a genre, a vibe. e.g. heist, time travel, cricket</div>
      <input id="topic-new" class="input" maxlength="28" placeholder="Topic"><button class="btn btn-red" id="topic-save">Add</button>`);
    $("topic-new").focus();
    $("topic-save").onclick = () => { const k = Topics.topicName($("topic-new").value); if (k.length >= 3) setChip(k, "more"); closeSheet(); };
  };
  $("learned-when").textContent = "Updates as you swipe";
}
async function setChip(topic, v) {
  await savePref("topic:" + topic, { answer: v ? [v] : null, answered_at: v ? new Date().toISOString() : null });
  topicCache.clear(); renderLearned(); loadDeck();
}
// keep the room's one-line summary on the server too: Usher, "decide for us" and custom-mood picks read it as a soft hint
async function maybeLearn() {
  if (!S.room) return;
  const total = S.swipes.size + [...S.others.values()].reduce((a, x) => a + x.length, 0);
  renderLearned();
  if (total - (S.room.learned_swipes || 0) < 20 && S.room.learned_summary) return; // saved at most every 20 swipes
  const plain = summaryText();
  if (!plain || plain === S.room.learned_summary) return;
  const learned_at = new Date().toISOString();
  const { error } = await sb.from("rooms").update({ learned_summary: plain, learned_at, learned_swipes: total }).eq("id", S.room.id);
  if (!error) Object.assign(S.room, { learned_summary: plain, learned_at, learned_swipes: total });
}

// ---------- push notifications (service worker + web push) ----------
function b64ToBytes(b64) { // standard VAPID key conversion (base64url → Uint8Array)
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
let swReg = null;
async function initPush() {
  renderPushState();
  if (!pushSupported()) return;
  try { swReg = await navigator.serviceWorker.register("sw.js"); } catch (e) { console.warn("sw", e); return; }
  // already allowed → make sure this phone's subscription is saved (it can change over time)
  if (Notification.permission === "granted") subscribePush(false);
  else if (Notification.permission === "default" && S.members.length > 1 && !store.get("pushAsked")) {
    setTimeout(() => {
      if (!$("sheet").classList.contains("hidden")) return;
      store.set("pushAsked", "1");
      openSheet(`<h3>🔔 Get a ping?</h3><div class="ov">So you know when ${esc(S.members.filter((m) => m.id !== S.user.id).map((m) => m.name.split(" ")[0]).join(" or ") || "someone")} starts a Movie Night or picks tonight's film.</div>
        <button class="btn btn-red" id="push-yes">Turn on notifications</button><button class="btn btn-ghost" id="push-no">Not now</button>`);
      $("push-yes").onclick = () => { closeSheet(); subscribePush(true); };
      $("push-no").onclick = closeSheet;
    }, 4000);
  }
}
// a promise that gives up after ms (so a stuck browser/app call can't leave the button dead)
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
let pushBusy = false;
async function subscribePush(ask) {
  if (!pushSupported()) return toast(/iPhone|iPad/.test(navigator.userAgent) ? "On iPhone, add Movie Swipe to your Home Screen first" : "Notifications aren't supported here");
  if (pushBusy) return;
  pushBusy = true;
  const btn = $("btn-push");
  if (ask && btn) { btn.disabled = true; btn.textContent = "Asking…"; }
  try {
    if (ask && Notification.permission === "denied") throw new Error(inApk() ? "blocked — open Android Settings → Apps → Movie Swipe → Notifications and allow them" : "blocked — allow notifications for this site in your browser settings");
    if (ask && Notification.permission !== "granted") {
      // the Android app answers this via its own permission dialog; an old APK without that piece never answers
      const p = await withTimeout(Notification.requestPermission(), 45000, inApk() ? "no answer from the app — install the latest Movie Swipe APK, then try again" : "no answer from the browser");
      if (p !== "granted") throw new Error(p === "denied" ? "blocked — allow them in your settings" : "not allowed");
    }
    swReg = swReg || await navigator.serviceWorker.register("sw.js");
    await withTimeout(navigator.serviceWorker.ready, 15000, "service worker didn't start — reload and try again");
    const { publicKey } = await withTimeout(fn({ action: "vapid" }, "extras"), 15000, "server didn't answer");
    let sub = await swReg.pushManager.getSubscription();
    if (!sub) sub = await withTimeout(swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }), 20000, "push service didn't answer");
    const j = sub.toJSON();
    const { error } = await sb.from("push_subs").upsert({ endpoint: j.endpoint, user_id: S.user.id, keys: j.keys });
    if (error) throw error;
    if (ask) toast("🔔 Notifications on");
  } catch (e) { console.warn("push", e); if (ask) toast("Couldn't turn on notifications. " + friendly(e), 5000); }
  finally {
    pushBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = "Turn on notifications"; }
  }
  renderPushState();
}
// running inside the installed Android app (Trusted Web Activity)
const inApk = () => document.referrer.startsWith("android-app://") || store.get("inApk") === "1";
if (document.referrer.startsWith("android-app://")) store.set("inApk", "1");
{ // the app opens the site with ?apk=<build number>; remember it, then tidy the address
  const u = new URL(location.href), v = u.searchParams.get("apk");
  if (v) { store.set("inApk", "1"); store.set("apkVer", v); u.searchParams.delete("apk"); history.replaceState(history.state, "", u.pathname + u.search + u.hash); }
}

// ---------- Android app update pop-up ----------
// The GitHub Action names each release "Movie Swipe APK 1.0.<build>". If it's newer than this app, offer the update.
const APK_URL = "https://github.com/Aakash10867/movie-swipe/releases/download/apk-latest/MovieSwipe.apk";
// older apps can't update themselves: hand the APK link to the phone's real browser (Chrome),
// because inside the app window a download link just disappears
function oldAppDownload() {
  const ext = "intent://" + APK_URL.replace(/^https:\/\//, "") + "#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end";
  location.href = ext;
  setTimeout(() => openSheet(`<h3>⬇️ Downloading in your browser</h3><div class="ov">Chrome should open and download <b>MovieSwipe.apk</b>. When it's done, tap the file (or open it from Downloads) and choose <b>Update</b>.<br><br>Nothing happened? Copy this link into Chrome:</div>
    <input class="input" readonly value="${APK_URL}" onclick="this.select()">
    <button class="btn btn-red" id="apk-copy">Copy link</button><button class="btn btn-ghost" id="apk-close">Close</button>`), 800);
  setTimeout(() => {
    if (!$("apk-copy")) return;
    $("apk-copy").onclick = async () => { try { await navigator.clipboard.writeText(APK_URL); toast("Link copied — paste it in Chrome"); } catch { toast("Long-press the link to copy it"); } };
    $("apk-close").onclick = closeSheet;
  }, 900);
}
let apkChecked = false;
async function checkApkUpdate() {
  if (apkChecked || !inApk()) return;
  apkChecked = true;
  try {
    const r = await fetch("https://api.github.com/repos/Aakash10867/movie-swipe/releases/tags/apk-latest", { cache: "no-store" });
    if (!r.ok) return;
    const latest = +(((await r.json()).name || "").match(/1\.0\.(\d+)/)?.[1] || 0);
    const cur = +(store.get("apkVer") || 0); // 0 = an older app from before in-app updates
    if (!latest || latest <= cur || Date.now() < +(store.get("apkSkipUntil") || 0)) return;
    const show = () => {
      if (!$("sheet").classList.contains("hidden")) return setTimeout(show, 3000); // wait for any open sheet
      openSheet(`<h3>⬆️ Update Movie Swipe</h3><div class="ov">A new version of the app is ready${cur ? "" : " — after this one, updates install right from here"}.</div>
        <button class="btn btn-red" id="apk-yes">Update now</button><button class="btn btn-ghost" id="apk-no">Later</button>`);
      $("apk-yes").onclick = () => {
        closeSheet();
        if (cur) location.href = "intent://update#Intent;scheme=movieswipe;package=io.github.aakash10867.movieswipe;end";
        else oldAppDownload();
      };
      $("apk-no").onclick = () => { store.set("apkSkipUntil", String(Date.now() + 864e5)); closeSheet(); }; // ask again tomorrow
    };
    setTimeout(show, 2500);
  } catch (e) { console.warn("apk update", e); }
}
async function renderPushState() {
  if (!$("btn-push")) return;
  const on = pushSupported() && Notification.permission === "granted";
  $("btn-push").classList.toggle("hidden", on);
  $("push-state").textContent = on ? "🔔 On for this phone. You'll always get Movie Night and tonight's pick." : !pushSupported() ? (/iPhone|iPad/.test(navigator.userAgent) ? "On iPhone: add Movie Swipe to your Home Screen, then turn them on here." : "This browser doesn't support notifications.") : Notification.permission === "denied" ? "Blocked — allow notifications for this site in your browser settings." : "Get a ping when someone starts Movie Night or locks tonight's pick.";
  const { data } = await sb.from("profiles").select("notify").eq("id", S.user.id).maybeSingle();
  const n = data?.notify || {};
  $("nt-match").checked = !!n.match; $("nt-rate").checked = !!n.rate; $("nt-roundup").checked = !!n.roundup;
  renderRoomPage();
}
$("btn-push").onclick = () => subscribePush(true);
for (const k of ["match", "rate", "roundup"]) $("nt-" + k).onchange = async () => {
  const notify = { match: $("nt-match").checked, rate: $("nt-rate").checked, roundup: $("nt-roundup").checked };
  const { error } = await sb.from("profiles").update({ notify }).eq("id", S.user.id);
  if (error) toast(friendly(error));
  if ($("nt-" + k).checked && Notification.permission !== "granted") subscribePush(true);
};
// send a push to the rest of the room (the server checks who wants which kind)
function notify(type, title, body, url = "./") {
  if (!S.room || S.members.length < 2) return;
  fn({ action: "notify", room_id: S.room.id, type, title, body, url }, "extras").catch((e) => console.warn("notify", e.message));
}
// a tapped notification focuses the open app and goes to the right place
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (e.data?.type !== "open" || !S.user) return;
  openLink(new URL(e.data.url).searchParams).catch((err) => console.warn("open link", err));
});

// =====================================================================================================================
// ---------- Usher: the voice assistant (live conversation code copied from Nishpaksh: usher/talk.js) ----------
// =====================================================================================================================
const U = { talk: null, mode: null, lines: [], shown: [], short: new Set(), votes: new Map(),
  joiners: new Map(), proposal: null, beat: null, joinedHost: null, startedAt: 0, fillGen: 0 };
const shortId = (id) => (id.startsWith("tv:") ? "t" : "m") + id.split(":")[1];
// (Dec 15 2026, owner: "it shows the question but doesn't ask it out loud") a line Usher must say: checked and sent again
// if it isn't heard. busyWhile: the app is working, so the quiet clock waits (an older talk.js has neither: plain nudge)
// (Dec 15 2026, owner: "cut the AI talking out while narrowing; it's a click thing") once the wall is up, Usher says one
// line and goes quiet: questions are tapped or typed, the mic is off, and lines for the voice are dropped. It speaks
// again when the top 3 are offered and at the picks. uSayNow: the screen just changed, so it stops whatever Usher was
// saying first (a tap must never leave it talking about the page before).
const hushed = () => !!(U.quiet && U.fun && !U.final && !U.fun.open()?.offer);
const uSay = (text) => { const t = U.talk; if (!t || !text || hushed()) return; (t.say || t.nudge)(text); };
const uSayNow = (text) => { const t = U.talk; if (!t || !text || hushed()) return; (t.sayNow || t.say || t.nudge)(text); };
const uHush = () => U.talk?.hush?.();
const uSayAny = (text) => { const t = U.talk; if (t && text) (t.sayNow || t.say || t.nudge)(text); };   // they asked something: the quiet while questions show doesn't apply
// (Dec 16 2026, owner: don't turn the mic off) the mic stays as they set it (Mute / Unmute is always there); while the
// questions are on screen, silence is normal, so the talk doesn't ask "Still there?"
function applyMic() {
  const t = U.talk, h = U.mode === "find" ? true : hushed();   // Lost & Found: silence while they read or type is normal
  if (t && U.micTalk !== t) { U.micTalk = t; U.micSent = undefined; U.micScreen = undefined; }
  if (t && U.micSent !== U.muted) { U.micSent = U.muted; t.setMuted(U.muted); }
  if (t && U.micScreen !== h) { U.micScreen = h; t.setOnScreen?.(h); }
  const b = $("u-mute"); if (b) b.textContent = U.muted ? "🎙 Unmute" : "🔇 Mute";
}
async function busyWhile(p) { const t = U.talk; t?.hold?.(true); try { return await p; } finally { t?.hold?.(false); } }
const fromShort = (s) => { const m = String(s || "").trim().replace(/^\[|\]$/g, "").match(/^([mt])(\d+)$/i); return m ? `${m[1].toLowerCase() === "t" ? "tv" : "movie"}:${m[2]}` : null; };
const uShow = (id) => ["u-start", "u-live", "u-join"].forEach((x) => $(x).classList.toggle("hidden", x !== id));
// Usher's screen in three parts (Dec 15): a head that stays, a middle where only the posters scroll, and a dock near the thumb
// with the question and the buttons. index.html has them, but a phone may keep an older saved copy: build them here if missing.
function usherLayout() {
  const parts = {
    "u-live": [["#u-people", ".u-orb-wrap", "#u-count", "#u-brief"],
      ["#u-short-label", "#u-short", "#u-cards-label", "#u-cards", "#u-wall"], ["#u-q", ".u-controls"]],
    "u-join": [["#u-join-title", ".muted.small", "#j-count"],
      ["#j-short-label", "#j-short", "#j-cards", "#j-wall"], ["#j-q", ".row", "#j-leave"]],
  };
  for (const [id, groups] of Object.entries(parts)) {
    const box = $(id); if (!box) continue;
    ["u-head", "u-mid", "u-dock"].forEach((cls, i) => {
      let w = box.querySelector(":scope > ." + cls);
      if (!w) { w = document.createElement("div"); w.className = cls; }
      for (const sel of groups[i]) { const e = box.querySelector(sel); if (e && e.parentNode !== w && e !== w) w.appendChild(e); }
      box.appendChild(w);   // keeps the order head, middle, dock
    });
  }
  if ($("u-lock")) $("u-lock").textContent = "🔒 Lock in";
  if ($("u-brief")) $("u-brief").onclick = () => $("u-brief").classList.toggle("open");   // the wish shows on one line; tap for all of it
}
try { usherLayout(); } catch (e) { console.warn("usher layout:", e.message); }

// a faster start: the moment the panel opens (before a mode is tapped) wake the token function, make sure the intro
// recording exists (usher-intro makes it once) and fetch it, so the tap plays it at once while connecting happens behind it
const INTRO_BASE = `${SUPABASE_URL}/storage/v1/object/public/usher/`;
function warmUsher() {
  const lang = "en", clip = `${INTRO_BASE}intro2-Kore-${lang}.m4a`;   // Usher starts in English, then follows whatever language you speak
  fetch(`${SUPABASE_URL}/functions/v1/usher-token`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY }, body: JSON.stringify({ warm: 1 }) }).catch(() => {});
  fetch(clip).then((r) => { if (!r.ok) fn({ voice: "Kore", lang }, "usher-intro").then(() => fetch(clip)).catch(() => {}); }).catch(() => {});
  fetch(`${INTRO_BASE}load1-Kore-en-9.m4a`, { method: "HEAD" }).then((r) => { if (!r.ok) fn({ voice: "Kore", lang, kind: "load" }, "usher-intro").catch(() => {}); }).catch(() => {});   // the recorded load lines (made once)
  import("./usher/brief.js?v=" + Date.now()).then((m) => { B = B || m; }).catch(() => {});
  import("./usher/funnel.js?v=" + Date.now()).then((m) => { F = F || m; }).catch(() => {});
  import("./usher/feel.js?v=" + Date.now()).then((m) => { FE = FE || m; }).catch(() => {});
  import("./usher/sorter.js?v=" + Date.now()).then((m) => { ST = ST || m; }).catch(() => {});
  mapsReady();
}
$("btn-usher").onclick = () => { if (U.talk || U.paused) return $("usher").classList.remove("hidden"); uShow("u-start"); $("usher").classList.remove("hidden"); warmUsher(); };
$("u-close").onclick = () => (U.paused && !U.talk ? $("usher").classList.add("hidden") : closeUsher());
document.querySelectorAll(".u-mode").forEach((b) => b.onclick = () => startUsher(b.dataset.mode));
$("u-end").onclick = () => closeUsher();
$("u-mute").onclick = () => { if (!U.talk) return; U.muted = !U.muted; applyMic(); };

const STATE_TEXT = { connecting: "Connecting…", intro: "Usher is saying hi…", listening: "Listening — go ahead", thinking: "Thinking…", speaking: "Usher is talking", ended: "Ended" };
function setUState(s) {
  $("u-state").textContent = STATE_TEXT[s] || s;
  $("u-orb").className = "u-orb " + s;
}

async function startUsher(mode, find = null) {
  U.paused = false; renderResume();
  U.lf = null; $("u-live")?.classList.toggle("lf", mode === "find"); if ($("u-lf")) { $("u-lf").innerHTML = ""; $("u-lf").dataset.key = ""; }
  if ($("u-q")) $("u-q").dataset.key = "";
  U.mode = mode; U.lines = []; U.shown = []; U.short = new Set(); U.votes = new Map(); U.joiners = new Map(); U.proposal = null; U.muted = false; U.quiet = false; U.micTalk = null;
  B = B || await import("./usher/brief.js?v=" + Date.now());
  F = F || await import("./usher/funnel.js?v=" + Date.now());
  FE = FE || await import("./usher/feel.js?v=" + Date.now()).catch(() => null);
  ST = ST || await import("./usher/sorter.js?v=" + Date.now()).catch(() => null);
  U.pre = null; U.thinking = false; U.wishAt = 0; U.lastWordAt = 0; mapsReady();
  U.brief = loadBrief(); U.qs = null; U.fun = null; U.final = null; U.why = new Map(); U.wall = null; U.agreed = new Set();
  buildWall($("u-wall"), []); $("u-count").textContent = "";   // the wall starts empty; their first words fill it (fillWall)
  if (mode === "find") { await lfStartState(); if (find?.media) U.lf.setMedia(find.media === "series" ? "tv" : "movie"); }
  $("u-mute").textContent = "🔇 Mute";
  uShow("u-live"); setUState("connecting"); renderUCards(); renderShort(); renderPeople2(); renderBrief(); renderQ();
  $("u-lock").classList.toggle("hidden", mode !== "night");
  if (find?.memory) lfRemember(find.memory, find.media);   // handed over from Just Me
  await openTalk(mode, false);
}
// one live talk. resume: "Continue with Usher" after a talk ended, with the wall, the wish and the answers kept (Dec 15 2026)
async function openTalk(mode, resume) {
  try {
    const { createTalk } = await import("./usher/talk.js?v=" + Date.now());
    const talk = createTalk({
      tokenUrl: `${SUPABASE_URL}/functions/v1/usher-token`,
      getHeaders: async () => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${(await sb.auth.getSession()).data.session?.access_token}` }),
      introBase: INTRO_BASE,   // intro2-Kore-<lang>.m4a lives in Storage (usher-intro); no intro.json there, so without a clip the mic opens straight away
      grantBody: ({ style }) => ({ room_id: S.room.id, mode, lang: "auto", style, ...(resume ? { resume: true } : {}) }),
      onState: (s) => setUState(s),
      onTranscript: (lines) => { U.lines = lines; if (U.talk === talk) heardLine(lines); },
      onLevel: (l) => { $("u-orb").style.transform = `scale(${1 + Math.min(0.25, l * 4)})`; },
      onCall: usherCall,
      onLive: () => {
        if (U.talk !== talk) return; applyMic();
        if (resume) uSay(whereWeAre());
        else if (mode === "find") uSay(U.lf?.memory.length ? `(App: they already told you what they remember; the app is looking. Say one short line, like "Let me find it", then stay quiet.)` : `(App: Lost & Found is open. Say ONE short, warm line inviting them to tell you what they remember about the ${lfKind()}: the story, a scene, an actor, roughly when they saw it, by talking or typing. Then wait.)`);
      },
      onRenewed: () => { if (U.talk === talk) uSay(whereWeAre(true)); },
      onEnd: ({ reason, resetsAt }) => { if (U.talk === talk) usherEnded(reason, resetsAt); },
      onError: () => {},
    });
    U.talk = talk;
    if (!resume) U.startedAt = Date.now();
    if (mode === "night") startNightHost(!resume);
    await talk.start({ lang: "en", style: { voice: "Kore", accent: "indian", tone: "warm", pace: "natural" }, quiet: resume || mode === "find" });
  } catch (e) {
    toast("Usher couldn't start. " + friendly(e), 4000);
    if (resume && (U.fun || U.lf)) { try { U.talk?.stop(); } catch {} U.talk = null; U.paused = true; renderResume(); renderQ(); } else if (mode === "find" && U.lf) { U.talk = null; U.paused = true; renderResume(); renderQ(); } else closeUsher();
  }
}
// what a new or reconnected talk needs to carry on (the voice model starts with nothing of the talk before)
function whereWeAre(renewed = false) {
  if (U.mode === "find" && U.lf) {
    const r = U.lf, g = U.lfGuess && r.cand(U.lfGuess);
    const now = r.found ? `They found it: ${r.found.title}. Ask nothing.` : g ? `On screen: the guess ${g.title} (${g.year ?? "?"}) [${shortId(g.id)}].` : r.memory.length ? "Questions are on screen; stay quiet." : `Invite them in one line to tell you what they remember about the ${lfKind()}.`;
    return `(App: ${renewed ? "the line was renewed in the background; the person didn't notice. Carry on smoothly, don't mention it" : "they tapped Continue with Usher"}. Don't greet. Lost & Found. What they remember: ${r.memory.join(" / ") || "nothing yet"}. ${now})`;
  }
  const notes = U.brief ? B.describe(U.brief) : "";
  const ans = U.fun ? U.fun.answers().slice(-8).join("; ") : "";
  let now;
  if (!U.fun) now = U.wall === "filling" ? "The wall is still filling; say one short line and wait for the app message." : "Ask what they're in the mood for.";
  else if (U.final) now = `Usher's picks are on screen: ${[...U.final.picks, U.final.surprise].filter(Boolean).map((id) => S.titles.get(id)?.title || U.fun.titles.get(id)?.title).filter(Boolean).join(", ")} (the last is the surprise). Ask which one, or if they'd like to keep going.`;
  else now = funNext();
  return `(App: ${renewed ? "the line was renewed in the background; the person didn't notice. Carry on smoothly, don't mention it" : "they tapped Continue with Usher"}. Don't greet. Their wish (${notes || "nothing yet"}).${ans ? ` Answered: ${ans}.` : ""} ${U.fun ? `${U.fun.alive().length} up front of ${U.fun.all().length} on the wall.` : ""} ${now})`;
}

function usherEnded(reason, resetsAt) {
  const msg = {
    limit: `You've used your Usher talks for now${resetsAt ? " — back at " + new Date(resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}.`,
    busy: "Usher is busy with other people right now — try again in a minute.",
    mic: "Usher needs the microphone — allow it in your browser settings.",
    login: "Please sign in again.", idle: "Usher stopped after a quiet spell.", time: "That's the 8-minute limit for one talk.",
    refused: "Couldn't connect to Usher.", unavailable: "Usher isn't available right now.", network: "No connection to Usher.",
  }[reason];
  saveBrief(); U.talk = null; U.qs = null;
  // (Dec 15 2026, owner: "it closes after the session is long") a talk that ends by itself keeps the wall, the wish and the
  // answers on screen, with "Continue with Usher"; only End (or ✕) closes it
  if ((U.fun || (U.mode === "find" && U.lf)) && reason !== "stopped" && reason !== "login") {
    U.paused = true;
    const kept = U.lf ? "You can keep tapping." : "Your wall is kept.";
    toast(reason === "idle" ? `Usher paused after a quiet spell. ${kept}` : reason === "limit" ? msg : `Usher paused. ${kept}`, 4000);
    setUState("ended"); $("u-state").textContent = "Paused";
    renderQ(); renderResume();
    return;
  }
  if (msg) toast(msg, 4500);
  renderQ();
  endNightHost();
  setUState("ended");
  setTimeout(() => { if (!U.talk) $("usher").classList.add("hidden"); }, msg ? 1500 : 300);
}
// the "Continue with Usher" button, built here (a phone may have an older saved index.html)
function renderResume() {
  let b = $("u-resume");
  if (!b) {
    const box = document.querySelector("#u-live .u-controls"); if (!box) return;
    b = document.createElement("button"); b.id = "u-resume"; b.className = "btn btn-red sm hidden"; b.textContent = "🎙 Continue with Usher";
    box.prepend(b);
    b.onclick = () => { if (!U.paused || U.talk) return; U.paused = false; renderResume(); renderQ(); openTalk(U.mode, true); };
  }
  b.classList.toggle("hidden", !(U.paused && !U.talk));
  ["u-mute", "u-ask"].forEach((id) => { if (U.paused && !U.talk) $(id)?.classList.add("hidden"); });
  if (!U.paused) $("u-mute")?.classList.remove("hidden");
}
function closeUsher() {
  if (U.joinedHost) return leaveNight();
  U.paused = false; renderResume();
  try { U.talk?.stop(); } catch {}
  saveBrief(); U.talk = null; U.qs = null; U.lf = null; if (B) renderQ(); endNightHost();
  $("u-live")?.classList.remove("lf");
  $("usher").classList.add("hidden");
}

// --- did the person really ask for this? (the AI must quote them; the quote is checked against what was heard) ---
const norm = (x) => String(x || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 1);
function heard(said) {
  const words = norm(said); if (!words.length) return false;
  const recent = U.lines.filter((l) => l.role === "you").slice(-4).map((l) => l.text).join(" ");
  const have = new Set(norm(recent));
  const hit = words.filter((w) => have.has(w)).length;
  return words.length <= 2 ? hit === words.length : hit / words.length >= 0.6;
}
function offerButton(label, run) { // the AI tried to change something without a clear request: the person can do it with one tap
  toastUndo(label, () => {}, 7000);
  const b = $("toast").querySelector(".undo"); b.textContent = "Yes"; b.onclick = () => { toastHide(); run(); };
}
const NOT_HEARD = { error: "Their own words asking for this were not heard, so nothing was changed. A button to do it is on their screen; you may ask them." };

// --- titles: from the short ids the AI uses, or found by name (TMDB) ---
async function ensureTitle(id) {
  if (!id) return null;
  const c = S.titles.get(id); if (c && !c.fresh) return c;   // a "fresh" wall title isn't in the app yet: add it when it's needed
  const { data } = await sb.from("titles").select(TCOLS).eq("id", id).maybeSingle();
  if (data) { S.titles.set(id, data); return data; }
  const [media, tmdb] = id.split(":");
  try { const { title } = await fn({ action: "add", tmdb_id: tmdb, media_type: media }); S.titles.set(title.id, title); return title; } catch { return null; }
}
async function findByName(n) {
  const media = n.type === "series" ? "tv" : "movie";
  const { results } = await fn({ action: "search", query: n.title, media_type: media });
  if (!results?.length) return null;
  const best = results.find((r) => n.year && String(r.year) === String(n.year)) || results[0];
  return ensureTitle(`${media}:${best.tmdb_id}`);
}
const briefT = (t) => ({ id: shortId(t.id), title: t.title, year: t.year, stream: t.providers?.stream?.slice(0, 3) || [], rent: t.providers?.rent?.slice(0, 2) || [] });

async function usherCall(name, a) {
  try {
    if (U.mode === "find" && ["remember", "verdict", "answer"].includes(name)) return await lfCall(name, a);
    if (name === "open_lost_found") return await lfFromJustMe(a);
    // (Dec 24 2026) the film expert and the Thinker, and a question passed on as if it were a wish
    if (name === "about_title") return await aboutTitle(a);
    if (name === "play_trailer") return await usherTrailer(a);
    if (name === "think") { U.voiceActAt = Date.now(); return thinkCall(a); }
    if (name === "update_brief" && a.note && !a.fresh_start && ST && U.fun && U.wall === "ready") {
      const k = ST.sortLocal(a.note, U.fun.open());
      if (k.kind === "ask" && k.sure) return { ok: true, nothing_changed: true, next: "That was a question, not a wish, so nothing on screen moved. Answer it now, out loud, in one or two short sentences (about a film: call about_title first)." };
      if (k.kind === "odd" && k.sure) return thinkCall({ request: a.note });
    }
    if (["update_brief", "answer"].includes(name) && routedJustNow(a.note || a.option)) return { ok: true, next: "The app has already put what they said on the card. Say \"Got it\" at most, or nothing." };
    if (["update_brief", "answer", "add_to_list", "move_in_library", "recommend"].includes(name)) U.voiceActAt = Date.now();
    if (name === "update_brief") return await uUpdateBrief(a);
    if (name === "answer") return await funAnswer(a.option, "voice");
    if (name === "recommend") return U.wall === "filling" ? { error: "The wall is still filling. Wait for the app message." } : U.fun ? (U.final ? { ok: true, final: true, note: `Usher's picks are already on screen and stay as they are: ${[...U.final.picks, U.final.surprise].filter(Boolean).map((id) => tOf(id)?.title).filter(Boolean).join(", ")}. Don't call recommend again.` } : await funFinish(U.fun.open()?.offer ? offerPicks(U.fun.open()) : null)) : await uRecommend(a);
    if (name === "show_titles") {
      const ids = (a.ids || []).map(fromShort).filter(Boolean);
      const ts = (await Promise.all([...ids.map(ensureTitle), ...(a.names || []).slice(0, 6).map(findByName)])).filter(Boolean).slice(0, 6);
      if (!ts.length) return { error: "None of those could be found." };
      showOnUsher(ts);
      return { shown: ts.map(briefT) };
    }
    if (name === "more_like_this") {
      const t = await ensureTitle(fromShort(a.id)); if (!t) return { error: "Unknown id." };
      const { data } = await sb.rpc("similar_titles", { tid: t.id, n: 6 });
      if (!data?.length) return { error: "No similar titles found in the app yet. Suggest some by name with show_titles instead." };
      for (const x of data) S.titles.set(x.id, x);
      showOnUsher(data);
      return { shown: data.map(briefT) };
    }
    if (name === "add_to_list") {
      // (Dec 16 2026, owner: "add them to my wants" was answered "added" and nothing was saved) several at once, saved at
      // once (each has an undo on screen), and the answer says exactly what was saved and what wasn't
      const kind = { want: "want", maybe: "maybe", watched_liked: "liked", watched_meh: "meh", watched_disliked: "disliked", not_interested: "no" }[a.list] || "want";
      const ids = [...new Set([...(a.ids || []), ...(a.id ? [a.id] : [])].map(fromShort).filter(Boolean))].slice(0, 12);
      const onWall = (nm) => { const k = norm(nm).join(" "); if (!k) return null; for (const id of U.fun?.all() || []) { const t = S.titles.get(id) || U.fun.titles.get(id); if (t && norm(t.title).join(" ") === k) return t; } return null; };
      const byName = await Promise.all((a.names || []).slice(0, 6).map((n) => { const nm = typeof n === "string" ? n : n?.title; return onWall(nm) || findByName(typeof n === "string" ? { title: n } : n).catch(() => null); }));
      for (const t of byName) if (t && !ids.includes(t.id)) ids.push(t.id);
      if (!ids.length) return { error: "Nothing was saved: no title ids came with it. Use the ids in square brackets (like [m550])." };
      const res = [];
      for (const id of ids) res.push(await libMark(id, kind, "voice", { quiet: ids.length > 1 }));
      const saved = res.filter((r) => r.ok).map((r) => r.title), failed = ids.length - saved.length;
      if (ids.length > 1 && saved.length) toast(`${saved.length} saved to ${LIB[kind][2]}`, 2400, true);
      return saved.length ? { ok: true, saved, list: LIB[kind][2], ...(failed ? { not_saved: failed, say: `Say plainly that ${failed} couldn't be saved.` } : {}), say_after: "Say it's done in a few words." }
        : { error: "Nothing was saved. Say so plainly; they can tap the poster and pick the list instead." };
    }
    if (name === "find_in_library") return libFind(a);
    if (name === "move_in_library") return await libMove(a);
    if (name === "create_category") {
      const label = String(a.label || "").trim().slice(0, 40); if (!label) return { error: "Empty label." };
      const doIt = async () => { const c = await createCategory(label, false); if (c) toastUndo(`New category: ${label}`, () => deleteCategory(c.id)); return c; };
      if (!heard(a.user_said)) { offerButton(`Add category "${label}"?`, doIt); return NOT_HEARD; }
      const c = await doIt(); return c ? { ok: true, note: "The chip was added; tapping it fetches picks." } : { error: "Couldn't add it." };
    }
    if (name === "set_tonight") {
      const ts = (await Promise.all((a.ids || []).map((x) => ensureTitle(fromShort(x))))).filter(Boolean).slice(0, 3);
      if (!ts.length) return { error: "Unknown ids." };
      if (!heard(a.user_said)) { offerButton(`Lock in ${ts.map((t) => t.title).join(" + ")} for tonight?`, () => proposeTonight(ts)); return NOT_HEARD; }
      return proposeTonight(ts);
    }
    return { error: "Unknown function." };
  } catch (e) { return { error: String(e.message || e) }; }
}

// --- the brief, the picker and question mode (usher/brief.js) ---
// v2 (owner, Dec 13 2026): Gemini understands the person's own words and suggests titles (usher-pick); the code remembers,
// checks titles are real, filters limits / watched / shown, keeps the shortlist stable and counts questions.
let B = null; // the engine module, loaded with Usher
const briefKey = () => `usherBrief:${S.room?.id}:${U.mode}`;
function loadBrief() {
  const b = B.newBrief(S.media === "tv" ? "tv" : "movie");
  try { // titles turned down recently stay turned down between talks; what they said doesn't carry over
    const old = JSON.parse(store.get(briefKey()) || "null");
    if (old && Date.now() - old.at < 3 * 864e5) b.rejected = (old.rejected || []).slice(-40);
  } catch {}
  return b;
}
function saveBrief() { if (U.brief && S.room) store.set(briefKey(), JSON.stringify({ at: Date.now(), rejected: U.brief.rejected })); }
const seenIds = () => new Set([...S.swipes.values()].filter((x) => x.status === "no" || x.status === "watched").map((x) => x.title_id));
const nameYear = (t) => t ? `${t.title}${t.year ? ` (${t.year})` : ""}` : null;
function tasteFor(media) {
  const mine = [...S.swipes.values()].filter((x) => x.titles?.media_type === media);
  const pick = (f, n) => mine.filter(f).slice(0, n).map((x) => nameYear(x.titles)).filter(Boolean);
  return { loved: pick((x) => verdictOf(x) === "liked", 15), wants: pick((x) => x.status === "want", 15), meh: pick((x) => verdictOf(x) === "meh", 10), disliked: pick((x) => x.status === "no" || verdictOf(x) === "disliked", 10) };
}
async function showPicks(picks) {
  const full = (await Promise.all(picks.map(async (c) => { const t = await ensureTitle(c.id); return t ? { t, c } : null; }))).filter(Boolean);
  showOnUsher(full.map((x) => x.t));
  return full.map(({ t, c }) => ({ ...briefT(t), why: c.why || "", ...(c.keep ? { kept: true } : {}), ...(c.wildcard ? { wildcard: true } : {}) }));
}
async function uUpdateBrief(a) {
  a = { ...a };
  // (Dec 16 2026, owner: "after we reach a conclusion and I ask to keep trying, it forgets the core ask from the start")
  // "keep going" / "keep trying" / "show me others" is never a new start: what they came for still holds. A fresh start
  // needs a new wish in their words; without one it's the same as Keep going.
  if (a.fresh_start && U.fun && (!String(a.note || "").trim() || (sayIntent(a.note) === "more" && String(a.note).trim().split(/\s+/).length <= 7))) delete a.fresh_start;
  const q0 = U.fun?.open();
  if (a.note && q0?.about && !a.fresh_start) a.note = aboutNote(q0, a.note);   // what's not right about the 3 they passed on
  // (Dec 24 2026) a genre is ruled out only when they said so themselves
  if (Array.isArray(a.never_genres)) a.never_genres = a.never_genres.filter((g) => saidNo(g, a.note));
  if (a.note) U.wishAt = Date.now();
  const p = { ...a, core: !U.fun || U.wall === "filling" || !!a.fresh_start };   // the wish they came with (see usher/brief.js)
  if (Array.isArray(a.reject_ids)) p.reject_ids = a.reject_ids.map(fromShort).filter(Boolean);
  const media = U.brief.media;
  B.applyPatch(U.brief, p);
  saveBrief(); renderBrief();
  if (U.wall === "filling") {   // more of the wish arrived mid-fill: kept, and read on the wall as soon as it's ready (Dec 15 2026: no restart, no wait)
    if (a.fresh_start) { busyWhile(fillWall({ fresh: true })).then((r) => afterFill(r === true ? null : r)); return { ok: true, next: "A new wall is filling. Say one short line and wait for the app message with the first question." }; }
    if (a.note) U.pendingNote = true;
    return { ok: true, next: "Got it; the app uses that as soon as the wall is ready. Say a few words back and nothing else." };
  }
  if (!U.fun || a.fresh_start) {   // their first words (or "something completely different"): fill the wall from them
    U.pendingNote = false;
    busyWhile(fillWall({ fresh: !!a.fresh_start })).then((r) => afterFill(r === true ? null : r));
    return { ok: true, next: "The app is finding films for what they said (it takes a little while). Say one short line (like \"Love that, let me pull up what fits…\"), no question. The app will then send you short news as it works (where it's looking, films that fit and why): say one sentence about each, so they're never left in silence. No questions (they'll show on screen). If they say more, it goes into update_brief." };
  }
  // the wall: a new one for "something completely different" or a switch between films and series
  if (U.brief.media !== media) {
    busyWhile(fillWall({ fresh: true })).then((r) => afterFill(r === true ? null : r));
    return { ok: true, next: "A new wall is filling. Say one short line and wait for the app message with the first question." };
  }
  for (const id of p.reject_ids || []) U.fun.reject(id);
  // (Dec 15 2026, owner: saying "keep going" did nothing until he asked about the button) with the top 3 or the picks on
  // screen, "keep going" / "show me others" and "these look good" work like the buttons. Longer words after "keep going"
  // still go on as what's not right about those (below).
  const act = a.note && !p.reject_ids?.length && (U.final || U.fun.open()?.offer) ? sayIntent(a.note) : null;
  if (act === "good") {
    if (U.final) return { ok: true, next: "They're happy with Usher's picks. Ask in one short sentence which one they'll watch." };
    return await funAnswer("These look good", "voice");
  }
  if (act === "more") {
    const r = U.final ? await keepGoing(false) : await funAnswer("Keep going", "voice");
    if (String(a.note).trim().split(/\s+/).length <= 7) return r;
  }
  if (a.note && hushed()) {   // (Dec 16 2026) said out loud while questions are on screen: same as typing it
    typeAnswer(a.note, { via: "voice", noted: true });
    return { ok: true, next: "Say \"Got it\" or nothing at all: the next question is already on their screen. Don't read it out and don't ask them to type." };
  }
  if (a.note) {
    if (U.final) { U.final = null; U.fun.reopen(); paintWall(); }   // after the final picks they can keep going: nothing was cut
    U.fun.skipOpen(a.note); renderQ();   // kept as what they said to that question, so it isn't asked again
    // (Dec 15 2026, owner: no long silences; nothing gets cut) Usher answers at once and says a line; behind it the picker
    // reads the wall for their words (fits move up, clear clashes move back) and looks for new titles that fit
    const fun = U.fun, was = snapFront();
    busyWhile(rankBoost()).then(async (ok) => {
      if (U.fun !== fun || !U.talk) return;
      const r = await funAfter(was);
      uSay(`(App: ${r.next} ${ok ? r.moved : "The app couldn't read the wall for those words just now; say so in a few words, they can say it again."})`);
      maybeAddMore();
    });
    return { ok: true, next: "The app is reading the wall for that now. Say one short, natural line while it works (like \"Let me see which of these fit…\"), then wait for the app message with what moved and the next question." };
  }
  if (U.final && p.reject_ids?.length) return await funFinish();
  return funAfter();
}
async function uRecommend(a = {}) {   // without a wall (it couldn't be built): the picker suggests, as before Dec 14 2026
  const b = U.brief;
  const shortlist = b.shortlist.map((id) => nameYear(S.titles.get(id))).filter(Boolean);
  const avoid = [...new Set([...b.shown, ...b.rejected, ...seenIds()])].filter((id) => !b.shortlist.includes(id)).map((id) => nameYear(S.titles.get(id))).filter(Boolean).slice(-150);
  const people = U.mode === "night" ? S.members.map((m) => `${m.name?.split(" ")[0] || "Someone"}${m.note ? `: "${m.note}"` : ""}`) : [];
  const { cands } = await fn({ media_type: b.media, notes: B.notesForPicker(b), limits: B.limitsText(b), langs: b.hard.langs, shortlist, avoid, taste: tasteFor(b.media), group: U.mode === "night", people }, "usher-pick");
  const picks = B.choose(b, cands || [], seenIds());
  if (!picks.length) return { error: "Nothing came back that fits the limits. Ask if they'd loosen one.", brief: B.describe(b) };
  const shown = await showPicks(picks);
  return { shown, brief: B.describe(b), say: "Talk about these only: a few words each on why it fits what they said. 'kept' ones were already on screen and still fit; the wildcard is a surprise, say so." };
}

// =====================================================================================================================
// ---------- the wall (owner, Dec 14 2026): Usher opens with ~100 posters and every answer cuts them down (usher/funnel.js) ----------
// The set lives on the phone, so a cut is instant; the code picks the question that splits what's left best; the voice model
// says it. 3 columns, scroll; posters load one after another (not all at once) so the data trickles in.
// =====================================================================================================================
let F = null; // the funnel module, loaded with Usher
let FE = null; // how it feels, inside Usher (usher/feel.js)
let ST = null; // the Sorter: what kind of thing did they just say (usher/sorter.js)
const WALL_COLS = "id,tmdb_id,media_type,title,year,poster_path,rating,genres,runtime,original_language,votes,cast_names,directors,cert,mature,keywords,providers";
const LANGN = { en: "English", hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", ko: "Korean", ja: "Japanese", fr: "French", es: "Spanish" };
// who counts and what may go on the wall: every person in play counts the same (Just Me: only you; Movie Night: everyone)
function wallRules(fresh) {
  const people = U.mode === "night" ? S.members : S.members.filter((m) => m.id === S.user.id);
  const old = fresh && U.fun ? new Set(U.fun.order) : new Set();
  const score = (t) => { const vals = people.map((m) => signal(m.id, t).v), mean = vals.reduce((a, b) => a + b, 0) / vals.length; return 0.7 * mean + 0.3 * Math.min(...vals); };
  const ok = (t) => {
    if (!t?.poster_path || t.media_type !== U.brief.media || old.has(t.id) || U.brief.rejected.includes(t.id)) return false;
    if (t.media_type === "movie" && t.runtime && t.runtime < 60) return false;          // shorts and odd entries don't belong on the wall
    if (!B.passesHard(U.brief, t) || people.some((m) => neverVeto(m.id, t))) return false;
    const sig = people.map((m) => signal(m.id, t));
    if (sig.some((x) => x.veto)) return false;                                         // someone said no
    return !(U.mode === "night" ? sig.every((x) => x.watched) : sig.some((x) => x.watched));
  };
  return { ok, score };
}
// a wall built from the set: the funnel over it, the first question, the guests' copy
function wallReady(set, score, story = []) {
  for (const t of set) if (!S.titles.has(t.id)) S.titles.set(t.id, t);
  const anchors = U.mode === "night" ? [] : likedAnchors(U.brief.media);
  U.fun = new F.Funnel(set, { score, media: U.brief.media, limits: (t) => B.passesHard(U.brief, t), story, feel: FEEL.got, night: U.mode === "night" && !!FE, anchors, wishText: B.askText(U.brief) });
  placePre();
  if (FE && anchors.length) feelRead(anchors.map((a) => a.id)).catch(() => {});
  if (FE) { feelWall(set.map((t) => t.id)); applyFeelWish(U.fun); }
  U.final = null; U.wallFrom = set.length; U.wall = "ready"; U.ahead = new Map(); U.logged = new Set();
  U.quiet = true; U.flat = 0; U.pivots = 0; U.qNo = 0;   // questions are on screen from here (Dec 16 2026)
  U.narr = null; fillSteps(-1);   // the talk-through ends; the line being said finishes (nothing is cut)
  U.qsAll = [...story]; U.moreBusy = false; U.moreAgain = false; U.askingFresh = null; U.foundAt = -1; U.finding = false; U.routed = null;
  const q = U.fun.nextQuestion();
  paintWall(); renderQ(); nightWall(true); prepareAhead();
  U.firstQ = firstQLine();   // the card is on screen: its line starts now, not after the steps that follow
  if (q?.open && q.waiting) waitForQuestions(q);
}
// films this person has seen and liked (newest first), shown beside a feel-space question's answers ("like Deadpool 2");
// their feels are read in the background, and an answer shows an example only once its film's feel is in
function likedAnchors(media) {
  return [...S.swipes.values()].filter((s) => s.status === "watched" && s.liked)
    .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")))
    .map((s) => S.titles.get(s.title_id)).filter((t) => t && t.title && (!media || t.media_type === media))
    .slice(0, 150).map((t) => ({ id: t.id, title: t.title }));
}
// ---------- How it feels, inside Usher (Dec 19 2026, Usher × Feel plan; usher/feel.js) ----------
// The wall's saved feels are read at once; the ones not scored yet are scored while the wall loads (feel function, "soon").
// Feelings never cut a title: the wish's feeling nudges titles, feeling questions and the map move them forward or back.
async function feelWall(ids, fun = U.fun) {
  if (!FE || !fun || !ids?.length) return;
  const miss = (await feelRead(ids).catch(() => [])).filter((id) => !FEEL.asked.has(id));
  const changed = () => { if (U.fun === fun && !U.final) { paintWall(); renderQ(); nightWall(); } };
  if (miss.length < ids.length) changed();
  if (!miss.length) return;
  miss.forEach((id) => FEEL.asked.add(id));
  // five at a time, side by side: each call scores one batch at once (at most 5 batches, 10 AI calls, per wall)
  for (let i = 0; i < Math.min(miss.length, 25); i += 5) fn({ action: "soon", ids: miss.slice(i, i + 5) }, "feel").catch(() => {});
  for (const wait of [15000, 15000, 25000]) {
    await new Promise((r) => setTimeout(r, wait));
    if (U.fun !== fun) return;
    const left = miss.filter((id) => !FEEL.got.has(id)); if (!left.length) return;
    const still = await feelRead(left).catch(() => left);
    if (still.length < left.length) changed();
  }
}
// the feeling the wish asked for ("something cozy", "like Gone Girl but lighter"): a soft nudge on the wall
async function applyFeelWish(fun) {
  const t = FE?.cleanTarget(U.feelWish); if (!t || !fun) return;
  if (t.like) {
    try {
      const { data } = await sb.from("titles").select("id,title,feel").eq("media_type", fun.media).ilike("title", t.like).order("votes", { ascending: false }).limit(1);
      const row = data?.[0];
      if (row) {
        if (row.feel?.map) FEEL.got.set(row.id, row.feel);
        const f = FEEL.got.get(row.id) || await feelFetch(row).catch(() => null);
        const dot = FE.dotOf(f); if (dot) t.spot = t.shift ? FE.shift(dot, t.shift) : dot;
      }
    } catch { /* the words still count */ }
  }
  if (U.fun !== fun) return;
  fun.setFeel(t); paintWall(); nightWall();
}
// the map: across slow to fast, down bright to dark (the same as the Feel button), drawn 100 x 60
const RING_C = ["#ffffff", "#ff5c8a", "#2ec4b6", "#f6b73c", "#5b8def"];
const mapSpec = (key) => FE?.mapOf?.(key) || { down: true, ax: ["Bright", "Dark", "Slow", "Fast"] };
const padXY = (p, key = "feel") => { const v = (p[0] - 1) / 8; return [4 + (p[1] - 1) / 8 * 92, 4 + (mapSpec(key).down ? v : 1 - v) * 52]; };
// the way they drew: a hollow ring where it starts, a curve, the pin and its ring where it leaves you
function padMark(end, start, key) {
  if (!end) return "";
  const r = FE?.RING || 1.5, rx = r / 8 * 92, ry = r / 8 * 52, [x, y] = padXY(end, key);
  let way = "";
  if (start) {
    const [a, b] = padXY(start, key), mx = (a + x) / 2 - (y - b) * 0.16, my = (b + y) / 2 + (x - a) * 0.16;
    way = `<path class="fm-way" pathLength="1" d="M${a.toFixed(1)} ${b.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}"/><circle class="fm-from" cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="2"/>`;
  }
  return `<ellipse class="fm-ring" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" style="--rc:#ffffff"/>${way}<circle class="fm-pin" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.8"/>`;
}
const dotMarks = (dots, key) => dots.map((p) => { const [x, y] = padXY(p, key); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r=".9"/>`; }).join("");
function feelPad({ dots = [], rings = [], pick = null, start = null, nums = [], cls = "", key = "feel" } = {}) {
  const r = FE?.RING || 1.5, rx = r / 8 * 92, ry = r / 8 * 52, m = mapSpec(key);
  const ring = (p, c, dash) => { const [x, y] = padXY(p, key); return `<ellipse class="fm-ring" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" style="--rc:${c}"${dash ? ' stroke-dasharray="2 1.5"' : ""}/>`; };
  // until they've used it a couple of times, a finger shows what a drag does (no words needed)
  const ghost = cls.includes("tap") && !pick && Number(store.get("mapUsed") || 0) < 2
    ? `<g class="fm-ghost"><path pathLength="1" d="M26 42 Q44 38 68 18"/><circle class="fg-a" cx="26" cy="42" r="2"/><g class="fg-f"><circle r="4.6"/><circle r="2.4"/></g></g>` : "";
  return `<div class="fm upad ${cls}" data-m="${esc(key)}"${m.ft ? ` style="--ft:${m.ft};--fb:${m.fb}"` : ""}><div class="fm-bg"></div><svg class="fm-svg" viewBox="0 0 100 60" aria-hidden="true">
    <g class="fm-dots">${dotMarks(dots, key)}</g>
    ${rings.map((g) => ring(g.p, g.c, g.dash)).join("")}${ghost}<g class="fm-live">${padMark(pick, start, key)}</g>
    ${nums.map((n) => { const [x, y] = padXY(n.p, key); return `<g class="fm-num"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2"/><text x="${x.toFixed(1)}" y="${(y + 1.2).toFixed(1)}">${esc(n.t)}</text></g>`; }).join("")}
  </svg><span class="fm-ax fm-l">${m.ax[0]}</span><span class="fm-ax fm-h">${m.ax[1]}</span><span class="fm-ax fm-c">${m.ax[2]}</span><span class="fm-ax fm-i">${m.ax[3]}</span></div>`;
}
function padSpot(el, e) {
  const b = el.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * 100, y = (e.clientY - b.top) / b.height * 60;
  const c = (v) => Math.round(Math.min(9, Math.max(1, v)) * 10) / 10, v = (y - 4) / 52;
  return [c(1 + (mapSpec(el.dataset.m).down ? v : 1 - v) * 8), c(1 + (x - 4) / 92 * 8)];
}
// (Dec 24 2026, owner: "place the pointer of where we want the movies to start or end, or maybe both") one gesture for both:
// a tap says where it should leave you; a drag draws from how it starts to how it leaves you. moved(end, start) follows the
// finger, placed(end, start) comes when it lifts.
function wirePad(pad, { moved = () => {}, placed = () => {}, live = () => {} } = {}) {
  if (!pad) return;
  let from = null, at = null, x0 = 0, y0 = 0, drag = false;
  const draw = () => { const g = pad.querySelector(".fm-live"); if (g) g.innerHTML = padMark(at, drag ? from : null, pad.dataset.m); };
  pad.onpointerdown = (e) => {
    if (e.button) return;
    e.preventDefault(); try { pad.setPointerCapture(e.pointerId); } catch { /* the tap still works */ }
    from = at = padSpot(pad, e); x0 = e.clientX; y0 = e.clientY; drag = false; live(true);
    pad.querySelector(".fm-ghost")?.remove(); draw(); moved(at, null);
  };
  pad.onpointermove = (e) => {
    if (!from) return;
    if (!drag && Math.hypot(e.clientX - x0, e.clientY - y0) > 22) { drag = true; buzz("tick"); }
    if (drag) { at = padSpot(pad, e); draw(); moved(at, from); }
  };
  const up = (ok) => () => {
    if (!from) return;
    const s = drag ? from : null, p = at; from = null; live(false);
    if (ok) { buzz("select"); store.set("mapUsed", Number(store.get("mapUsed") || 0) + 1); }
    placed(p, s);
  };
  pad.onpointerup = up(true); pad.onpointercancel = up(false);
}
const frontDots = (key = "feel") => (U.fun?.alive() || []).slice(0, 40).map((id) => FE?.pointOf(FEEL.got.get(id), key)).filter(Boolean);
// are the other four maps scored for most titles yet? (they fill in the background; until then only Bright-Dark x Slow-Fast)
async function mapsReady() {
  if (U.mapsAt && Date.now() - U.mapsAt < 600000) return;
  U.mapsAt = Date.now();
  try {
    const n = (f) => f(sb.from("titles").select("id", { count: "exact", head: true })).then((x) => x.count || 0);
    const [all, on] = await Promise.all([n((q) => q), n((q) => q.eq("feel->space->>v", "3"))]);
    U.mapsAll = all > 0 && on / all >= 0.7;
  } catch { U.mapsAll = false; }
}
// ---------- the opening map: on screen while the films load ----------
function openPre() {
  if (!FE || U.mode === "find" || U.pre) return;
  const group = U.mode === "night" && (U.joiners?.size || 0) > 0;
  U.pre = { m: group ? "feel" : FE.openingMap(B.askText(U.brief), { all: !!U.mapsAll }), p: null, s: null, off: false, note: null };
  narrate("While they wait there's a small map on their screen: a tap on it says how the film should leave them, a drag draws how it starts and how it ends.");
  renderQ();
}
const MAP_Q = "Where should it leave you?";
const mapSays = (p, s, key) => { const b = s && FE.spotWords(s, key), e = FE.spotWords(p, key), w = b && b !== e ? `${b} → ${e}`.replaceAll(" and ", " & ") : e; return w.charAt(0).toUpperCase() + w.slice(1); };
function renderPre(box) {
  const pre = U.pre, key = "pre:" + pre.m;
  box.classList.remove("hidden", "thinking");
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = `<div class="q-main"><div class="q-text">${pre.p ? esc(mapSays(pre.p, pre.s, pre.m)) : MAP_Q}</div></div>
    ${feelPad({ pick: pre.p, start: pre.s, cls: "tap", key: pre.m })}<button class="q-row any q-anyrow"><span class="q-l">Doesn't matter</span></button>`;
  if (!RM.matches) box.animate?.([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
  const say = box.querySelector(".q-text");
  wirePad(box.querySelector(".upad.tap"), {
    moved: (p, s) => { say.textContent = mapSays(p, s, pre.m); },
    live: (on) => { pre.live = on; if (on) U.talk?.active?.(); },
    placed: (p, s) => { if (U.pre !== pre) return; pre.p = p; pre.s = s; preNote(pre); },
  });
  box.querySelector(".q-anyrow").onclick = () => { if (U.pre !== pre) return; pre.off = true; pre.p = pre.s = null; preNote(pre); buzz("select"); renderQ(); };
  preDots();
}
// their spot goes into the wish at once, so the search outside the app already knows it
function preNote(pre) {
  if (pre.note) U.brief.notes = U.brief.notes.filter((n) => n.text !== pre.note);
  pre.note = pre.p ? `How it should feel: ${FE.mapWords(pre.p, pre.s, pre.m)}` : null;
  if (pre.note) B.applyPatch(U.brief, { note: pre.note });
  saveBrief(); renderBrief();
}
// the films already on the wall show as faint dots behind their finger
function preDots() {
  const ids = [...$("u-wall").children].map((e) => e.dataset.id).filter(Boolean); if (!ids.length || !U.pre) return;
  feelRead(ids).catch(() => {}).then(() => {
    const pre = U.pre, g = pre && $("u-q").dataset.key === "pre:" + pre.m && $("u-q").querySelector(".fm-dots"); if (!g) return;
    g.innerHTML = dotMarks(ids.map((id) => FE.pointOf(FEEL.got.get(id), pre.m)).filter(Boolean), pre.m);
  });
}
// the wall is ready: an answered map counts as the first question; one they haven't touched stays on screen as the first
function placePre() {
  const pre = U.pre; U.pre = null;
  if (!FE || !pre || U.mode === "find") return;
  if (U.mode === "night" && (U.joiners?.size || 0) > 0) {   // movie night: everyone's ring; yours is already there
    const s = U.fun.pushMap("feel"); if (pre.p && pre.m === "feel") U.fun.answerSpot(s.id, pre.p, "me", false, pre.s); return;
  }
  if (pre.live) { const s = U.fun.pushMap(pre.m); U.mapPick = { id: s.id, p: pre.p, s: pre.s }; return; }
  if (!pre.p && !pre.off) { U.fun.pushMap(pre.m); return; }
  const s = U.fun.placeMap(pre.m, pre.p, pre.s);
  if (pre.note) s.note = pre.note;
  logStep("question", MAP_Q, [pre.m], "map first");
  logStep("answer", `${MAP_Q} → ${pre.p ? U.fun.spotText(s) : "doesn't matter"}`, [], "tap");
}
// who has a ring on the map: you first, then the people who joined (movie night)
function ringPeople(q) {
  const ppl = [["me", "You"], ...[...(U.joiners || new Map())].map(([id, n]) => [id, String(n || "Someone").split(" ")[0]])];
  return ppl.map(([id, name], i) => ({ id, name, c: RING_C[i % RING_C.length], p: q.spots.get(id) || null }));
}
function mapBody(q) {
  const night = U.mode === "night" && (U.joiners?.size || 0) > 0;
  if (night) {
    const ppl = ringPeople(q), mine = q.spots.get("me");
    return `${feelPad({ dots: frontDots(q.m), pick: mine, start: q.starts?.get("me"), cls: "tap", key: q.m })}
      <div class="fm-who">${ppl.map((x) => `<span class="${x.p ? "on" : ""}" style="--rc:${x.c}">${x.p ? "✓" : "…"} ${esc(x.name)}</span>`).join("")}</div>
      <div class="q-tools"><button class="q-done btn sm fm-go"${mine ? "" : " disabled"}>Show rings</button></div>
      <button class="q-row any q-anyrow" data-o="Doesn't matter"><span class="q-l">Doesn't matter</span></button>`;
  }
  const pick = U.mapPick?.id === q.id ? U.mapPick : null;
  return `${feelPad({ dots: frontDots(q.m), pick: pick?.p, start: pick?.s, cls: "tap", key: q.m })}
    <div class="q-tools"><button class="q-done btn sm fm-go"${pick?.p ? "" : " disabled"}>Use this</button></div>
    <button class="q-row any q-anyrow" data-o="Doesn't matter"><span class="q-l">Doesn't matter</span></button>`;
}
function wireMap(box, q) {
  const go = box.querySelector(".fm-go"), say = box.querySelector(".q-text");
  const night = U.mode === "night" && (U.joiners?.size || 0) > 0;
  wirePad(box.querySelector(".upad.tap"), {
    moved: (p, s) => { if (say) say.textContent = mapSays(p, s, q.m); },
    live: (on) => { if (on) U.talk?.active?.(); },
    placed: (p, s) => {
      if (U.fun?.open()?.id !== q.id) return;
      if (night) return mapAnswer(q.id, p, false, "me", s);
      U.mapPick = { id: q.id, p, s }; if (go) go.disabled = false;
    },
  });
  if (go) go.onclick = () => {
    if (night) return ringsDone(q);
    if (U.mapPick?.id === q.id && U.mapPick.p) mapAnswer(q.id, U.mapPick.p, true, "me", U.mapPick.s);
  };
}
async function mapAnswer(qid, spot, close = true, who = "me", start = null) {
  const q = U.fun?.open(); if (!q?.map || q.id !== qid) return;
  if (who === "me") { U.talk?.active?.(); uHush(); }
  const was = snapFront(), r = U.fun.answerSpot(qid, spot, who, close, start);
  if (!r) return;
  if (!close) {   // movie night: rings come in from each phone; they show together once everyone has one
    paintWall(); nightWall();
    if (ringPeople(q).every((x) => x.p)) return ringsDone(q); renderQ(); return;
  }
  return mapAfter(q, was, "tap");
}
async function ringsDone(q) {
  if (q.closed || !q.spots.size) return;
  q.closed = true; const was = snapFront(); U.ringShow = q.id;
  // everyone's rings, revealed together, then the wall moves
  const ppl = ringPeople(q).filter((x) => x.p), box = $("u-q"), both = FE.overlap(q.spots.values());
  box.dataset.key = "rings" + q.id;
  box.innerHTML = `<div class="q-main"><div class="q-text">${both ? "Your rings overlap 💞" : "Different moods tonight"}</div></div>${feelPad({ dots: frontDots(), rings: ppl.map((x) => ({ p: x.p, c: x.c })), cls: "reveal" })}
    <div class="fm-who">${ppl.map((x) => `<span class="on" style="--rc:${x.c}">${esc(x.name)}</span>`).join("")}</div>`;
  if (!RM.matches) box.querySelectorAll(".fm-ring").forEach((el, i) => el.animate?.([{ transform: "scale(0)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 420, delay: 120 * i, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }));
  nightSend("ask", { id: q.id, map: true, reveal: true, text: q.question, rings: ppl.map((x) => ({ p: x.p, c: x.c, name: x.name })) });
  await new Promise((r) => setTimeout(r, 2600));
  U.ringShow = null;
  if (U.fun?.mapStep() !== q) return renderQ();
  return mapAfter(q, was, "tap");
}
async function mapAfter(q, was, via) {
  const words = U.fun.spotText(q);
  logStep("answer", `${q.question} → ${words}`, [], via);
  q.note = `How it should feel: ${words}`; B.applyPatch(U.brief, { note: q.note }); saveBrief(); renderBrief();
  U.flat = 0; U.mapPick = null;
  const r = await funAfter(was);
  if (r?.final) uSayNow(picksLine("they put a ring on the feeling map", r));
  else if (r && !r.error) uSayNow(`(App: they put a ring on the feeling map: ${words}. ${r.next || ""} ${r.moved || ""})`);
  return r;
}
// no particular wish ("anything good"): ~100 from the app picked by everyone's taste, as before
async function startWall({ fresh = false, first = [], gen = U.fillGen } = {}) {
  try {
    const { ok, score } = wallRules(fresh);
    const { data, error } = await allRows((o) => sb.from("titles").select(WALL_COLS, o).eq("media_type", U.brief.media).not("poster_path", "is", null).order("id")); // all of them, not the first 1,000
    if (error || !data?.length) throw new Error(error?.message || "no titles");
    const have = new Set(first.map((t) => t.id));
    const cands = data.filter((t) => !have.has(t.id) && ok(t)), sc = new Map([...first, ...cands].map((t) => [t.id, score(t) + (U.agreed.has(t.id) ? 0.3 : 0)]));
    if (cands.length + first.length < 12) throw new Error("too few titles");
    const rest = F.startSet(cands, (t) => sc.get(t.id) || 0, Math.max(0, F.START - first.length));
    if (!first.length) U.why = new Map();
    if (gen !== U.fillGen) return { stale: true };
    if (!first.length) buildWall($("u-wall"), []);
    await growWall(rest, gen); if (gen !== U.fillGen) return { stale: true };
    const set = [...first, ...rest];
    const qs = await writeQuestions(set, { media_type: U.brief.media, notes: B.notesForPicker(U.brief), group: U.mode === "night" });
    if (gen !== U.fillGen) return { stale: true };
    wallReady(set, sc, qs);
    return true;
  } catch (e) { console.warn("wall:", e.message); U.fun = null; U.wall = null; $("u-wall").innerHTML = ""; $("u-count").textContent = ""; return false; }
}
// (owner, Dec 14 2026) the wall starts empty; what they first say fills it: the closest fits already in the app, then, if
// that's under 100, fresh ones from outside it. They arrive one by one and the count goes up; then the questions cut it down.
// Dec 15 2026 (owner): a wish about the story ("people who keep doing the right thing through hard times") works too: the
// picker reads what kind of wish it is and what to look for, every title that truly fits goes on the wall (their saved ones
// that fit first, only because they load at once; then the app's; then fresh ones from outside), and the questions are
// written for the stories on this wall. A wish that grows while the wall fills starts the fill again with all of it.
const SETTLE_MS = 1500;   // no new word for this long: they've finished (8 s at most)
async function wishSettled(stale) {
  const t0 = Date.now();
  while (!stale() && Date.now() - t0 < 8000 && Date.now() - Math.max(U.lastWordAt || 0, U.wishAt || 0) < SETTLE_MS) await new Promise((r) => setTimeout(r, 150));
}
// they asked for something new after the wall was built: their whole wish is read again (what every film must give them),
// what fits joins up front, and the rest is put in order for it. Nothing leaves the wall.
async function refreshWish(still = null) {
  const fun = U.fun; if (!fun) return false;
  const media = U.brief.media, on = new Set(fun.order), ok0 = () => U.fun === fun && (!still || still());
  try {
    const { ok, score } = wallRules(false), seen = seenIds();
    const r = await fn({ media_type: media, notes: B.notesForPicker(U.brief), limits: B.limitsText(U.brief), langs: U.brief.hard.langs, group: U.mode === "night", wall: "near", small: true,
      exclude: [...on].slice(0, 400), agreed: [...(U.agreed || [])].filter((id) => !on.has(id) && id.startsWith(media + ":")).slice(0, 300) }, "usher-pick");
    if (!ok0()) return false;
    if (r?.specific && r.need) {
      U.wish = { kind: r.kind || "other", look_for: r.look_for || "", need: r.need };
      logStep("wish", `read again: ${String(U.brief.notes.at(-1)?.text || "").slice(0, 80)} → need: ${r.need.need}`, (r.need.layers || []).map((l) => l.says), "need");
      for (const x of r.ids || []) if (x.why) U.why.set(x.id, x.why);
      const ids = (r.ids || []).map((x) => x.id).filter((id) => !on.has(id) && !seen.has(id)).slice(0, 10);
      if (ids.length) {
        const { data } = await sb.from("titles").select(WALL_COLS + ",overview").in("id", ids); if (!ok0()) return false;
        const by = new Map((data || []).map((t) => [t.id, t]));
        const rows = ids.map((id) => by.get(id)).filter((t) => t && ok(t)).slice(0, Math.max(0, (F.CAP || 40) + 8 - fun.all().length));
        joinWall(fun, rows, score);
      }
    }
  } catch (e) { console.warn("wish again:", e.message); }
  if (!ok0()) return false;
  return await rankBoost(still);
}
// titles that join a finished wall near the top
function joinWall(fun, rows, score = () => 0) {
  if (!rows.length) return;
  const rk = fun.rank(), top = Math.max(...rk.front.slice(0, 3).map((id) => rk.sc.get(id) || 0), 1);
  for (const t of rows) if (!S.titles.has(t.id)) S.titles.set(t.id, t);
  fun.addTitles(rows, new Map(rows.map((t, i) => [t.id, top - 0.05 * i + 0.2 * score(t)])));
  addTiles(rows); feelWall(rows.map((t) => t.id), fun);
}
async function fillWall({ fresh = false } = {}) {
  const gen = ++U.fillGen, stale = () => gen !== U.fillGen;
  U.wall = "filling"; U.fun = null; U.final = null; U.pre = null; U.why = new Map(); U.refill = false; U.wish = null; U.feelWish = null; U.busyMore = false; U.toldBusy = false;
  const grid = $("u-wall"); buildWall(grid, []); renderQ();
  fillSteps(0); narrateStart(gen);
  try {
    const { ok, score } = wallRules(fresh);
    const media = U.brief.media;
    // already agreed: the room's matches in Movie Night; your own Want and Maybe list in Just Me
    const agreedIds = (U.mode === "night" ? matchIds() : [...S.swipes.values()].filter((x) => x.status === "want" || x.status === "maybe").map((x) => x.title_id))
      .filter((id) => id.startsWith(media + ":"));
    U.agreed = new Set(agreedIds);
    const kindW = media === "tv" ? "series" : "films", wishW = (B.askText?.(U.brief) || (U.brief.notes || []).slice(-3).map((x) => x.text).join(" ")).slice(0, 220);
    narrate(`What they asked for: "${wishW}". First, their ${agreedIds.length ? `${agreedIds.length} saved ${kindW} are` : `${kindW} in the app are`} being checked for ones that truly fit.`);
    const base = { media_type: media, notes: B.notesForPicker(U.brief), limits: B.limitsText(U.brief), langs: U.brief.hard.langs, group: U.mode === "night" };
    // (Dec 24 2026) he said "very romantic, very comedy, English, Christmas" and the wall was built from "very romantic": the
    // reading waits until they've stopped talking, and starts again with all of it if they say more before it's back
    let near = null;
    for (let k = 0; k < 3; k++) {
      await wishSettled(stale); if (stale()) return { stale: true };
      openPre();
      const said = B.askText(U.brief), more = { on: false };
      base.notes = B.notesForPicker(U.brief); base.limits = B.limitsText(U.brief); base.langs = U.brief.hard.langs;
      const reading = fn({ ...base, wall: "near", small: true, agreed: agreedIds.slice(0, 400) }, "usher-pick");
      reading.catch(() => {});
      const grew = k < 2 ? (async () => { while (!stale() && !more.on) { if (B.askText(U.brief) !== said) return "grew"; await new Promise((r) => setTimeout(r, 250)); } return new Promise(() => {}); })() : new Promise(() => {});
      const got = await Promise.race([reading, grew]); more.on = true;
      if (stale()) return { stale: true };
      if (got !== "grew") { near = got; break; }
    }
    U.pendingNote = false;
    // (Dec 21 2026, owner: "find out what this person is talking about, and that is the thing which needs to be satisfied")
    // the core need the picker read from their words goes with every later call (more titles, questions, their answers),
    // and every title that joins is checked against it on the server. No model to check with: say so, show nothing unchecked.
    if (near?.busy) return { busy: true };
    U.wish = near?.specific ? { kind: near.kind || "other", look_for: near.look_for || "", need: near.need || null } : null;
    base.core_need = U.wish?.need || undefined;
    logStep("wish", `${(B.askText?.(U.brief) || "").slice(0, 120)} → need: ${U.wish?.need?.need || "-"}`, [], "need");
    if (U.wish?.need?.layers?.length) logStep("layers", U.wish.need.layers.map((l) => l.says).join(" + ") + (near.thin ? ` (only ${near.thin.fit} fit all; tightest: ${near.thin.says})` : ""), [], "need");
    U.feelWish = FE?.readWish((U.brief.ask?.length ? B.askText(U.brief) : (U.brief.notes || []).slice(-3).map((x) => x.text).join(". "))) || null;
    const rowsFor = async (ids) => {
      if (!ids.length) return [];
      const { data } = await sb.from("titles").select(WALL_COLS + ",overview").in("id", ids);
      const byId = new Map((data || []).map((t) => [t.id, t]));
      return ids.map((id) => byId.get(id)).filter(ok);
    };
    for (const x of near?.ids || []) if (x.why) U.why.set(x.id, x.why);
    const fits = (near?.ids || []).map((x) => x.id), fitsAg = fits.filter((id) => U.agreed.has(id));
    if (near?.specific && fits.length) narrate(`Reading the wish as: ${U.wish?.look_for || "what they said"}. ${fitsAg.length ? `${fitsAg.length} of their saved ones fit` : "None of their saved ones fit closely"}${fits.length > fitsAg.length ? `, and ${fits.length - fitsAg.length} more from the app` : ""}. They're landing on the wall now.`);
    // which agreed titles go first: the ones that fit what was said; all of them when nothing specific was said
    let first = await rowsFor(near?.specific === false ? [...fitsAg, ...agreedIds.filter((id) => !fitsAg.includes(id))] : fitsAg);
    if (near?.only_agreed && !first.length) first = await rowsFor(agreedIds);
    first = first.slice(0, F.START);
    if (stale()) return { stale: true };
    if (near?.only_agreed && first.length) {   // "pick from our matches": only those, however few
      await growWall(first, gen); if (stale()) return { stale: true };
      const sc = new Map(first.map((t, i) => [t.id, 1 - 0.5 * i / first.length + 0.4 * score(t)]));
      const qs = first.length > F.DONE_AT * 2 ? await writeQuestions(first, base) : [];
      if (stale()) return { stale: true };
      wallReady(first, sc, qs);
      return { from: first.length, only: true };
    }
    if (near?.specific === false) { await growWall(first, gen); return await startWall({ fresh, first, gen }); }   // vague: agreed first, the rest from taste
    let set = [...first, ...(await rowsFor(fits.filter((id) => !U.agreed.has(id))))].slice(0, F.START);
    if (stale()) return { stale: true };
    const nearN = set.length;
    // the questions for these start now, while the rest is found (owner, Dec 15 2026: no long silences)
    let earlyDone = false;
    const early = nearN >= 8 ? writeQuestions(set, base, { quiet: true }).finally(() => { earlyDone = true; }) : null;
    await growWall(set, gen); if (stale()) return { stale: true };
    preDots();
    let more = [];
    if (set.length < F.START) {
      fillSteps(1); narrate(`${nearN} on the wall so far. Now looking beyond the app for more ${kindW} like this, ones they may not know yet.`);
      const have = new Set(set.map((t) => t.id)), seen = seenIds();
      const avoid = [...set, ...[...seen].map((id) => S.titles.get(id)).filter(Boolean)].map(nameYear).slice(0, 150);
      base.notes = B.notesForPicker(U.brief);   // the spot on the map, if they've put one, steers this search
      const r = await fn({ ...base, wall: "fresh", need: F.START - set.length, avoid, kind: U.wish?.kind, look_for: U.wish?.look_for }, "usher-pick").catch(() => ({ cands: [], busy: true }));
      if (stale()) return { stale: true };
      more = (r?.cands || []).filter((t) => !have.has(t.id) && !seen.has(t.id) && ok(t)).slice(0, F.START - set.length);
      if (r?.busy) U.busyMore = true;
      set = [...set, ...more];
      if (more.length) narrate(`${more.length} more found from outside the app; they're joining the wall now.`);
      await growWall(more, gen); if (stale()) return { stale: true };
    }
    // (Dec 21 2026) too little fits: what does fit stays (no padding from their taste, which has nothing to do with the ask);
    // nothing at all: Usher says so
    if (!set.length) return near?.specific ? { none: true, busy: !!U.busyMore } : (buildWall(grid, []), await startWall({ fresh, gen }));
    const sc = new Map(set.map((t, i) => [t.id, (i < nearN ? 1 - 0.5 * i / nearN : 0.8 - 0.5 * (i - nearN) / (set.length - nearN)) + 0.4 * score(t) + (U.agreed.has(t.id) ? 0.3 : 0)]));
    let story;
    fillSteps(2); if (!earlyDone) narrate(`All ${set.length} are on the wall. Now reading every one of their stories to work out the best first question to ask.`);
    if (early) {
      $("u-count").innerHTML = `<b>${set.length}</b> found · reading the stories…`;
      story = await early;
      if (story.length && more.length) await tagMore(story, more, base);   // the ones found outside get the same questions
    } else story = await writeQuestions(set, base);
    if (stale()) return { stale: true };
    wallReady(set, sc, story);
    return { from: set.length, inApp: nearN, agreed: first.length, degraded: near?.degraded ? "rough" : false };
  } catch (e) {
    console.warn("fill:", e.message); if (stale()) return { stale: true };
    return { busy: true };   // (Dec 21 2026) never a wall that ignores the ask
  }
}
// questions written for this wish and this person (owner, Dec 15 2026): ~12, broad to specific, about the titles on the
// wall, with every title tagged; none if the picker can't (the fixed ones then step in, and Usher says so)
// (owner, Dec 16 2026: "it has to continuously speak up until all the movies load, and speak something relevant") the
// first wall takes ~50 s (find fits in the app, then outside it, then read their stories for questions). Usher talks it
// through: one piece of real news at a time (what it's looking for, where it's looking, the films as they land and why
// they fit), each sent only once it has finished its last line, so it never cuts itself off. No questions (an answer
// now would only start things over). When the first question is ready the talk-through stops, after the line it's on.
// (Dec 16 2026, owner: it said one line and then nothing) the news goes out whenever Usher has finished its line (room
// sound no longer holds it back), and if Usher has still said nothing for a few seconds a recorded line in its own voice
// fills the gap ("Now I'm looking a bit further…"), picked for the step on screen; its next live line queues after it.
const LOAD_CLIPS = [[0, 1], [0, 2], [1, 3], [1, 6], [2, 4], [2, 7], [-1, 5], [-1, 8]];   // [step (-1 any), clip no.]
const loadClip = (n) => `load1-Kore-en-${n}.m4a`;
// (Dec 16 2026, owner: "I would love to have at least one being played when that event starts… then I'll know that
// something is updating") each step starts with its own recording the moment it lights up: Usher finishes a sentence
// that is nearly done or fades out smoothly, and a recording still playing is let finish first. The step's second
// recording fills a real silence of 4 s, counted from the last sound heard (sending Usher news no longer resets it:
// in his try Usher didn't voice the news, and the resets kept every recording from playing).
const STEP_WAIT = [6000, 3000, 3000];   // how long a live sentence may run on before the step's recording: the first step waits for Usher's own opening line
function narrateStart(gen) {
  U.narr = { gen, q: [], said: new Set(), clips: new Set(), sentAt: Date.now(), clipping: null, mute: 0, missed: 0, heardAtSend: 0 };
  U.talk?.preloadClips?.([...LOAD_CLIPS.map(([, k]) => loadClip(k)), FIRST_Q_CLIP]);
  stepClip(0, 1200);   // a moment for Usher's own opening line to start, so it is let finish rather than dropped
  (async () => {
    await new Promise((r) => setTimeout(r, 2500));   // its own first line ("let me pull up what fits…") goes first, uncut
    while (U.narr?.gen === gen && U.wall === "filling" && U.talk) {
      await new Promise((r) => setTimeout(r, 300));
      const n = U.narr, t = U.talk;
      if (!n || n.gen !== gen || U.wall !== "filling" || !t) break;
      if (n.clipping) continue;   // a step's recording is on its way or playing: Usher's news waits for it
      const now = Date.now(), heard = t.lastHeard ? t.lastHeard() : now;
      // news Usher didn't say out loud: after two of those, news goes every 8 s at most (not every 3.5 s)
      if (n.heardAtSend && now - n.sentAt > 5000) { n.missed = heard > n.heardAtSend ? 0 : n.missed + 1; n.heardAtSend = 0; }
      if (t.isFree ? t.isFree() : false) {
        const fact = n.q[0] || spareFact(n);
        if (fact && now - n.sentAt > (n.missed >= 2 ? 8000 : 1500)) {
          const sent = t.nudgeIfFree(`(App, while the wall fills: ${fact} Say ONE short, natural sentence about this in your own words, warm, like thinking out loud with them. No question. Don't repeat anything you've already said. Don't mention the app or a wall.)`);
          if (sent) { n.sentAt = now; n.heardAtSend = heard || 1; if (n.q[0] === fact) n.q.shift(); continue; }
        }
      }
      // nothing heard from Usher for 4 s: the step's next recording (its live line, if one comes, queues after it)
      if (t.playClip && t.lastHeard && (U.lang || "en") === "en" && now - heard > 4000 && now - n.mute > 4000) {
        const step = U.fillStep ?? -1, c = LOAD_CLIPS.find(([s, k]) => (s === step || s === -1) && !n.clips.has(k)) || null;
        if (c) { n.clips.add(c[1]); if (await t.playClip(loadClip(c[1]))) logStep("load clip", `${c[1]} after a silence`, [], "app"); else n.mute = Date.now(); }
      }
    }
  })();
}
// the recording that opens step i, played at once (see above); one at a time, in step order
function stepClip(i, delay = 0) {
  const n = U.narr, t = U.talk;
  if (!n || i < 0 || !t?.playNow || (U.lang || "en") !== "en") return;
  const c = LOAD_CLIPS.find(([s, k]) => s === i && !n.clips.has(k));
  if (!c) return;
  n.clips.add(c[1]);
  const shown = Date.now(), prev = n.clipping || Promise.resolve();
  const run = prev.then(async () => {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (U.narr !== n || U.wall !== "filling" || U.talk !== t) return;
    if (await t.playNow(loadClip(c[1]), { waitMs: STEP_WAIT[i] ?? 3000, clipWaitMs: 15000 }))
      logStep("load clip", `${c[1]} at "${FILL_STEPS[i]}", ${((Date.now() - shown) / 1000).toFixed(1)} s after the step began`, [], "app");
    await new Promise((r) => setTimeout(r, 400));
    while (U.narr === n && t.isPlayingClip?.()) await new Promise((r) => setTimeout(r, 200));   // Usher's news waits until it has ended
  }).catch(() => {});
  n.clipping = run;
  run.finally(() => { if (n.clipping === run) n.clipping = null; });
}
const narrate = (fact) => { if (U.narr && U.wall === "filling") U.narr.q.push(fact); };
function spareFact(n) {   // no news right now: a film on the wall not talked about yet, in wall order (best fits first)
  for (const el of $("u-wall")?.children || []) {
    const id = el.dataset.id; if (!id || n.said.has(id)) continue;
    const t = S.titles.get(id); if (!t) continue;
    n.said.add(id);
    const why = U.why?.get(id), plot = String(t.overview || "").slice(0, 120);
    return `${t.title}${t.year ? ` (${t.year})` : ""} [${shortId(id)}] is one of them${why ? `, because: ${why}` : plot ? `. Its story: ${plot}` : ""}${U.agreed?.has(id) ? " (it's on their own saved list)" : ""}.`;
  }
  return null;
}
// the three steps of the first load, shown under the count while Usher talks them through (-1: gone)
const FILL_STEPS = ["Checking your list", "Looking further", "Reading the stories"];
function fillSteps(i) {
  if (i > 0 && i !== U.fillStep) stepClip(i);
  U.fillStep = i;
  let el = $("u-steps");
  if (i < 0) { el?.remove(); return; }
  if (!el) { const c = $("u-count"); if (!c) return; el = document.createElement("div"); el.id = "u-steps"; el.className = "u-steps"; el.setAttribute("role", "status"); c.insertAdjacentElement("afterend", el); }
  el.innerHTML = FILL_STEPS.map((s, k) => `<span class="fs${k < i ? " done" : k === i ? " on" : ""}">${k < i ? "✓ " : k === i ? "<i></i>" : ""}${s}</span>`).join("");
}
const qLine = (t, n = 160) => `${t.title} (${t.year || "?"}${(t.genres || []).length ? "; " + t.genres.slice(0, 2).join("/") : ""}): ${String(t.overview || "").slice(0, n)}`;
async function withPlots(titles) {
  const miss = titles.filter((t) => t.overview === undefined && !String(t.id).startsWith("x")).map((t) => t.id);
  if (miss.length) try {
    const { data } = await sb.from("titles").select("id,overview").in("id", miss.slice(0, 120));
    const by = new Map((data || []).map((r) => [r.id, r.overview || ""]));
    for (const t of titles) if (by.has(t.id)) t.overview = by.get(t.id);
  } catch { /* titles without plots still get questions from their names */ }
  return titles;
}
const tasteForQs = () => { if (U.mode === "night") return {}; try { const t = tasteFor(U.brief.media); return { loved: t.loved, meh: t.meh, disliked: t.disliked }; } catch { return {}; } };
const toQs = (list) => (list || []).map((q) => ({ question: q.question, answers: q.answers, level: q.level, source: q.source, tags: new Map(Object.entries(q.tags || {})) }));
async function writeQuestions(set, base, { quiet = false } = {}) {
  try {
    if (!quiet) $("u-count").innerHTML = `<b>${set.length}</b> found · reading the stories…`;
    const titles = (await withPlots(set.slice(0, F.START))).map((t) => ({ id: t.id, line: qLine(t, 120) }));
    const r = await fn({ ...base, wall: "traits", count: 6, titles, look_for: U.wish?.look_for, kind: U.wish?.kind, taste: tasteForQs() }, "usher-pick");
    return toQs(r?.questions);
  } catch (e) { console.warn("questions:", e.message); return []; }
}
async function tagMore(qs, titles, base) {
  try {
    const rows = (await withPlots(titles)).map((t) => ({ id: t.id, line: qLine(t) }));
    const r = await fn({ ...base, wall: "tag", titles: rows, questions: qs.map((q) => ({ question: q.question, answers: q.answers })) }, "usher-pick");
    for (const [id, str] of Object.entries(r?.tags || {})) qs.forEach((q, k) => { const v = Number(String(str)[k]); if (Number.isInteger(v) && v >= 0 && v < q.answers.length) q.tags.set(id, [v]); });
  } catch (e) { console.warn("tag:", e.message); }
}
// the next question, prepared ahead (owner, Dec 15 2026: "how can this be fast?"): while a question is on screen, the picker
// writes fresh ones for what each answer would leave, so the one that matches is usually ready the moment they answer. If
// it isn't, the phone asks the best of the ones written up front at once, and the fresh ones join for the questions after.
function prepareAhead() {
  const fun = U.fun, q = fun?.open();
  if (!q || q.offer || q.open || U.final || !U.ahead) return;
  const base = { media_type: U.brief.media, notes: B.notesForPicker(U.brief), group: U.mode === "night", core_need: U.wish?.need || undefined };
  for (const o of q.options) {
    const key = q.id + "|" + o.label; if (U.ahead.has(key)) continue;
    const ids = fun.preview(o.label); if (ids.length < 6) continue;
    const slot = { qs: null }; U.ahead.set(key, slot);
    (async () => {
      const ts = await withPlots(ids.slice(0, 30).map((id) => fun.titles.get(id) || S.titles.get(id)).filter(Boolean));
      const r = await fn({ ...base, wall: "next", titles: ts.map((t) => ({ id: t.id, line: qLine(t, 120) })), answered: [`${q.question} → ${o.label}`, ...fun.asked(11)],
        look_for: U.wish?.look_for, kind: U.wish?.kind, taste: tasteForQs() }, "usher-pick");
      slot.qs = toQs(r?.questions);
      if (U.fun === fun && q.chosen?.has(o.label)) addQs(slot.qs);   // answered already: they count from the next question on
    })().catch((e) => console.warn("ahead:", e.message));
  }
}
// every question shown and every answer, kept so the questions can be checked later (owner, Dec 15 2026)
function logStep(kind, text, options = [], source = null) {
  try { sb.from("usher_steps").insert({ room_id: S.room?.id || null, mode: U.mode, kind, text: String(text).slice(0, 200), options, left_count: U.fun ? U.fun.alive().length : null, source }).then(() => {}, () => {}); } catch { /* best effort */ }
}
function makeTile(grid, t) {
  if (!S.titles.has(t.id)) S.titles.set(t.id, t);
  grid.insertAdjacentHTML("beforeend", wallEl(t.id));
  const el = grid.lastElementChild;
  el.querySelector("img").dataset.src = poster(t.poster_path, "w185");
  el.querySelector(".wt-cap").textContent = t.title;
  el.querySelector(".wt-ag").textContent = U.agreed?.has(t.id) ? agMark() : "";
  el.querySelector(".wt-lib").textContent = LIB_MARK[U.libMarks?.get(t.id)] || "";
  el.onclick = () => wallTap(el);
  return el;
}
// titles that join a finished wall (new fits): added hidden, then paintWall puts them in place
function addTiles(titles) {
  const grid = $("u-wall"), have = new Set([...grid.children].map((e) => e.dataset.id));
  for (const t of titles) if (!have.has(t.id)) makeTile(grid, t).classList.add("hide");
  trickle(grid);
}
// tiles join the wall one after another and the count goes up (instant with reduced motion)
async function growWall(titles, gen = U.fillGen) {
  const grid = $("u-wall"), count = $("u-count");
  for (const t of titles) {
    if (gen !== U.fillGen) return;   // a newer fill took over
    const el = makeTile(grid, t);
    const n = grid.children.length; grid.dataset.from = grid.dataset.left = n;
    count.innerHTML = `<b>${n}</b> found`;
    if (!RM.matches) { el.classList.add("back"); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove("back"))); await new Promise((r) => setTimeout(r, 22)); }
  }
  trickle(grid);
}
// what's on the wall, in order: up front first, then the rest (dimmed); at the end only the picks
const wallIds = () => U.final ? [...U.final.picks, U.final.surprise].filter(Boolean) : U.fun.all();
const snapFront = () => U.fun ? new Set(U.fun.alive()) : new Set();
// what moved since `was` (the titles up front before), in words for Usher to react to
function movedText(was) {
  const now = U.fun.alive(), nowS = new Set(now);
  const up = now.filter((id) => !was.has(id)).length, back = [...was].filter((id) => !nowS.has(id)).length;
  const neu = U.fun.fresh().length;
  const bits = [];
  if (back) bits.push(`${back} moved to the back`);
  if (up) bits.push(`${up} came up front`);
  if (neu) bits.push(`${neu} new ${neu === 1 ? "one" : "ones"} that fit joined`);
  return `(${bits.length ? bits.join(", ") : "the order changed a little"}; ${now.length} up front of ${U.fun.all().length}.)`;
}
function funState(was) { return { front: U.fun.alive().length, of: U.fun.all().length, answers: U.fun.answers(), moved: was ? movedText(was) : "" }; }
function funNext() {
  const q = U.fun.open();
  if (!q) return "Say something short.";
  if (hushed()) return "Say \"Got it\" or nothing at all: the next question is on their screen (they tap, type or say the answer). Don't read it out, don't ask anything, don't tell them to type.";
  const name = (id) => S.titles.get(id)?.title || U.fun.titles.get(id)?.title;
  if (q.offer) {
    const p = offerPicks(q), top = p.picks.map(name).filter(Boolean), sur = name(p.surprise), all = top.length + (sur ? 1 : 0);
    return `Say this out loud now: Usher's top ${top.length === 1 ? "pick" : top.length} (${top.join(", ")}) ${top.length === 1 ? "is" : "are"} on screen now, shown big${sur ? `, with one more as a surprise (${sur})` : ""}. ${ONLY_THESE(all)} They most likely haven't seen these, so for each say in a few words what it is (its story and feel), never only its name, and never ask them to compare or judge films by name; then ask in one short sentence if they're happy with these or want to keep going (buttons "These look good" / "Keep going"). Don't push. If they say keep going, show others or anything like it, call answer with "Keep going"; if they're happy, call answer with "These look good".`;
  }
  if (q.open && q.waiting) return "Say ONE short line now that you're looking at what's left (like \"Let me see what tells these apart…\"). Don't ask a question yet: the app sends the next question in a few seconds.";
  if (q.open && q.about) return `They wanted to keep going past ${q.about.map(name).filter(Boolean).join(", ")}. Ask now, out loud, in one short sentence, what isn't quite right about those (too heavy? not the right story?). Pass what they say to update_brief; those titles move behind the others.`;
  if (q.open) return "Say ONE short line now that you're looking at what's left. Don't ask a question: the app shows the next question in a few seconds.";
  return `Ask this now, out loud, in one short sentence: "${q.question}" (answers on the card: ${q.options.map((o) => o.label).join(" / ")}). You may start with a few words on what moved.`;
}
const IDK = /^\s*(i\s*don'?t\s*know|idk|no\s*idea|not\s*sure|anything|whatever|nothing|dunno|any)\b/i;
const sameFront = (was) => { const now = U.fun.alive(); return now.length === was.size && now.every((id) => was.has(id)); };
// (Dec 16 2026) when the questions stop helping, the kinds of question people can answer without knowing what they
// want (Stitch Fix shows instead of asking, Akinator guesses and carries on, critiquing recommenders take "like this, but").
// One at a time, in this order, round and round; each is built from the wall as it is now.
const PIVOTS = ["pair", "guess", "evening", "avoid", "anchor"];
const EVENING = [
  { question: "How much energy do you have tonight?", options: ["Wide awake", "A bit tired", "Half asleep"] },
  { question: "How much attention will you give it?", options: ["Full attention", "Half on my phone"] },
  { question: "Laugh or cry tonight?", options: ["Laugh", "A good cry", "Neither, just gripped"] },
];
const tOf = (id) => S.titles.get(id) || U.fun?.titles.get(id) || null;
// a film they've seen and liked that's closest by kind to the titles up front (shared genres, then language and era);
// in Movie Night one that others in the room have seen too comes first. Null when they've marked none as seen.
function seenAnchor(pool, skip = new Set()) {
  const mine = [...S.swipes.values()].filter((x) => x.status === "watched" && x.liked === true && x.titles?.id && x.titles.media_type === U.brief.media && !skip.has(x.titles.id));
  if (!mine.length) return null;
  const top = pool.slice(0, 6).map(tOf).filter(Boolean); if (!top.length) return null;
  const others = U.mode === "night" ? S.members.filter((m) => m.id !== S.user.id) : [];
  const score = (t) => {
    let s = 0;
    for (const w of top) { const g = new Set(w.genres || []); s += (t.genres || []).filter((x) => g.has(x)).length + (w.original_language === t.original_language ? 0.5 : 0)
      + (Math.abs((w.year || 2000) - (t.year || 2000)) <= 10 ? 0.3 : 0); }
    if (others.length) s += 3 * others.filter((m) => swipeOf(m.id, t.id)?.status === "watched").length / others.length;
    return s + Math.random() * 0.2;
  };
  return mine.map((x) => x.titles).sort((a, b) => score(b) - score(a))[0] || null;
}
// (Dec 16 2026, owner: "if I knew what to look for, I would ask you") there is always one of these to ask: when every
// kind has been used up, the films already paired or guessed come round again rather than an empty open question
function makePivot() {
  const p = makePivot1(); if (p) return p;
  if (U.pivotUsed) { U.pivotUsed.pairs.clear(); U.pivotUsed.guessed.clear(); }
  return makePivot1();
}
function makePivot1() {
  const fun = U.fun; if (!fun) return null;
  U.pivotUsed = U.pivotUsed || { pairs: new Set(), guessed: new Set(), ev: 0, avoid: false, anchors: new Set() };
  const used = U.pivotUsed, front = fun.alive(), pool = (front.length >= 2 ? front : fun.all()).slice(0, 12);
  for (let k = 0; k < PIVOTS.length; k++) {
    const kind = PIVOTS[(U.pivots || 0) % PIVOTS.length]; U.pivots = (U.pivots || 0) + 1;
    const mk = (question, labels, ids = null, extra = {}) => ({ facet: "pivot" + U.pivots, pivot: kind, source: "pivot:" + kind, question,
      options: labels.map((label) => ({ label })), ids, ...extra });
    if (kind === "pair" && pool.length >= 2 && F.traitLabel) {
      // (Dec 16 2026, owner: "can't judge a movie I haven't seen") the two films are described by what they are and their
      // story, never by title or poster: a film on the wall is one they haven't seen
      const a = pool.find((id) => ![...used.pairs].some((p) => p.includes(id))) || pool[0], ta = tOf(a); if (!ta) continue;
      const diff = (id) => { const t = tOf(id); if (!t) return -1; const g1 = new Set(ta.genres || []), g2 = t.genres || [];
        const shared = g2.filter((g) => g1.has(g)).length, all = new Set([...g1, ...g2]).size || 1;
        return (1 - shared / all) + Math.min(1, Math.abs((t.year || 2000) - (ta.year || 2000)) / 30) + (t.original_language !== ta.original_language ? 0.5 : 0); };
      const b = pool.filter((id) => id !== a && !used.pairs.has(a + "|" + id) && F.traitLabel(tOf(id), ta) !== F.traitLabel(ta, tOf(id))).sort((x, y) => diff(y) - diff(x))[0], tb = tOf(b);
      if (!tb) { used.pairs.add(a + "|"); continue; }
      used.pairs.add(a + "|" + b);
      const la = F.traitLabel(ta, tb), lb = F.traitLabel(tb, ta);
      return mk("Which sounds better tonight?", [la, lb, "Neither"], { [la]: a, [lb]: b }, { hooks: { [la]: F.hookOf(ta, U.why?.get(a)), [lb]: F.hookOf(tb, U.why?.get(b)) } });
    }
    if (kind === "guess") {
      // (Dec 16 2026, owner) "Something like X?" only names a film they've SEEN and liked (in Movie Night, one others in the
      // room have seen too comes first), the closest to what's up front by kind; none seen: this kind is skipped
      const anchor = seenAnchor(pool, used.guessed); if (!anchor) continue;
      used.guessed.add(anchor.id); if (!S.titles.has(anchor.id)) S.titles.set(anchor.id, anchor);
      return mk(`Something like ${anchor.title}, which you've seen?`, ["Yes, like that", "Lighter", "Darker", "Newer", "Less known"], { _: anchor.id }, { seen: true });
    }
    if (kind === "evening" && used.ev < EVENING.length) { const e = EVENING[used.ev++]; return mk(e.question, e.options); }
    if (kind === "avoid" && !used.avoid) { used.avoid = true; return mk("What would ruin tonight?", ["Too slow", "Too sad", "Too long", "Subtitles", "Too violent"]); }
    if (kind === "anchor") {
      const mine = [...S.swipes.values()].filter((x) => x.titles?.media_type === U.brief.media && x.titles?.id && !used.anchors.has(x.titles.id));
      // (Dec 16 2026, owner) only films they've seen and liked: a Want title is one they haven't seen
      const pick = mine.filter((x) => x.status === "watched" && x.liked === true);
      const four = pick.sort(() => Math.random() - 0.5).slice(0, 4).map((x) => x.titles); if (four.length < 2) continue;
      four.forEach((t) => { used.anchors.add(t.id); if (!S.titles.has(t.id)) S.titles.set(t.id, t); });
      const ids = {}; four.forEach((t) => { ids[t.title] = t.id; });
      return mk("Pick one you loved lately", [...four.map((t) => t.title), "None of these"], ids);
    }
  }
  return null;
}
// what a pivot answer means: moves that can be made at once, and their words for the picker (read in the background)
function pivotApply(q, label) {
  const fun = U.fun, ids = q.ids || {}, name = (id) => tOf(id)?.title || "that one";
  if (q.pivot === "pair") {
    const both = Object.values(ids);
    if (label === "Neither") { fun.keep([], [], both); return `Neither ${name(both[0])} nor ${name(both[1])} appeals tonight`; }
    const pick = ids[label], other = both.find((id) => id !== pick);
    fun.keep([pick], [pick], []); return `From the descriptions, ${label} (${name(pick)}) sounds better tonight than ${name(other)}`;
  }
  if (q.pivot === "guess") {
    const g = ids._, t = tOf(g) || {};
    if (q.seen) {   // the anchor is a film they've seen, not one on the wall: move up the wall's titles most like it
      const near = (id) => { const w = tOf(id); const g = new Set(t.genres || []); return (w?.genres || []).filter((x) => g.has(x)).length; };
      if (label === "Yes, like that") { const like = fun.all().filter((id) => near(id) > 0).sort((x, y) => near(y) - near(x)).slice(0, 12); if (like.length) fun.keep(like, like, []); return `Something like ${t.title} (they've seen it and liked it)`; }
    } else if (label === "Yes, like that") { fun.keep([g], [g], []); return `Something like ${t.title}`; }
    if (label === "Newer") { const newer = fun.all().filter((id) => (tOf(id)?.year || 0) > (t.year || 0)); if (newer.length) fun.keep(newer.slice(0, 15), newer.slice(0, 15), []); }
    return `Like ${t.title}${q.seen ? " (seen it)" : ""}, but ${label.toLowerCase()}`;
  }
  if (q.pivot === "avoid") return `Would ruin tonight: ${label.toLowerCase()}`;
  if (q.pivot === "anchor") return label === "None of these" ? null : `Loved ${label} lately; something in that spirit`;
  return `${q.question} → ${label}`;
}
// (Dec 16 2026, owner: "I want something new", then a 1974 film came back as number 1) the plain facts the picker found in
// their words (how recent, how long, language, genres ruled out) become limits: titles that break them leave the running
// (still on the wall, never picked or asked about), the open card is redone if it shows one, and when fewer than 3 are
// left the app finds more that meet them before anything is offered. Mood and story stay with the picker, by meaning.
// (Dec 24 2026) "Laughing my ass out" had banned Drama, Romance, Family and History: only their own "no <genre>" bans one
function saidNo(genre, note = "") {
  if (!ST) return false;
  const lines = (U.lines || []).filter((l) => l.role === "you").slice(-8).map((l) => l.text);
  return ST.namedBan([note, ...lines, ST.ownWords(U.brief?.notes)].join(" | "), genre);
}
function applyLimits(lim, fun) {
  // (Dec 16 2026) a genre they came for is never ruled out by the picker's reading of a later answer ("no Comedy" turned
  // up after Keep going when he'd asked for an absurd comedy); they can still rule it out themselves, by voice
  if (Array.isArray(lim?.never_genres)) lim = { ...lim, never_genres: lim.never_genres.filter((g) => !B.clashesWithAsk?.(U.brief, g)) };
  if (Array.isArray(lim?.never_genres)) lim = { ...lim, never_genres: lim.never_genres.filter((g) => saidNo(g)) };
  const before = B.limitsText(U.brief);
  B.applyPatch(U.brief, lim);
  const now = B.limitsText(U.brief); if (now === before) return;
  saveBrief(); renderBrief(); logStep("limits", now || "none", [], "picker");
  afterLimits(fun);
}
async function afterLimits(fun) {
  if (U.fun !== fun || U.final) return;
  const ok = (id) => !id || !fun.titles.has(id) || fun.limits(fun.titles.get(id));
  if (fun.alive().length < 3) await findMore(fun);
  if (U.fun !== fun || U.final) return;
  const q = fun.open();
  if (q?.offer && !q.shown) q.top = fun.alive().slice(0, 3);   // (Dec 19 2026) once on screen (and said), the offered 4 stay as they are
  else if (q?.pivot && Object.values(q.ids || {}).some((id) => !ok(id))) { const p = makePivot(); if (p) fun.swapLast(p); }
  paintWall(); renderQ(); nightWall();
}
// fewer than 3 up front: more that fit (and meet their limits) join before the next question or offer; "Finding more
// films that fit…" shows meanwhile. Gives up after ~20 s so the questions never stall.
async function findMore(fun) {
  if (U.finding || !fun) return;
  U.finding = true; renderQ();
  const until = Date.now() + 20000;
  try {
    while (U.moreBusy && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    for (let k = 0; k < 2 && Date.now() < until && U.fun === fun && !U.final && fun.alive().length < 3; k++) {
      const before = fun.all().length;
      await Promise.race([addMore({ need: 8 }), new Promise((r) => setTimeout(r, Math.max(0, until - Date.now())))]);
      if (fun.all().length === before) break;
    }
  } finally { U.finding = false; if (U.fun === fun) renderQ(); }
}
function pivotBoost() {
  const fun = U.fun; if (!fun) return;
  busyWhile(rankBoost(() => U.fun === fun)).then(() => { if (U.fun !== fun || U.final) return; paintWall(); renderQ(); nightWall(); maybeAddMore(); });
}
// after any change: repaint, then the next question (an offer, a written question or an open one)
async function funAfter(was) {
  const fun = U.fun;
  if (!U.final && !fun.open() && fun.alive().length < 3 && U.foundAt !== fun.signals()) {
    U.foundAt = fun.signals(); await findMore(fun);
    if (U.fun !== fun) return { ok: true, next: "" };
  }
  let q = U.fun.nextQuestion();
  // (Dec 16 2026, owner: "I don't know what I want, that's why I'm here") two answers in a row that moved nothing, or
  // nothing written to ask: another kind of question (there is no open "What else matters?" question)
  if (q && !q.offer && !q.about && !q.map && !q.meet && ((U.flat || 0) >= 2 || (q.open && !q.waiting))) { const p = makePivot(); if (p) { q = U.fun.swapLast(p) || q; U.flat = 0; } }
  paintWall(); renderQ(); nightWall(); prepareAhead();
  if (q?.open && q.waiting) waitForQuestions(q);
  return { ok: true, ...funState(was), next: funNext() };
}
function addQs(qs) { if (!qs?.length || !U.fun) return; U.qsAll.push(...qs); U.fun.addQuestions(qs, { lead: 0.05 }); }
async function funAnswer(label, via) {
  if (!U.fun) return { error: "There's no question on screen. Use update_brief with what they said." };
  const q = U.fun.open();
  if (!q) return { error: "There's no question open. Use update_brief with what they said, or recommend." };
  if (q.open) return { error: "The card has an open question: pass what they said with update_brief (note)." };
  const raw = String(label || "").trim(), any = raw === "*" || /^(any|doesn'?t matter|either)$/i.test(raw);
  if (q.offer) {   // "These look good" ends it; anything else carries on
    const yes = !any && /look good|happy|yes|these|done|ok/i.test(raw) && !/keep|more|go on|no\b/i.test(raw);
    U.fun.answer(yes ? "These look good" : "Keep going");
    logStep("answer", `${q.question} → ${yes ? "these look good" : "keep going"}`, [], via || null);
    if (yes) { const r = await funFinish(offerPicks(q)); if (r?.picks) r.then_ask = ASK_WANTS(r.picks); return r; }
    U.flat = 0;
    return await funAfter(snapFront());
  }
  const was = snapFront();
  const r = U.fun.answer(any ? "*" : label);
  if (!r) return { error: `"${label}" isn't one of the answers on the card (${q.options.map((o) => o.label).join(" / ")}). If they said something else, use update_brief with their words.` };
  addQs(U.ahead?.get(q.id + "|" + r.label)?.qs);   // the deeper questions written ahead for this answer
  logStep("answer", `${q.question} → ${r.label === "*" ? "doesn't matter" : r.label}`, [], via || null);
  const note = q.pivot ? (r.label === "*" ? null : pivotApply(q, r.label)) : `${q.question} → ${r.label === "*" ? "doesn't matter" : r.label}`;
  if (note) { q.note = note; B.applyPatch(U.brief, { note }); saveBrief(); renderBrief(); }
  U.flat = q.pivot ? 0 : r.label === "*" || sameFront(was) ? (U.flat || 0) + 1 : 0;
  const after = await funAfter(was);
  if (q.pivot && note) pivotBoost();
  else if (r.label !== "*") maybeAddMore();
  return after;
}
async function funFinish(lock = null) {
  if (!U.fun) return await uRecommend();
  U.final = U.fun.finish();
  if (lock) U.final = { ...U.final, picks: [...lock.picks], surprise: lock.surprise, surpriseCut: false };
  const ids = [...U.final.picks, U.final.surprise].filter(Boolean);
  // (Dec 19 2026, owner: it kept saying it was waiting for the picks to load while they were on screen) the picks show at
  // once and Usher is told exactly those, from the titles the wall already has; a title that came from outside the app
  // is added to it in the background (it no longer holds the answer back)
  paintWall(); renderQ(); nightWall();
  const full = ids.map(tOf).filter(Boolean);
  for (const id of ids) if (!S.titles.get(id) || S.titles.get(id).fresh) ensureTitle(id).catch(() => {});
  const why = U.fun.answers().map((x) => x.split(" → ")[1]).join(", ");
  return { ok: true, final: true, of: U.fun.all().length,
    picks: full.map((t) => ({ ...briefT(t), why: U.why.get(t.id) || why || "high on your list", ...(t.id === U.final.surprise ? { surprise: true } : {}) })),
    say: `These are Usher's picks, on screen now. ${ONLY_THESE(full.length)} Say a few words on each, out loud, on why it fits what they asked for; call the one marked surprise the surprise. Then ask which one. If they'd rather keep going (they can say so or tap Keep going), that's fine: what they say next goes into update_brief and the wall comes back.` };
}
// their own words mid-way: the picker reads the titles up front (and the best of the rest) and says which fit and which
// clearly clash; fits move up, clashes move back, nothing is removed. One shorter try if the first doesn't answer.
async function rankBoost(still = null) {
  const all = U.fun.all(); if (all.length < 2) return true;
  const rk = U.fun.rank(), ids = [...rk.front.slice(0, 30), ...rk.back.slice(0, Math.max(6, 30 - rk.front.length))].slice(0, 36);
  const rowsOf = (n, plot) => ids.slice(0, n).map((id, i) => { const t = S.titles.get(id) || U.fun.titles.get(id);
    return { i, line: `${t.title} (${t.year || "?"}; ${(t.genres || []).slice(0, 3).join("/")}; ${LANGN[t.original_language] || t.original_language}${t.runtime && t.media_type === "movie" ? `; ${t.runtime} min` : ""})${plot && t.overview ? ": " + String(t.overview).slice(0, plot) : ""}` }; });
  $("u-wall").classList.add("busy");
  const people = U.mode === "night" ? S.members.map((m) => `${m.name?.split(" ")[0] || "Someone"}${m.note ? `: "${m.note}"` : ""}`) : [];
  try {
    for (const [n, plot] of [[36, 110]]) {
      try {
        const fun = U.fun;
        const r = await fn({ media_type: U.brief.media, notes: B.notesForPicker(U.brief), rank: rowsOf(n, plot), kind: U.wish?.kind, core_need: U.wish?.need || undefined, soft: true, group: U.mode === "night", people,
          read_limits: true, limits_now: B.limitsText(U.brief) }, "usher-pick");
        if (r?.limits && Object.keys(r.limits).length && U.fun === fun && (!still || still())) applyLimits(r.limits, fun);
        if (!r || r.error || !Array.isArray(r.fits)) throw new Error(r?.error || "no answer");
        const fits = r.fits.map((i) => ids[i]).filter(Boolean), against = (r.against || []).map((i) => ids[i]).filter((id) => id && !fits.includes(id));
        for (const [k, v] of Object.entries(r.why || {})) if (ids[k]) U.why.set(ids[k], v);
        if ((fits.length || against.length) && (!still || still())) U.fun.keep(fits, fits, against);
        U.toldBusy = false;
        return true;
      } catch (e) {
        console.warn("rank:", e.message);
        // (Dec 21 2026, owner: his typed answers did nothing while Gemini was overloaded, and nobody told him)
        if (!U.toldBusy) { U.toldBusy = true; logStep("busy", "Gemini didn't answer: their words couldn't be read", [], "app"); uSay("(App: Google's AI is overloaded right now, so what they just said couldn't be used yet. Tell them in one short sentence and ask them to say it again in a moment.)"); }
      }
    }
    return false;
  } finally { $("u-wall").classList.remove("busy"); }
}
// no written question tells the titles up front apart: Usher says a short line while the picker writes a few for exactly
// those (Dec 15 2026, owner: a stand-in question replaced seconds later felt like being cut off). When they arrive, the
// best one is asked; if none is ready in WAIT_QS_MS (or none helps), Usher asks an open question instead. A question
// Usher has already said out loud is never swapped: new ones wait for the next turn.
const WAIT_QS_MS = 12000;
function waitForQuestions(q) {
  const fun = U.fun; if (!fun) return;
  askFresh(() => { if (U.fun === fun && fun.open() === q && q.waiting) openNow(q); });
  setTimeout(() => { if (U.fun === fun && fun.open() === q && q.waiting) openNow(q); }, WAIT_QS_MS);
}
// (Dec 16 2026, owner: "can we not just delete the existence of that question itself?") there is no open question any
// more: nothing written helps, so another kind of question with answers to tap; if even that can't be built (an empty
// wall), the thinking line stays while more films are found and questions written again
function openNow(q) {
  const fun = U.fun; if (!fun || fun.open() !== q) return;
  const p = makePivot();
  if (p && fun.swapLast(p)) { renderQ(); nightWall(); return; }
  if ((q.tries = (q.tries || 0) + 1) > 2) return;
  (async () => {
    if (fun.alive().length < 3) await findMore(fun);
    if (U.fun === fun && fun.open() === q && q.waiting) waitForQuestions(q);
  })();
}
function askFresh(none = null) {
  const fun = U.fun; if (!fun || U.askingFresh === fun.qid) return;
  const ids = fun.alive().slice(0, 60); if (ids.length < 2) { none?.(); return; }
  U.askingFresh = fun.qid;
  (async () => {
    const ts = await withPlots([...ids, ...fun.rank().back.slice(0, Math.max(0, 12 - ids.length))].map((id) => fun.titles.get(id) || S.titles.get(id)).filter(Boolean));
    if (ts.length < 6) return none?.();
    const r = await fn({ media_type: U.brief.media, notes: B.notesForPicker(U.brief), group: U.mode === "night", core_need: U.wish?.need || undefined, wall: "next", titles: ts.map((t) => ({ id: t.id, line: qLine(t) })),
      answered: fun.asked(12), look_for: U.wish?.look_for, kind: U.wish?.kind, taste: tasteForQs() }, "usher-pick");
    if (U.fun !== fun) return;
    addQs(toQs(r?.questions));
    const q = fun.open();
    if (q?.open && q.waiting && fun.bestWritten()) {   // still on the short line: ask a written one now
      fun.skipOpen(); const r2 = await funAfter();
      if (U.talk) uSay(`(App: ${r2.next})`);
    } else if (q?.open && q.waiting) none?.();
  })().catch((e) => { console.warn("fresh questions:", e.message); none?.(); }).finally(() => { if (U.askingFresh === fun.qid) U.askingFresh = null; });
}
// (owner, Dec 15 2026: "movies can be added too after finding out more info") after an answer or their own words, look
// for titles that fit everything said so far and aren't on the wall yet: in the app first, then outside it. Up to 6 join
// each time, up front and marked New; they get the same written questions' tags in the background. One search at a time.
// (Dec 15 2026, owner: "it keeps on adding movies again and again") only when fewer than F.ADD_BELOW are up front, a few
// at a time, and never past F.CAP on the wall
function maybeAddMore() {
  const fun = U.fun; if (!fun || U.final) return;
  if (fun.alive().length >= (F.ADD_BELOW || 8) || fun.all().length >= (F.CAP || 40)) return;
  addMore();
}
async function addMore({ need = 0 } = {}) {
  const fun = U.fun; if (!fun || !U.wish) return;
  if (U.moreBusy) { U.moreAgain = true; return; }
  U.moreBusy = true;
  try {
    const { ok, score } = wallRules(false), media = U.brief.media, on = new Set(fun.order), seen = seenIds();
    const base = { media_type: media, notes: B.notesForPicker(U.brief), limits: B.limitsText(U.brief), langs: U.brief.hard.langs, group: U.mode === "night", core_need: U.wish.need || undefined };
    const room = Math.min(need || F.ADD_N || 3, (F.CAP || 40) - fun.all().length); if (room <= 0) return;
    const r = await fn({ ...base, wall: "near", more: true, small: true, look_for: U.wish.look_for, kind: U.wish.kind, exclude: [...on].slice(0, 400),
      agreed: [...U.agreed].filter((id) => !on.has(id) && id.startsWith(media + ":")).slice(0, 300) }, "usher-pick");
    if (U.fun !== fun) return;
    if (r?.need && U.wish) { U.wish.need = r.need; base.core_need = r.need; }   // layers read again with the new answers
    let ids = (r?.ids || []).map((x) => x.id).filter((id) => !on.has(id) && !seen.has(id));
    for (const x of r?.ids || []) if (x.why) U.why.set(x.id, x.why);
    let rows = [];
    if (ids.length) { const { data } = await sb.from("titles").select(WALL_COLS + ",overview").in("id", ids.slice(0, 12)); const by = new Map((data || []).map((t) => [t.id, t])); rows = ids.map((id) => by.get(id)).filter((t) => t && ok(t)); }
    if (rows.length < 3) {   // few in the app: a few fresh ones from outside it
      const avoid = [...on].map((id) => fun.titles.get(id)).filter(Boolean).map(nameYear).slice(0, 150);
      const f2 = await fn({ ...base, wall: "fresh", need: room + 2, avoid, kind: U.wish.kind, look_for: U.wish.look_for }, "usher-pick");
      if ((f2?.busy || r?.busy) && !U.toldBusy) { U.toldBusy = true; logStep("busy", "Gemini didn't answer: no films added", [], "app"); uSay("(App: Google's AI is overloaded right now, so no new films could be checked and added; what's on screen still fits. Say that in one short sentence.)"); }
      if (U.fun !== fun) return;
      rows.push(...(f2?.cands || []).filter((t) => !on.has(t.id) && !seen.has(t.id) && ok(t)));
    }
    rows = rows.slice(0, room); if (!rows.length) return;
    const rk = fun.rank(), top = Math.max(...rk.front.slice(0, 3).map((id) => rk.sc.get(id) || 0), 1);
    const sc = new Map(rows.map((t, i) => [t.id, top - 0.15 - 0.05 * i + 0.2 * score(t) + (U.agreed.has(t.id) ? 0.3 : 0)]));
    for (const t of rows) if (!S.titles.has(t.id)) S.titles.set(t.id, t);
    fun.addTitles(rows, sc);
    addTiles(rows); paintWall(); nightWall(true); feelWall(rows.map((t) => t.id), fun);
    if (U.qsAll?.length) tagMore(U.qsAll, rows, base).then(() => { if (U.fun === fun) paintWall(); });
  } catch (e) { console.warn("more:", e.message); }
  finally { U.moreBusy = false; if (U.moreAgain && U.fun === fun) { U.moreAgain = false; maybeAddMore(); } }
}
// once the wall is full, Usher asks the first question
async function afterFill(r) {
  if (r?.stale) return;
  U.narr = null; fillSteps(-1);
  if (!U.talk) return;
  if (U.pendingNote && U.fun) {   // they said more while the wall filled: read the wall for it first (the clock waits)
    U.pendingNote = false;
    await busyWhile(refreshWish());   // (Dec 24 2026) all of the wish is read again, not only the order
    if (!U.talk || !U.fun) return;
    await funAfter();   // the card's first question stays (Usher hasn't said it yet); only the wall moved
  }
  const q = U.fun?.open();
  const ask = !q ? "Call recommend now." : q.open ? funNext()
    : `Ask the first card question now, out loud, in one short sentence: "${q.question}" (answers: ${q.options.map((o) => o.label).join(" / ")}).`;
  if (r?.degraded) {
    if (U.fun) return goQuiet(`In a few words first: the picker couldn't read their wish properly just now, so the wall of ${U.wallFrom} is ${r.degraded === "taste" ? "from their taste instead" : "only a rough match by meaning"}; they can say it again.`, { tell: true });
  }
  if (!U.fun && r?.busy) { logStep("busy", "Gemini didn't answer: nothing shown", [], "app"); return uSay("(App: Google's AI that reads their wish and checks every film against it is overloaded right now, so nothing was put on screen: no guesses. Tell them that in one or two short sentences, and that they can say it again in a minute.)"); }
  if (!U.fun && r?.none) return uSay("(App: no film in the app or outside it gives what they asked for. Say so in a few words and ask them to put it another way.)");
  if (!U.fun) return uSay("(App: the wall couldn't be filled just now. Say so in a few words and offer to just suggest a few: call recommend if they want that.)");
  if (U.busyMore) goQuiet(`In a few words: Google's AI was overloaded, so only ${U.wallFrom} films that clearly fit are on the wall for now; more can join once it answers.`, { tell: true });
  const ag = U.mode === "night" ? "the room's matches" : "their own Want/Maybe list";
  const how = r?.only ? ` (only ${ag}, as they asked)` : r?.inApp != null ? ` (${r.agreed ? `${r.agreed} from ${ag}, marked, then ` : ""}${r.inApp - (r.agreed || 0)} more from the app, ${U.wallFrom - r.inApp} new ones from outside it)`
    : ` (${U.agreed.size ? `${ag} first, marked, then ` : ""}picked from their taste)`;
  goQuiet(`The wall is ready: ${U.wallFrom} titles${how}; answers move titles forward or back, nothing is removed.`);
}
// (Dec 16 2026, owner: "the first question showed up and it did not say anything") the moment the first card is on
// screen, a recorded line in Usher's voice says so (after whatever Usher is saying ends, never over it); the model is only
// told what happened. Without the recording (or if Usher keeps talking), the model says it live as before.
const FIRST_Q_CLIP = "load1-Kore-en-9.m4a";
const QUIET_RULE = `Stay quiet from here: never read a question out loud, never ask one, never tell them to type. If they answer out loud, the app passes it to the card itself; say "Got it" at most. But if they ASK you something (what a word means, about a film, anything), always answer it, in one or two short sentences.`;
// (Dec 16 2026, owner: the card was up 30 s before its line) the line starts the moment the card is on screen
// (wallReady), straight from the phone: no waiting for Usher to finish everything it has queued and no asking the model
function firstQLine() {
  const t = U.talk;
  if (!t?.playNow || (U.lang || "en") !== "en") return Promise.resolve(false);
  const shown = Date.now();
  return t.playNow(FIRST_Q_CLIP, { waitMs: 2000 }).then((ok) => {
    if (ok) logStep("load clip", `first question, ${((Date.now() - shown) / 1000).toFixed(1)} s after the card`, [], "app");
    return ok && U.talk === t;
  }, () => false);
}
function goQuiet(about, { tell = false } = {}) {
  U.quiet = true;
  renderQ();
  const t = U.talk; if (!t) return;
  const live = () => (t.say || t.nudge)(`(App: ${about} Say this now, in one or two short sentences in their language: the questions will show on their screen, they can tap an answer, type, or just say it, and you'll be back when you have a few picks. ${QUIET_RULE})`);
  (async () => {
    const played = await (U.firstQ || Promise.resolve(false));
    U.firstQ = null;
    if (U.talk !== t) return;
    if (!played) return live();
    if (tell) return t.nudge(`(App: A recording in your voice has just told them the first question is on their screen. Now tell them this in one short sentence, nothing more: ${about} ${QUIET_RULE})`);
    // (Dec 16 2026, owner) nothing to reply to here: sent on its own it drew a "Got it" before he had answered anything,
    // so it goes along with the next message instead
    const note = `(App, for context only: ${about} A recording in your voice told them the first question is on their screen and they can tap an answer or just say it. ${QUIET_RULE})`;
    if (t.note) t.note(note); else t.nudge(note.replace("for context only:", "") + " Don't reply to this.");
  })();
}
async function tapAnswer(label, many = null, qid = null) {
  if (!U.fun?.open() || !U.talk) return;
  if (qid != null && U.fun.open().id !== qid) return;   // a tap on a card that has already gone doesn't count
  U.talk.active?.(); uHush();
  const r = many ? await funAnswerAll(many) : await funAnswer(label === "Doesn't matter" ? "*" : label, "tap");
  if (r.final) uSayNow(picksLine(`they tapped "${label}"`, r));
  else if (!r.error) uSayNow(`(App: they tapped "${label}". ${r.next} ${r.moved})`);
}
async function funAnswerAll(labels) {
  const q = U.fun.open(); if (!q || q.open || q.offer) return { error: "no card" };
  const was = snapFront(), r = U.fun.answerAll(labels); if (!r) return { error: "no answer" };
  logStep("answer", `${q.question} → ${r.label}`, [], "tap");
  B.applyPatch(U.brief, { note: q.pivot ? pivotApply(q, r.label) : `${q.question} → ${r.label}` }); saveBrief(); renderBrief();
  U.flat = q.pivot ? 0 : sameFront(was) ? (U.flat || 0) + 1 : 0;
  const after = await funAfter(was); if (q.pivot) pivotBoost(); else maybeAddMore(); return after;
}
// (Dec 15 2026, owner: "I can type as well") their own words for the question on screen: the next question shows at once;
// the picker reads the wall for those words in the background and the wall moves when it's done (nothing waits on it)
async function typeAnswer(text, { via = "typed", noted = false, kind = null } = {}) {
  text = String(text || "").trim().slice(0, 200);
  if (!text || !U.fun || U.final || !U.talk) return;
  U.talk.active?.(); if (via !== "voice") uHush();
  const q = U.fun.open();
  if (q?.offer) { const act = sayIntent(text); return tapAnswer(act === "good" ? "These look good" : "Keep going"); }
  logStep("answer", `${q ? q.question : "(their own words)"} → in their words: ${text}`, [], via);
  if (!noted) { B.applyPatch(U.brief, { note: q?.about ? aboutNote(q, text) : q && !q.open ? `${q.question} → ${text}` : text }); saveBrief(); renderBrief(); }
  U.flat = IDK.test(text) ? (U.flat || 0) + 1 : 0;
  U.fun.skipOpen(text);
  const step = q, fun = U.fun;
  const r = await funAfter(snapFront());
  if (r.next && !hushed()) uSayNow(`(App: they typed: "${text}". ${r.next})`);
  const still = () => U.fun === fun && (!step || step.said === text.slice(0, 140));
  kind = kind || ST?.sortLocal(text, step)?.kind;
  busyWhile(kind === "wish" ? refreshWish(still) : rankBoost(still)).then(() => {
    if (U.fun !== fun || U.final) return;
    paintWall(); nightWall(); maybeAddMore();
  });
}
// (Dec 16 2026, owner: he said "I want something new" four times; Usher said "I understand" and the card never moved)
// what they say out loud while a card is on screen goes to the card from the app itself, the way an assistant's speech
// goes straight to the app's own handling: an answer on the card if it names one, otherwise the same as typing it. The
// voice model's own tool call for the same words is skipped (whichever comes first counts). Their words are taken once
// they pause; a line that only echoes what Usher just said is dropped.
const HEARD_PAUSE_MS = 1300;
function heardLine(lines) {
  const i = lines.length - 1, l = lines[i];
  if (!l || l.role !== "you") return;
  if (!U.heard || U.heard.i !== i) U.heard = { i, start: Date.now() };
  const now = String(l.text || "").trim();
  if (now !== U.heard.text) U.lastWordAt = Date.now();   // still talking (the wish is read once they've stopped)
  U.heard.text = now;
  clearTimeout(U.heardT);
  U.heardT = setTimeout(routeHeard, HEARD_PAUSE_MS);
}
const wordsOf = (x) => norm(x).filter((w) => w.length > 2);
function routedJustNow(text) {
  const r = U.routed; if (!r || Date.now() - r.at > 12000) return false;
  if (!text) return true;
  const a = new Set(wordsOf(r.text)), b = wordsOf(text);
  return !b.length || b.filter((w) => a.has(w)).length / b.length >= 0.5 || String(text).trim().toLowerCase() === r.label?.toLowerCase();
}
const FIRST_Q_WORDS = "here's my first question tap an answer or just tell me";   // the recording (no caption line of its own)
function echoOfUsher(text) {
  const g = [...(U.lines || [])].reverse().find((l) => l.role === "guide");
  const said = new Set([...wordsOf(g?.text || ""), ...wordsOf(FIRST_Q_WORDS)]), w = wordsOf(text);
  return w.length >= 3 && w.filter((x) => said.has(x)).length / w.length >= 0.7;
}
function matchOption(q, text) {
  const t = " " + norm(text).join(" ") + " ";
  if (/^ (doesn t matter|doesnt matter|any|either|either one|anything|no preference|don t mind) $/.test(t)) return "*";
  const hits = q.options.filter((o) => { const l = norm(o.label).join(" "); return l && (t === ` ${l} ` || t.includes(` ${l} `)); });
  return hits.length === 1 ? hits[0].label : null;
}
async function routeHeard() {
  const h = U.heard; if (!h || h.done || !h.text) return;
  if (!U.talk || !U.fun || U.wall === "filling") return;
  if ((U.voiceActAt || 0) >= h.start) { h.done = true; return; }   // the voice model already acted on these words
  const text = h.text;
  if (!/\p{L}{2,}/u.test(text) || echoOfUsher(text)) return;
  const q0 = U.fun.open(), one = q0 && !q0.open && !q0.offer && matchOption(q0, text);
  if (norm(text).length < 2 && !one && !sayIntent(text)) return;   // a lone "hmm" or a stray word from the room
  const done = (label = null) => { h.done = true; U.routed = { text, label, at: Date.now() }; };
  if (U.final) {   // the picks are on screen: only a clear "keep going" is acted on here; anything else is Usher's to answer
    if (sayIntent(text) !== "more") return;
    done("Keep going"); U.talk.active?.(); uHush();
    const r = await keepGoing(false);
    if (!r?.error && U.talk) U.talk.nudge(`(App: they said keep going; the picks have gone and the questions are back on screen. What they came for still holds; it's not a new start. Don't talk about the picks. ${QUIET_RULE})`);
    return;
  }
  const q = U.fun.open(); if (!q || q.waiting) return;
  if (q.offer) {
    const act = sayIntent(text); if (!act) return;
    done(act === "good" ? "These look good" : "Keep going");
    return tapAnswer(act === "good" ? "These look good" : "Keep going", null, q.id);
  }
  const hit = q.open ? null : matchOption(q, text);
  if (hit) { done(hit); return tapAnswer(hit === "*" ? "Doesn't matter" : hit, null, q.id); }
  // (Dec 24 2026) sorted before anything moves: a question or small talk leaves the card alone
  const kind = await sortSaid(text, q);
  if (h.done || h.text !== text || U.fun?.open() !== q) return;   // they went on talking, or the card has changed
  if ((U.voiceActAt || 0) >= h.start) { h.done = true; return; }
  if (["ask", "odd", "chat"].includes(kind)) h.done = true; else done();
  return actOn(kind, text, q, "voice", h.start);
}
// what kind of thing did they say? Clear ones at once (usher/sorter.js), the rest by a quick model call, 3 s at most
async function sortSaid(text, q) {
  const s = ST ? ST.sortLocal(text, q) : { kind: "answer", sure: true };
  if (s.sure) return s.kind;
  const r = await Promise.race([fn({ action: "sort", text, question: q?.question || "", options: (q?.options || []).map((o) => o.label) }, "usher-brain").catch(() => null), new Promise((x) => setTimeout(() => x(null), 3000))]);
  return r?.kind || s.kind;
}
async function actOn(kind, text, q, via, since = Date.now()) {
  if (!U.talk || !U.fun) return;
  if (kind === "chat") return;
  if (kind === "back" && U.fun.canBack()) return goBack();
  if (kind === "pick") return $("u-ask").onclick();
  if (kind === "skip" && q && !q.open && !q.offer) return tapAnswer("Doesn't matter", null, q.id);
  if (kind === "odd") return startThink(text, via);
  if (kind === "ask") {
    logStep("asked", text, [], via); U.talk.active?.();
    const line = `(App: they asked, ${via === "typed" ? "by typing" : "out loud"}: "${text}". Answer it now, out loud, in one or two short sentences, in their language.${q?.question ? ` On screen is the question "${q.question}"${q.options?.length ? ` (answers: ${q.options.map((o) => o.label).join(" / ")})` : ""}; it stays there.` : ""} If it's about a film, call about_title first. Don't ask them anything back.)`;
    if (via === "typed") return uSayAny(line);
    const t = U.talk;   // out loud: Usher heard it too and usually answers by itself; if nothing is heard, it's asked to
    setTimeout(() => { if (U.talk === t && (t.lastHeard?.() || 0) < since) uSayAny(line); }, 2600);
    return;
  }
  return typeAnswer(text, { via, kind });
}
// ---------- the film expert and the Thinker (Dec 24 2026, owner: "a lot of agents, and the voice bot just calls them") ----------
async function titleFrom(a) {
  const id = fromShort(a.id); if (id) return await ensureTitle(id);
  const name = String(a.name || "").trim(); if (!name) return null;
  const k = norm(name).join(" ");
  for (const i of [...(U.fun?.all() || []), ...(U.shown || []).map((t) => t.id)]) { const t = tOf(i); if (t && norm(t.title).join(" ") === k) return await ensureTitle(i); }
  return await findByName({ title: name, year: a.year, type: a.type || (U.brief?.media === "tv" ? "series" : "film") });
}
async function aboutTitle(a) {
  const t = await titleFrom(a); if (!t) return { error: "That title couldn't be found. Say so, and ask which one they mean." };
  if (!FEEL.got.has(t.id)) await feelRead([t.id]).catch(() => {});
  const f = FEEL.got.get(t.id), mine = S.swipes.get(t.id);
  return { title: t.title, year: t.year, type: t.media_type === "tv" ? "series" : "film", story: t.overview, genres: t.genres, cast: (t.cast_names || []).slice(0, 8), by: t.directors || [],
    ...(t.media_type === "tv" ? { seasons: t.seasons, status: t.show_status, next_episode: t.next_air } : { minutes: t.runtime }), age_rating: t.cert, language: LANGN[t.original_language] || t.original_language,
    ...(t.collection_name ? { part_of: `${t.collection_name}${t.collection_part ? `, part ${t.collection_part}` : ""}` } : {}), stream: t.providers?.stream || [], rent: t.providers?.rent || [],
    themes: (t.keywords || []).slice(0, 12), feels: (f?.tiles || []).map((x) => x[0]), leaves_you: f ? FE?.spotWords(FE.dotOf(f)) : undefined, ...(mine ? { in_their_library: LIB_NAME[listOf(mine)] } : {}),
    next: "Answer only what they asked, in one or two short sentences, from these facts. No spoilers. If the answer isn't here, call think with their question; never make it up." };
}
async function usherTrailer(a) {
  const t = await titleFrom(a); if (!t) return { error: "That title couldn't be found. Ask which one they mean." };
  // the mic is off while it plays (or the trailer's own voices would count as theirs) and comes back when they close it
  const talk = U.talk, was = U.muted;
  uHush(); U.muted = true; applyMic(); talk?.hold?.(true);
  titleSheet(t, { open: "trailer" }); logStep("trailer", t.title, [], "voice");
  const t0 = Date.now(), iv = setInterval(() => {
    const tv = $("tv"); if (tv && !tv.classList.contains("hidden") && Date.now() - t0 < 300000) return;
    clearInterval(iv); talk?.hold?.(false);
    if (U.talk === talk && U.muted && !was) { U.muted = false; applyMic(); }
  }, 500);
  return { ok: true, playing: t.title, next: "The trailer is playing on their screen. Say nothing until they speak to you." };
}
function thinkCall(a) {
  const request = String(a.request || "").trim(); if (!request) return { error: "Pass what they asked for in request." };
  if (U.wall === "filling") { B.applyPatch(U.brief, { note: request, core: true }); U.wishAt = Date.now(); U.pendingNote = true; saveBrief(); return { ok: true, next: "Got it; it's part of their wish now. Say a few words back and nothing else." }; }
  if (!U.fun && U.mode !== "find" && !(ST && ST.sortLocal(request, null).kind === "ask")) return uUpdateBrief({ note: request });   // a first wish fills the wall as usual
  startThink(request, "voice");
  return { ok: true, next: "Say one short line that you're working it out (like \"Let me think about that one…\"), nothing more. The answer comes in an app message in a few seconds." };
}
async function startThink(request, via = "voice") {
  if (U.thinking || !U.talk) return;
  U.thinking = true; logStep("think", request, [], via);
  const fun = U.fun, media = U.brief.media, talk = U.talk;
  if (via === "typed") uSayAny(`(App: they typed: "${request}". Say one short line that you're working it out, nothing more; the answer comes in a few seconds.)`);
  $("u-wall").classList.add("busy");
  let r = null;
  try {
    r = await busyWhile(fn({ action: "think", request, media_type: media, group: U.mode === "night", notes: B.notesForPicker(U.brief), limits: B.limitsText(U.brief),
      wall: (U.final ? [...U.final.picks, U.final.surprise] : fun?.alive() || U.shown.map((t) => t.id)).filter(Boolean).slice(0, 12).map((id) => nameYear(tOf(id))).filter(Boolean),
      seen: [...seenIds()].map((id) => nameYear(S.titles.get(id) || S.swipes.get(id)?.titles)).filter(Boolean).slice(0, 600), taste: U.mode === "night" ? {} : tasteFor(media),
      people: U.mode === "night" ? S.members.map((m) => `${m.name?.split(" ")[0] || "Someone"}${m.note ? `: "${m.note}"` : ""}`) : [] }, "usher-brain"));
  } catch (e) { console.warn("think:", e.message); }
  finally { U.thinking = false; $("u-wall").classList.remove("busy"); }
  if (U.talk !== talk || U.fun !== fun) return;
  if (!r?.say) { logStep("busy", "the Thinker didn't answer", [], "app");
    if (fun && !U.final && ST?.sortLocal(request, null).kind !== "ask") {   // it still counts as an ordinary wish: the wall moves for it as before
      typeAnswer(request, { via, kind: "wish" });
      return uSayAny("(App: their request couldn't be looked into in depth, so the films on screen are being put in order for it instead. Say that in one short sentence.)");
    } return uSayAny("(App: that couldn't be worked out just now. Say so in one short sentence; they can ask again in a moment.)"); }
  const seen = seenIds(), rows = (r.picks || []).filter((t) => !seen.has(t.id) && !U.brief.rejected.includes(t.id) && B.passesHard(U.brief, t));
  for (const t of rows) if (t.why) U.why.set(t.id, t.why);
  if (rows.length && fun) {
    if (U.final) { U.final = null; fun.reopen(); }
    const o = fun.open(); if (o?.offer) fun.steps.splice(fun.steps.indexOf(o), 1);   // the 3 on offer give way to these
    B.applyPatch(U.brief, { note: request }); saveBrief(); renderBrief();
    const was = snapFront(), ids = rows.map((t) => t.id), add = rows.filter((t) => !fun.titles.has(t.id));
    fun.lead(ids); joinWall(fun, add);
    if (!fun.open()) await funAfter(was); else { paintWall(); renderQ(); }
    nightWall(true);
  } else if (rows.length) await showPicks(rows.slice(0, 6));
  uSayAny(`(App: this is what came of "${request}": ${r.say}${r.short ? ` ${rows.length ? "Be honest that these are only the closest: " : "Say honestly that nothing quite fits, and drop the line before this: "}${r.short}.` : ""}${rows.length ? ` Now first on their screen: ${rows.slice(0, 4).map((t) => `${t.title} [${shortId(t.id)}]: ${t.why || ""}`).join("; ")}.` : ""} Tell them now, out loud, in one to three short sentences in their language. Name only these films. Don't ask a question from the card.)`);
}
// Back: the last answer is taken back and its question shows again
function goBack() {
  if (!U.fun || U.final || !U.fun.canBack()) return;
  U.talk?.active?.(); uHush();
  const s = U.fun.back(); if (!s) return;
  const ns = U.brief?.notes || [];
  for (let i = ns.length - 1; i >= 0; i--) {
    const t = String(ns[i]?.text ?? ns[i] ?? "");
    if (t.startsWith(s.question + " →") || (s.said && t === s.said) || (s.note && t === s.note)) { ns.splice(i, 1); saveBrief(); renderBrief(); break; }
  }
  delete s.note; logStep("back", s.question, [], "tap");
  paintWall(); renderQ(); nightWall();
}
$("u-ask").onclick = async () => {   // "Just pick": stop asking
  if (!U.talk || !U.fun || U.final) return;
  U.talk.active?.(); uHush();
  const o = U.fun.open(), r = await funFinish(o?.offer ? offerPicks(o) : null);
  uSayNow(picksLine(`they tapped "Just pick"`, r));
};
// (Dec 19 2026) Usher names only what's on screen, and never says it's waiting for picks that are already there
const ONLY_THESE = (n) => `Exactly ${n} ${n === 1 ? "film is" : "films are"} on screen, already loaded: talk about only ${n === 1 ? "that one" : `these ${n}`} and never name any other film. Never say you're waiting for anything to load.`;
const picksLine = (what, r) => `(App: ${what}. Usher's picks are on screen now: ${r.picks.map((p) => `${p.title} [${p.id}]${p.surprise ? " (surprise)" : ""}: ${p.why}`).join("; ")}. ${ONLY_THESE(r.picks.length)} Say a few words on each now, out loud, call the last one the surprise, then ask which one. ${ASK_WANTS(r.picks)} They can tap Keep going to carry on.)`;
// (Dec 16 2026, owner: "at the end it should ask on its own") Usher offers once to put the picks on their Want list
const ASK_WANTS = (picks) => { const left = (picks || []).filter((p) => !["want", "watched"].includes(S.swipes.get(fromShort(p.id))?.status));
  return left.length ? `After that, ask once, in a few words, whether to add ${left.length > 1 ? "them" : "it"} to their Want list; if they say yes, call add_to_list with ids [${left.map((p) => p.id).join(", ")}] and list "want".` : ""; };
// what they said after Keep going about the ones they passed on, kept with those titles (so the picker reads it as "not
// these, for this reason", within what they came for, and not as a new wish)
function aboutNote(q, text) {
  const names = (q.about || []).map((id) => tOf(id)?.title).filter(Boolean);
  const t = String(text || "").trim();
  return names.length && !t.startsWith("Not quite right about") ? `Not quite right about ${names.join(", ")} (they wanted others that still fit what they came for): ${t}` : t;
}
// what they said to the top 3, in their own words: carry on ("more"), happy ("good") or neither
function sayIntent(text) {
  const t = String(text || "").toLowerCase();
  if (/keep (going|looking|searching|asking)|go on\b|carry on|show (me )?(some )?(others|other|more|different|something)|other (films|movies|ones|options)|different (ones|films|movies)|something else|more options|not (these|those|them)|none of (these|those|them)|aur dikha|aage badh/.test(t)) return "more";
  if (/look(s)? good|(these|they|those) (are|look|sound)s? (good|great|fine|perfect)|i'?m happy|we'?re happy|happy with (these|them|those)|that'?s (it|good|great|perfect)|we'?re good|sounds good|good enough|let'?s (go with|stop)|achh?e hain|badhiya|theek hai/.test(t)) return "good";
  return null;
}
async function keepGoing(tap = true) {
  if (!U.fun || !U.final) return { error: "The picks aren't on screen." };
  U.talk?.active?.(); if (tap) uHush();
  const was = snapFront(), saw = [...U.final.picks, U.final.surprise].filter(Boolean);
  U.final = null; U.fun.reopen(); U.fun.passOn(saw);
  const r = await funAfter(was);
  if (tap && U.talk) uSayNow(`(App: they tapped Keep going; the wall is back. What they came for still holds (${B.askText?.(U.brief) || "their wish"}): it's not a new start. ${r.next})`);
  return r;
}
// (Dec 15-16 2026, owner: "how Claude asks me questions and gives me options and I can type as well"; then "the thinking
// shouldn't look like a question") the question card, laid out like a Typeform / Duolingo step: question number and how
// many films fit, the question, answers as big rows (two posters side by side for "which would you rather"), then
// Doesn't matter, Pick several and a box for their own words. While the next question is being written there is no card
// at all: one moving line, like ChatGPT's "Thinking".
const KEEP_CHIPS = ["Seen them", "Too heavy", "Too light", "Too old", "Not the story I want"];
function renderQ() {
  if (U.mode === "find" && U.lf) return renderLF();
  if (U.ringShow) return;   // movie night: everyone's rings are on show for a moment
  if ($("u-lf")?.innerHTML) { $("u-lf").innerHTML = ""; $("u-lf").dataset.key = ""; }
  const off = U.paused && !U.talk;   // paused: the card waits for "Continue with Usher"
  if (U.wall === "filling" && !U.fun && U.pre && !U.pre.off && U.talk) { $("u-ask").classList.add("hidden"); applyMic(); return renderPre($("u-q")); }
  const q = U.fun && !U.final && !off ? U.fun.open() : null, box = $("u-q");
  box.classList.toggle("hidden", !q);
  $("u-ask").classList.toggle("hidden", !U.fun || !!U.final || off);
  applyMic();
  if (q && !q.waiting && U.logged && !U.logged.has(q)) { U.logged.add(q); logStep("question", q.question, q.offer ? (q.top || []).map((id) => tOf(id)?.title || id) : q.options.map((o) => o.label), q.source || null); }
  if (!q && U.finding && U.fun && !U.final && !off) {
    box.classList.remove("hidden"); box.classList.add("thinking");
    if (box.dataset.key !== "finding") { box.dataset.key = "finding"; box.innerHTML = `<div class="q-think" role="status"><span class="q-dots"><i></i><i></i><i></i></span><span class="q-shim">Finding more films that fit…</span></div>`; }
    nightSend("ask", { id: null }); return;
  }
  if (!q) { box.dataset.key = ""; box.classList.remove("thinking"); nightSend("ask", { id: null }); return; }
  const quiet = hushed(), back = U.fun.canBack(), many = !!U.qMany && U.qMany.id === q.id, front = U.fun.alive().length;
  const key = [q.id, q.waiting ? 1 : 0, quiet ? 1 : 0, back ? 1 : 0, many ? [...U.qMany.on].join("|") : "-", q.offer ? 1 : 0,
    q.map ? [...q.spots.keys()].join("|") + (U.joiners?.size || 0) : ""].join(":");
  const fits = () => {   // live: how many titles up front fit each answer
    const fr = U.fun.alive();
    return q.options.map((o) => { const j = q.tags && q.answers ? q.answers.indexOf(o.label) : -1; return j < 0 ? null : fr.filter((id) => (q.tags.get(id) || []).includes(j)).length; });
  };
  const fitWord = (n) => n ? `${n} up front` : "none up front yet";
  if (box.dataset.key === key && q.map) {   // the map card: only the faint dots move (feels that arrived)
    const g = box.querySelector(".fm-dots"); if (g) g.innerHTML = dotMarks(frontDots(q.m), q.m);
    const fe = box.querySelector(".q-fit"); if (fe) fe.textContent = `${front} film${front === 1 ? "" : "s"} fit so far`;
    return;
  }
  if (box.dataset.key === key) {   // same card: only the counts move (a rebuild would lose what they're typing)
    fits().forEach((n, i) => { const el = box.querySelector(`.q-row[data-i="${i}"] .q-n`); if (el && n != null) el.textContent = fitWord(n); });
    const fe = box.querySelector(".q-fit"); if (fe) fe.textContent = `${front} film${front === 1 ? "" : "s"} fit so far`;
    return;
  }
  const typed = box.querySelector(".q-type input")?.value || "";
  box.dataset.key = key; box.classList.toggle("thinking", !!q.waiting);
  if (q.waiting) {
    box.innerHTML = `<div class="q-think" role="status"><span class="q-dots"><i></i><i></i><i></i></span><span class="q-shim">Thinking of a good next question…</span></div>`;
    nightSend("ask", { id: null }); return;
  }
  const n = U.fun.steps.filter((x) => x.kind === "q" && !x.offer && !x.waiting).indexOf(q) + 1;
  const counts = fits(), thumb = (id, big) => { const t = tOf(id); return t?.poster_path ? `<img class="${big ? "q-pimg" : "q-thumb"}" src="${poster(t.poster_path, big ? "w342" : "w92")}" alt="">` : ""; };
  let body = "";
  if (q.map) body = mapBody(q);
  else if (q.pivot === "pair") {
    const opts = q.options.filter((o) => q.ids?.[o.label]);
    body = q.hooks   // (Dec 16 2026) described, not shown: no title, no poster
      ? `<div class="q-rows">${opts.map((o) => `<button class="q-row q-desc" data-o="${esc(o.label)}"><span class="q-l"><b>${esc(o.label)}</b>${q.hooks[o.label] ? `<span class="q-hook">${esc(q.hooks[o.label])}</span>` : ""}</span></button>`).join("")}
        <button class="q-row any" data-o="Neither"><span class="q-l">Neither</span></button></div>`
      : `<div class="q-pair">${opts.map((o) => `<button class="q-pc" data-o="${esc(o.label)}">${thumb(q.ids[o.label], true)}<span>${esc(o.label)}</span></button>`).join("")}</div>
      <div class="q-rows"><button class="q-row any" data-o="Neither"><span class="q-l">Neither</span></button></div>`;
  } else if (q.open) {
    body = q.about ? `<div class="q-chips">${KEEP_CHIPS.map((c) => `<button class="q-chip" data-t="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : "";
  } else if (!q.offer) {
    const canMany = q.options.length > 2 && (!q.pivot || q.pivot === "avoid");
    body = `<div class="q-rows${many ? " many" : ""}">${q.options.map((o, i) => `<button class="q-row${many && U.qMany.on.has(o.label) ? " on" : ""}" data-i="${i}" data-o="${esc(o.label)}">
      ${many ? `<span class="q-box"></span>` : ""}${q.pivot === "anchor" && q.ids?.[o.label] ? thumb(q.ids[o.label]) : ""}<span class="q-l">${esc(o.label)}</span>${counts[i] != null ? `<span class="q-n">${fitWord(counts[i])}</span>` : ""}</button>`).join("")}</div>
      ${many || q.pivot === "anchor" ? "" : `<button class="q-row any q-anyrow" data-o="Doesn't matter"><span class="q-l">Doesn't matter</span></button>`}
      <div class="q-tools">${canMany ? `<button class="q-many">${many ? "One answer" : "Pick several"}</button>` : ""}${many ? `<button class="q-done btn sm"${U.qMany.on.size ? "" : " disabled"}>Done${U.qMany.on.size ? ` (${U.qMany.on.size})` : ""}</button>` : ""}</div>`;
  }
  const guess = q.pivot === "guess" && q.ids?._ ? thumb(q.ids._, true) : "";
  const type = q.offer || q.map ? "" : `<form class="q-type"><input type="text" maxlength="200" enterkeyhint="send" autocomplete="off" placeholder="${q.open ? "Type or say what you think…" : "Or type or say your own answer…"}"><button type="submit" aria-label="Send">➤</button></form>`;
  box.innerHTML = `<div class="q-head"><span class="q-step">Question ${n || 1}</span><span class="q-fit">${front} film${front === 1 ? "" : "s"} fit so far</span>${back && !q.offer ? `<button class="q-back">‹ Back</button>` : ""}</div>
    <div class="q-main${guess ? " has-guess" : ""}">${guess}<div class="q-text">${esc(q.question)}</div></div>${body}${type}`;
  if (!RM.matches) box.animate?.([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
  const inp = box.querySelector(".q-type input"); if (inp && typed) inp.value = typed;
  const qid = q.id;
  box.querySelectorAll(".q-row, .q-pc, .q-any").forEach((b) => b.onclick = () => {
    if (!many || b.dataset.o === "Doesn't matter") { U.qMany = null; return tapAnswer(b.dataset.o, null, qid); }
    const on = U.qMany.on; on.has(b.dataset.o) ? on.delete(b.dataset.o) : on.add(b.dataset.o); renderQ();
  });
  box.querySelectorAll(".q-chip").forEach((b) => b.onclick = () => { if (U.fun?.open()?.id === qid) typeAnswer(b.dataset.t); });
  const mb = box.querySelector(".q-many"); if (mb) mb.onclick = () => { U.qMany = many ? null : { id: q.id, on: new Set() }; renderQ(); };
  const dn = box.querySelector(".q-done"); if (dn) dn.onclick = () => { const on = [...(U.qMany?.on || [])]; U.qMany = null; if (on.length) tapAnswer(on.join(" or "), on, qid); };
  const bk = box.querySelector(".q-back"); if (bk) bk.onclick = () => { U.qMany = null; U.mapPick = null; goBack(); };
  if (q.map) wireMap(box, q);
  const f = box.querySelector(".q-type"); if (f) f.onsubmit = (e) => { e.preventDefault(); const v = f.querySelector("input").value.trim(); if (!v || U.fun?.open()?.id !== qid) return; f.querySelector("input").value = ""; f.querySelector("input").blur(); U.qMany = null; sortSaid(v, q).then((k) => { if (U.fun?.open()?.id === qid) actOn(k, v, q, "typed"); }); };
  nightSend("ask", q.map ? { id: q.id, map: true, text: q.question, placed: [...q.spots.keys()] }
    : !q.offer && !q.open && !q.pivot ? { id: q.id, text: q.question, options: q.options.map((o) => o.label) } : { id: null });
}
// (Dec 16 2026, owner: "it should have the complete capability of the library") any film on Usher's screen can go
// straight into the library, by a tap (poster menu, Info) or by voice (add_to_list), at any point: it's saved at once
// with an undo, a small mark shows on the poster, a film they've seen moves back on the wall (it can still come back),
// what they thought of it becomes part of the wish, and Usher is told in a line it needn't answer.
const LIB = { want: ["want", null, "Want"], maybe: ["maybe", null, "Maybe"], ...Object.fromEntries(G.SEEN_KEYS.map((k) => [k, ["watched", SEEN[k].liked, SEEN[k].label]])), no: ["no", null, "Not for me"] };
const LIB_BTNS = [...G.SEEN_KEYS.map((k) => [k, seenLabel(k)]), ["want", "♥ Want"]];
const LIB_MARK = { want: "♥", maybe: "?", ...Object.fromEntries(G.SEEN_KEYS.map((k) => [k, SEEN[k].icon])), no: "✕" };
async function libMark(id, kind, via = "tap", { quiet = false } = {}) {
  const map = LIB[kind]; if (!map) return { error: `Unknown list ${kind}.` };
  let t = await ensureTitle(id);
  if (!t || t.fresh) { if (!quiet) toast("Couldn't save that just now. Try again in a moment."); return { error: "Couldn't save it to the library just now." }; }
  const [status, liked, label] = map, prev = S.swipes.get(t.id), prevMark = U.libMarks?.get(t.id);
  await saveSwipe(t, status, liked);
  (U.libMarks ||= new Map()).set(t.id, kind);
  showLibMark(t.id);
  logStep("library", `${t.title} → ${label}`, [], via);
  if (U.fun && (SEEN[kind] || kind === "no")) {
    U.fun.keep([], [], [t.id]);   // seen it / not for them: moves back on the wall, dimmed
    if (kind !== "no") { B.applyPatch(U.brief, { note: `${t.title}: ${SEEN[kind].label}` }); saveBrief(); renderBrief(); }
    paintWall(); nightWall();
  }
  if (status === "want" || status === "maybe") { U.short?.add(t.id); renderShort?.(); }
  flip($("library"), renderLibrary);
  buzz("select");
  if (!quiet) toastUndo(`${t.title} → ${label}`, async () => {
    if (S.swipes.get(t.id)?.status === "watched" && prev?.status !== "watched") unaskTogether(t.id);
    if (prev) await saveSwipe(t, prev.status, prev.liked, { unrated: prev.unrated, restore: true });
    else { S.swipes.delete(t.id); await sb.from("swipes").delete().eq("user_id", S.user.id).eq("title_id", t.id); }
    if (prevMark) U.libMarks.set(t.id, prevMark); else U.libMarks.delete(t.id);
    showLibMark(t.id); flip($("library"), renderLibrary);
    U.talk?.nudge(`(App: ${t.title} was taken off ${label} again, undone. Say nothing about it.)`);
  });
  if (via !== "voice") U.talk?.nudge(`(App: they put ${t.title} [${shortId(t.id)}] on ${label} in their library themselves; it's saved${SEEN[kind] ? " and it moved back on the wall" : ""}. Don't reply to this, or say "Got it" at most, and never ask about it.)`);
  return { ok: true, title: t.title, list: label };
}
// (Dec 16 2026, owner: "it can put them in, but it needs to have the ability to take them out too… back to swipe, not
// interested, whatever") Usher can look in their own library and move any title in it: to another list, or out of it
// altogether so it comes back in the swipe deck. Only their own swipes; nobody else's lists change.
const LIB_NAME = { want: "Want", maybe: "Maybe", liked: SEEN.liked.label, meh: SEEN.meh.label, disliked: SEEN.disliked.label, unrated: G.UNRATED.label, no: "Not for me" };
const listOf = (s) => !s ? null : s.status === "watched" ? verdictOf(s) : LIB_NAME[s.status] ? s.status : null;
const LIST_ARG = { want: "want", maybe: "maybe", watched_liked: "liked", watched_meh: "meh", watched_disliked: "disliked", watched: "seen", not_interested: "no" };
function libRows() { return [...S.swipes.values()].filter((x) => x.titles?.id && listOf(x)); }
function libByName(name) {   // their own library first: the exact title, then one whose title holds all the words said
  const k = norm(name).join(" "); if (!k) return [];
  const rows = libRows(), raw = String(name).trim().toLowerCase(), same = rows.filter((x) => String(x.titles.title).trim().toLowerCase() === raw);
  if (same.length) return same;
  const exact = rows.filter((x) => norm(x.titles.title).join(" ") === k);
  if (exact.length) return exact;
  const w = norm(name); return rows.filter((x) => { const tw = new Set(norm(x.titles.title)); return w.every((y) => tw.has(y)); });
}
const libLine = (x) => ({ id: shortId(x.titles.id), title: x.titles.title, year: x.titles.year || null, type: x.titles.media_type === "tv" ? "series" : "film", genres: (x.titles.genres || []).slice(0, 3), list: LIB_NAME[listOf(x)] });
function libFind(a = {}) {
  const rows = libRows(), counts = {};
  for (const x of rows) { const l = LIB_NAME[listOf(x)]; counts[l] = (counts[l] || 0) + 1; }
  if ((a.names || []).length) {
    const found = [], missing = [];
    for (const n of a.names.slice(0, 12)) { const m = libByName(n); if (m.length) found.push(...m.slice(0, 3).map(libLine)); else missing.push(n); }
    return { found, ...(missing.length ? { not_in_library: missing } : {}), counts };
  }
  const want = a.list && a.list !== "any" ? LIST_ARG[a.list] : null;
  const pick = rows.filter((x) => !want || listOf(x) === want || (want === "seen" && x.status === "watched"))
    .filter((x) => !a.type || (a.type === "series") === (x.titles.media_type === "tv"))
    .sort((p, q) => String(q.updated_at || "").localeCompare(String(p.updated_at || "")));
  return { titles: pick.slice(0, 60).map(libLine), total: pick.length, ...(pick.length > 60 ? { note: `Only the 60 most recent of ${pick.length} are listed.` } : {}), counts };
}
async function libMove(a = {}) {
  const to = a.to === "back_to_swipe" ? "del" : LIST_ARG[a.to];
  if (!to || to === "seen") return { error: "Unknown list." };
  const ids = [...new Set([...(a.ids || [])].map(fromShort).filter(Boolean))], unclear = [];
  for (const n of (a.names || []).slice(0, 12)) {
    const m = libByName(n);
    if (m.length === 1) ids.push(m[0].titles.id);
    else if (m.length > 1) unclear.push({ said: n, could_be: m.slice(0, 4).map(libLine) });
    else if (to !== "del") { const t = await findByName({ title: n }).catch(() => null); if (t) ids.push(t.id); else unclear.push({ said: n, could_be: [] }); }
    else unclear.push({ said: n, could_be: [] });
  }
  const list = [...new Set(ids)].slice(0, 12);
  if (!list.length) return { error: unclear.length ? "Not sure which titles they mean." : "No titles came with it.", ...(unclear.length ? { unclear, say: "Ask which one they mean (say the year)." } : {}) };
  if (list.length > 5 && !a.confirmed) {
    const names = list.map((id) => S.swipes.get(id)?.titles?.title || S.titles.get(id)?.title).filter(Boolean);
    return { confirm_first: true, titles: names, say: `Read these back in a few words and ask if you should move all ${names.length} to ${to === "del" ? "the swipe deck" : LIB_NAME[to]}. Only after they say yes, call move_in_library again with the same ids and confirmed: true.` };
  }
  const done = [], undo = [];
  for (const id of list) {
    const prev = S.swipes.get(id) ? { ...S.swipes.get(id) } : null, local = S.localSwipes.get(id), prevMark = U.libMarks?.get(id);
    const t = prev?.titles || (await ensureTitle(id)); if (!t || t.fresh) continue;
    if (to === "del") {
      if (!prev) continue;   // not in their library: nothing to take out
      await revertSwipe({ t, prev: null, status: prev.status });
      U.libMarks?.delete(id); showLibMark(id);
      logStep("library", `${t.title} → back to swipe`, [], "voice");
    } else {
      const r = await libMark(id, to, "voice", { quiet: true }); if (!r.ok) continue;
    }
    done.push(t.title); undo.push({ t, prev, local, prevMark });
  }
  if (to === "del" && done.length) { await loadDeck(); flip($("library"), renderLibrary); flip($("tab-matches"), renderMatches); }
  if (done.length) {
    const where = to === "del" ? "back to swipe" : LIB_NAME[to];
    toastUndo(done.length === 1 ? `${done[0]} → ${where}` : `${done.length} moved → ${where}`, async () => {
      for (const u of undo) {
        if (u.prev) { const { titles, ...row } = u.prev; await revertSwipe({ t: u.t, prev: { ...row, titles: u.t }, local: u.local, status: u.prev.status }); }
        else await revertSwipe({ t: u.t, prev: null, status: "no" });
        if (u.prevMark) (U.libMarks ||= new Map()).set(u.t.id, u.prevMark); else U.libMarks?.delete(u.t.id);
        showLibMark(u.t.id);
      }
      await loadDeck(); flip($("library"), renderLibrary); flip($("tab-matches"), renderMatches);
      U.talk?.nudge(`(App: they undid that move on screen; ${done.join(", ")} went back where they were. Say nothing about it.)`);
    });
  }
  return done.length ? { ok: true, moved: done, to: to === "del" ? "back to the swipe deck" : LIB_NAME[to], ...(done.length < list.length ? { not_moved: list.length - done.length } : {}), ...(unclear.length ? { unclear } : {}), say_after: "Say it's done in a few words." }
    : { error: "Nothing was moved. Say so plainly.", ...(unclear.length ? { unclear } : {}) };
}
function showLibMark(id) {
  for (const el of document.querySelectorAll(`.wt[data-id="${CSS.escape(id)}"] .wt-lib`)) {
    el.textContent = LIB_MARK[U.libMarks?.get(id)] || "";
    if (el.textContent && !RM.matches) el.animate?.([{ transform: "scale(.4)", opacity: 0 }, { transform: "scale(1.15)", opacity: 1 }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" });
  }
}
// (Dec 15 2026, owner: "the movies can keep on coming, keep on going out") tapping a poster on the host's wall: More like
// this (moves similar ones up), Not this (moves it back, dimmed; it can come back), or Info. A guest's tap opens the title.
function wallTap(el) {
  const id = el.dataset.id;
  if (!U.fun || !U.talk || !el.closest("#u-wall")) return openTitle(id);
  document.querySelector(".u-pmenu")?.remove();
  const t = S.titles.get(id) || U.fun.titles.get(id) || {}, r = el.getBoundingClientRect();
  const m = document.createElement("div"); m.className = "u-pmenu";
  m.innerHTML = `<div class="pm-t">${esc(t.title || "")}</div><button data-a="more">👍 More like this</button><button data-a="not">👎 Not this</button><button data-a="info">ⓘ Info</button>
    <div class="pm-lib">${LIB_BTNS.map(([k, l]) => `<button data-a="lib:${k}"${U.libMarks?.get(id) === k ? ' class="on"' : ""}>${l}</button>`).join("")}</div>`;
  document.body.appendChild(m);
  const w = m.offsetWidth || 200, h = m.offsetHeight || 150;
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  m.style.top = (r.bottom + h + 8 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6)) + "px";
  if (!RM.matches) m.animate?.([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "cubic-bezier(.2,.8,.2,1)" });
  const close = () => { m.remove(); document.removeEventListener("pointerdown", away, true); };
  const away = (e) => { if (!m.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
  m.querySelectorAll("button").forEach((b) => b.onclick = () => { close(); posterAct(b.dataset.a, id, t); });
}
function posterAct(a, id, t) {
  if (a === "info") return openTitle(id);
  if (a.startsWith("lib:")) return libMark(id, a.slice(4), "tap");
  const fun = U.fun; if (!fun) return;
  U.talk?.active?.(); uHush();
  if (a === "not") {
    fun.keep([], [], [id]); logStep("answer", `Not this: ${t.title || id}`, [], "tap");
    paintWall(); renderQ(); nightWall(); return;
  }
  fun.keep([id], [id]); logStep("answer", `More like this: ${t.title || id}`, [], "tap");
  B.applyPatch(U.brief, { note: `More like ${t.title || "this one"}` }); saveBrief(); renderBrief();
  paintWall(); renderQ(); nightWall();
  busyWhile(rankBoost(() => U.fun === fun)).then(() => { if (U.fun !== fun || U.final) return; paintWall(); renderQ(); nightWall(); maybeAddMore(); });
}
function renderBrief() {
  // what they came for first (it holds through Keep going), then the limits, then the latest thing they said
  const ask = U.brief && B.askText ? B.askText(U.brief) : "", n = (U.brief?.notes || []).filter((x) => !(U.brief.ask || []).includes(x.text)), lim = U.brief ? B.limitsText(U.brief) : "";
  $("u-brief").textContent = ask || n.length || lim ? "🧭 " + [ask, lim, ...n.slice(ask ? -1 : -3).map((x) => x.text)].filter(Boolean).join(" · ") : "";
}

// --- drawing the wall (the host's and a guest's use the same code) ---
const wallEl = (id) => `<div class="wt" data-id="${esc(id)}"><div class="wt-in"><img data-src="" alt=""><div class="wt-cap"></div><div class="wt-tag"></div><div class="wt-ag"></div><div class="wt-lib"></div></div></div>`;
const agMark = () => U.mode === "night" ? "💞" : "★";   // already agreed: a room match / on your own list
function buildWall(grid, titles) {
  grid.classList.remove("final", "folded");
  grid.parentNode?.querySelector(":scope > .u-picks")?.remove(); grid.closest(".u-body")?.classList.remove("picks-on");
  grid.innerHTML = titles.map((t) => wallEl(t.id)).join("");
  grid.querySelectorAll(".wt").forEach((el, i) => {
    const t = titles[i];
    el.querySelector("img").dataset.src = poster(t.poster_path, "w185");
    el.querySelector(".wt-cap").textContent = t.title;
    el.querySelector(".wt-ag").textContent = t.ag || "";
    el.onclick = () => wallTap(el);
  });
  grid.dataset.from = titles.length; grid.dataset.left = titles.length;
  trickle(grid);
}
// posters load one after another, two at a time, top first (owner: "one after the other, not at the same time")
function trickle(grid) {
  const queue = [...grid.querySelectorAll("img")].filter((im) => !im.src && im.dataset.src);
  const next = () => {
    const im = queue.shift(); if (!im) return;
    if (!grid.isConnected) return;
    im.onload = im.onerror = () => { im.closest(".wt")?.classList.add("ready"); next(); };
    im.src = im.dataset.src;
  };
  next(); next();
}
async function openTitle(id) {
  let t = S.titles.get(id);
  if (!t || t.overview === undefined || t.fresh) { const { data } = await sb.from("titles").select(TCOLS).eq("id", id).maybeSingle(); if (data) { S.titles.set(id, data); t = data; } else if (t?.fresh) t = await ensureTitle(id) || t; }
  titleSheet(t);
}
function paintWall() {
  if (!U.fun) return;
  const grid = $("u-wall");
  const offer = !U.final && U.fun.open()?.offer ? U.fun.open() : null;
  animateWall(grid, $("u-count"), U.fun.all(), null, U.fun.alive().length, U.final ? null : U.fun.fresh(), !!offer);
  // (Dec 15 2026, owner: the top 3 and the surprise never showed) the panel shows as soon as Usher offers the top 3,
  // with "These look good" and "Keep going" on it; after "These look good" it stays as Usher's picks
  if (U.final) renderPicks(grid, $("u-count"), U.final, keepGoing);
  else if (offer) renderPicks(grid, $("u-count"), offerPicks(offer), () => tapAnswer("Keep going", null, offer.id), () => tapAnswer("These look good", null, offer.id));
  else renderPicks(grid, $("u-count"), null, null);
}
// the offered 3 and a 4th as the surprise (the next best up front, or the best of the rest)
// (Dec 16 2026, owner: a card changed while the 4 showed, and "looks good" brought a different 4) all 4 are fixed the moment
// they're offered: the wall can keep moving behind them, and "These look good" keeps exactly these
function offerPicks(q) {
  if (!q.shown) {
    // (Dec 19 2026, owner: "it loaded only two movies, but it was naming four") with fewer than 3 up front the offer
    // showed 1 film and a surprise while Usher was told "the top 3": the picks are filled from the rest of the wall in
    // order (the best of what's behind), and only titles the app can show go on screen
    const ok = (id) => id && U.fun.titles.get(id) && U.fun.limits(U.fun.titles.get(id)) && !!tOf(id)?.title;
    const order = [...(q.top || []), ...U.fun.all()].filter((id, i, a) => ok(id) && a.indexOf(id) === i);
    q.shown = { picks: order.slice(0, 3), surprise: order[3] || null };
  }
  return { picks: [...q.shown.picks], surprise: q.shown.surprise, offer: true };
}
// (Dec 15 2026, owner: "it doesn't feel like we have reached the conclusion") when Usher settles: its 3 picks and the
// surprise, big and numbered, above the wall, which folds away; "Keep going" brings the questions back. Guests see the same.
// (Dec 15 2026, owner: the picks were under the header, two were scrolled off and the buttons showed twice) the picks take
// the whole middle of the screen: all 4 at once with no scrolling, one row of buttons, and the question card and the
// wish line step aside. "See all" shrinks it to one bar above the wall; the bar brings it back.
function renderPicks(grid, count, final, keep, good = null) {
  const parent = grid.parentNode; if (!parent) return;
  const body = grid.closest(".u-body");
  let box = parent.querySelector(":scope > .u-picks");
  if (!final) { box?.remove(); grid.classList.remove("folded"); body?.classList.remove("picks-on"); if (count) delete count.dataset.picks; return; }
  if (count) count.dataset.picks = "1";
  const ids = [...(final.picks || []), final.surprise].filter(Boolean), key = (final.offer ? "o:" : "f:") + ids.join(",");
  if (!box) { box = document.createElement("div"); box.className = "u-picks"; parent.prepend(box); }
  const n = grid.querySelectorAll(".wt:not(.hide)").length || grid.children.length;
  const np = (final.picks || []).filter(Boolean).length, title = final.offer ? `Usher's top ${np === 3 ? 3 : np === 1 ? "pick" : np} so far` : "Usher's picks";
  if (count) count.innerHTML = `<b>${title}</b> <span class="muted">from ${n}</span>`;
  if (box.dataset.key === key) { body?.classList.toggle("picks-on", !box.classList.contains("mini")); return; }
  box.dataset.key = key; box.classList.remove("mini"); grid.classList.add("folded"); body?.classList.add("picks-on");
  const card = (id, i) => {
    const t = S.titles.get(id) || U.fun?.titles.get(id) || {}, sur = id === final.surprise, why = U.why?.get(id) || "";
    return `<button class="up-card${sur ? " sur" : ""}" data-id="${esc(id)}"><span class="up-img"><img src="${t.poster_path ? poster(t.poster_path, "w342") : ""}" alt=""><span class="up-n">${sur ? "✨ Surprise" : i + 1}</span></span>
      <span class="up-t">${esc(t.title || "")}${t.year ? ` <span class="muted">${t.year}</span>` : ""}</span>${why ? `<span class="up-w">${esc(why)}</span>` : ""}</button>`;
  };
  box.innerHTML = `<div class="up-head"><b>🎬 ${title}</b><span class="muted small">${final.offer ? "say or tap what you think" : `${np} pick${np === 1 ? "" : "s"}${final.surprise ? " + a surprise" : ""}`}</span></div>
    <div class="up-grid">${ids.map(card).join("")}</div>${grid.id === "u-wall" && !final.offer ? picksMap(ids, final.surprise) : ""}
    <div class="up-actions">${good ? `<button class="btn sm up-good">Looks good</button>` : ""}${keep ? `<button class="btn btn-dark sm up-keep">Keep going</button>` : ""}<button class="btn btn-dark sm up-fold">All ${n}</button></div>
    <button class="up-back">🎬 Back to ${esc(title.replace("Usher's ", "the "))}</button>`;
  box.querySelectorAll(".up-card").forEach((b) => b.onclick = () => { uHush(); openTitle(b.dataset.id); });
  const show = (on) => { box.classList.toggle("mini", !on); grid.classList.toggle("folded", on); body?.classList.toggle("picks-on", on); parent.scrollTop = 0; };
  box.querySelector(".up-fold").onclick = () => show(false);
  box.querySelector(".up-back").onclick = () => show(true);
  if (keep) box.querySelector(".up-keep").onclick = () => keep();
  if (good) box.querySelector(".up-good").onclick = () => good();
  parent.scrollTop = 0;
  if (!RM.matches) box.animate?.([{ opacity: 0, transform: "scale(.97)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" });
}
// the picks on the feeling map: the ring(s) they asked for and where each pick sits (numbered as on the cards)
function picksMap(ids, surprise) {
  if (!FE || !U.fun) return "";
  const m = U.fun.mapStep(), t = U.fun.feelTarget;
  let rings = [];
  if (m?.spots?.size && !m.chosen?.has("*")) rings = m.mode === "mid" ? [{ p: FE.middle(m.spots.values()), c: "#ffffff" }] : [...m.spots.values()].map((p, i) => ({ p, c: RING_C[i % RING_C.length] }));
  else if (t?.spot && t.spot[0] != null && t.spot[1] != null) rings = [{ p: t.spot, c: "#ffffff", dash: true }];
  if (!rings.length) return "";
  const key = m?.m || "feel", nums = ids.map((id, i) => ({ p: FE.pointOf(FEEL.got.get(id), key), t: id === surprise ? "✨" : String(i + 1) })).filter((n) => n.p);
  return nums.length >= 2 ? `<div class="up-map">${feelPad({ rings, nums, key })}</div>` : "";
}
// (Dec 15 2026, owner: nothing gets cut) the wall in order: the titles up front first, the rest after them, dimmed; tiles
// glide to their new places. At the end only the picks show. New titles carry "New"; when the top 3 are offered, #1–#3.
function animateWall(grid, count, ids, final, front, fresh = null, offer = false) {
  const still = RM.matches, els = [...grid.children], byId = new Map(els.map((e) => [e.dataset.id, e]));
  const keep = new Set(ids), nFront = final ? ids.length : (front ?? ids.length), neu = new Set(fresh || []);
  tickCount(count, Number(grid.dataset.left) || nFront, nFront, final ? Number(front) || ids.length : ids.length, final);
  grid.dataset.left = nFront;
  const first = new Map(els.filter((e) => !e.classList.contains("hide")).map((e) => [e, e.getBoundingClientRect()]));
  const leaving = els.filter((e) => !e.classList.contains("hide") && !keep.has(e.dataset.id));
  const settle = () => {
    for (const e of leaving) { e.classList.add("hide"); e.classList.remove("out"); }
    grid.classList.toggle("final", !!final);
    ids.forEach((id, i) => {
      const e = byId.get(id); if (!e) return;
      grid.appendChild(e);
      if (e.classList.contains("hide")) { e.classList.remove("hide"); e.classList.add("back"); }
      e.classList.toggle("dim", !final && i >= nFront);
      e.querySelector(".wt-tag").textContent = final ? (final.surprise === id ? "✨ Surprise" : `#${i + 1}`) : offer && i < 3 ? `#${i + 1}` : neu.has(id) ? "New" : "";
      if (final) { const im = e.querySelector("img"), t = S.titles.get(id); if (t?.poster_path) im.src = poster(t.poster_path, "w342"); }
    });
    for (const e of els) if (!keep.has(e.dataset.id)) grid.appendChild(e);   // hidden ones go last
    if (final) grid.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    if (!still) for (const [e, r] of first) {
      if (!keep.has(e.dataset.id)) continue;
      const n = e.getBoundingClientRect(); if (!n.width) continue;
      e.style.transition = "none";
      e.style.transform = `translate(${r.left - n.left}px, ${r.top - n.top}px) scale(${r.width / n.width})`;
      e.style.transformOrigin = "top left";
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const e of first.keys()) { e.style.transition = ""; e.style.transform = ""; }
      for (const e of els) e.classList.remove("back");
    }));
  };
  if (still || !leaving.length) return settle();
  leaving.forEach((e, i) => setTimeout(() => e.classList.add("out"), Math.min(i * 8, 260)));
  setTimeout(settle, Math.min(leaving.length * 8, 260) + 340);
}
function tickCount(el, a, b, of, final) {
  if (final) { el.innerHTML = `<b>Your 3</b> + a surprise <span class="muted">from ${of}</span>`; return; }
  const t0 = performance.now(), dur = RM.matches || a === b ? 0 : 650;
  const step = (now) => {
    const k = dur ? Math.min(1, (now - t0) / dur) : 1, v = Math.round(a + (b - a) * (1 - Math.pow(1 - k, 3)));
    if (el.dataset.picks) return;   // Usher's picks are showing: the count says so (renderPicks)
    el.innerHTML = `<b>${v}</b> up front <span class="muted">of ${of}</span>`;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// Movie Night: the guests see the same wall and the same cuts
function nightWall(to = null) {
  if (!U.fun || U.mode !== "night") return;
  const titles = U.fun.order.map((id) => { const t = S.titles.get(id) || U.fun.titles.get(id); return { id, title: t.title, year: t.year, poster_path: t.poster_path, ag: U.agreed?.has(id) ? "💞" : "" }; });
  if (to || U.wallSentFor !== U.fun) { U.wallSentFor = U.fun; nightSend("wall", { titles }); }
  const off = !U.final && U.fun.open()?.offer ? offerPicks(U.fun.open()) : null;
  nightSend("alive", { ids: U.fun.all(), picks: U.final ? { picks: U.final.picks, surprise: U.final.surprise } : off, from: U.wallFrom, front: U.fun.alive().length, fresh: U.final ? [] : U.fun.fresh() });
}

// Movie Night: people who joined answer the same card on their phones; their answers go into the brief with their name
function renderJoinQ() {
  const q = U.jQ, box = $("j-q");
  box.classList.toggle("hidden", !q);
  if (!q) return;
  if (q.map) {   // movie night: put your own ring on the map; they show together once everyone has one
    const mine = U.jSpot?.id === q.id ? U.jSpot.p : null;
    box.innerHTML = q.reveal
      ? `<div class="q-text">${FE?.overlap((q.rings || []).map((x) => x.p)) ? "Your rings overlap 💞" : "Different moods tonight"}</div>${feelPad({ rings: (q.rings || []).map((x) => ({ p: x.p, c: x.c })) })}<div class="fm-who">${(q.rings || []).map((x) => `<span class="on" style="--rc:${esc(x.c)}">${esc(x.name)}</span>`).join("")}</div>`
      : `<div class="q-text">${esc(q.text)}</div>${feelPad({ pick: mine, start: U.jSpot?.id === q.id ? U.jSpot.s : null, cls: "tap" })}<div class="q-opts"><button data-o="Doesn't matter" class="any ${U.jA === "Doesn't matter" ? "on" : ""}">Doesn't matter</button></div>`;
    wirePad(box.querySelector(".upad.tap"), { placed: (p, s) => { U.jSpot = { id: q.id, p, s }; U.jA = null; renderJoinQ(); nightSend("answer", { qid: q.id, spot: p, start: s, name: nameOf(S.user.id) }); } });
    box.querySelectorAll("[data-o]").forEach((b) => b.onclick = () => { U.jA = b.dataset.o; renderJoinQ(); nightSend("answer", { qid: q.id, o: b.dataset.o, name: nameOf(S.user.id) }); });
    return;
  }
  box.innerHTML = `<div class="q-text">${esc(q.text)}</div><div class="q-opts">${q.options.map((l) => `<button data-o="${esc(l)}" class="${U.jA === l ? "on" : ""}">${esc(l)}</button>`).join("")}<button data-o="Doesn't matter" class="any ${U.jA === "Doesn't matter" ? "on" : ""}">Doesn't matter</button></div>`;
  box.querySelectorAll("[data-o]").forEach((b) => b.onclick = () => { U.jA = b.dataset.o; renderJoinQ(); nightSend("answer", { qid: q.id, o: b.dataset.o, name: nameOf(S.user.id) }); });
}

// --- what's on the Usher screen ---
function showOnUsher(ts) {
  U.shown = ts;
  for (const t of ts) S.titles.set(t.id, t);
  renderUCards();
  nightSend("cards", { titles: ts.map((t) => ({ id: t.id, title: t.title, year: t.year, poster_path: t.poster_path, providers: t.providers })) });
}
function voteSummary(id) {
  const v = U.votes.get(id); if (!v || !v.size) return "";
  return [...v.entries()].map(([uid, x]) => `${x > 0 ? "👍" : "👎"} ${esc((U.joiners.get(uid) || "").split(" ")[0])}`).join(" ");
}
function renderUCards() {
  $("u-cards-label").classList.toggle("hidden", !U.shown.length);
  $("u-cards").innerHTML = U.shown.map((t) => `<div class="uc">${tile(t)}<div class="vs">${voteSummary(t.id)}</div></div>`).join("");
  $("u-cards").querySelectorAll(".tile").forEach((el) => el.onclick = () => titleSheet(S.titles.get(el.dataset.id)));
}
function renderShort() {
  // the shortlist: added to Want/Maybe during this talk, or 👍 from everyone who joined (and no 👎)
  for (const [id, v] of U.votes) if (U.joiners.size && v.size === U.joiners.size && [...v.values()].every((x) => x > 0)) U.short.add(id);
  const ts = [...U.short].map((id) => S.titles.get(id)).filter(Boolean);
  $("u-short-label").classList.toggle("hidden", !ts.length);
  $("u-short").innerHTML = ts.map((t) => tile(t)).join("");
  $("u-short").querySelectorAll(".tile").forEach((el) => el.onclick = () => titleSheet(S.titles.get(el.dataset.id)));
  nightSend("short", { ids: [...U.short] });
}
function renderPeople2() {
  $("u-people").innerHTML = U.mode === "night"
    ? `<span class="p">🍿 Movie Night</span>` + ([...U.joiners.values()].map((n) => `<span class="p">✅ ${esc(n.split(" ")[0])} joined</span>`).join("") || `<span class="p">Waiting for others to join…</span>`)
    : U.mode === "find" ? `<span class="p">🔎 Lost &amp; Found</span>` : `<span class="p">🎧 Just Me</span>`;
}

// =====================================================================================================================
// ---------- Lost & Found (Dec 16 2026): name a film or series they've seen but can't remember ----------
// =====================================================================================================================
// A third choice on Usher's start screen, beside Just Me and Movie Night (and Just Me hands over to it when they describe
// a film they've already seen). They describe what they remember by voice or typing; the lost-found function names
// candidates, checks each on TMDB and writes tap questions; usher/lostfound.js keeps the scores. A clear leader shows as
// a guess card (That's it / Not it); Not it asks what was off with tap answers and searches again; That's it saves it to
// the library (Seen 👍 / Seen 👎 / Want to rewatch). Usher listens and says a line only at a guess (owner's Usher rules:
// questions on screen not spoken, no open "what else" question, mic on with Mute, "Got it" after spoken answers).
let LFM = null;
async function lfModule() { LFM = LFM || await import("./usher/lostfound.js?v=" + Date.now()); return LFM; }
const lfKind = () => (U.lf?.media === "tv" ? "series" : "film");
// the start screen button (built here too: a phone may keep an older index.html)
function lfButton() {
  const box = document.querySelector("#u-start .u-modes"); if (!box) return;
  let b = box.querySelector('.u-mode[data-mode="find"]');
  if (!b) {
    box.insertAdjacentHTML("beforeend", `<button class="u-mode" data-mode="find">
      <span class="u-mi find" aria-hidden="true">🔎</span>
      <span class="u-mt"><b>Lost &amp; Found</b><span>Name a film or series you've seen but forgot</span><em>🔕 Private · nobody is notified</em></span>
      <span class="u-chev" aria-hidden="true">›</span></button>`);
    b = box.lastElementChild;
  }
  b.onclick = () => startUsher("find");
}
try { lfButton(); } catch (e) { console.warn("lost & found button:", e.message); }

// the middle of the screen (candidates or a guess) lives in its own box, built once
function lfBox() {
  let m = $("u-lf");
  if (!m) { const mid = document.querySelector("#u-live .u-mid") || $("u-live"); m = document.createElement("div"); m.id = "u-lf"; mid.prepend(m); }
  return m;
}
function lfSeen() {
  const out = [];
  for (const s of S.swipes.values()) if (s.status === "watched" && s.titles?.media_type === U.lf?.media && s.titles?.title) out.push(s.titles.title);
  return out.slice(0, 80);
}
async function lfStartState(memory) {
  const M = await lfModule();
  U.lf = M.createRecall({ media: S.media === "tv" ? "tv" : "movie" });
  U.lfView = "describe"; U.lfBusy = false; U.lfGuess = null; U.lfSkip = new Set(); U.lfN = 0;
  if (memory) { U.lf.remember(memory); lfSearch(); }
}
// what they remember, by typing or by voice (remember): add it and search again
function lfRemember(text, media) {
  if (!U.lf || !String(text || "").trim()) return false;
  if (media === "series" || media === "film") U.lf.setMedia(media === "series" ? "tv" : "movie");
  U.lf.remember(text); U.lfAuto = 0; logStep("memory", text, [], U.lastLfVia || "typed");
  clearTimeout(U.lfDeb); U.lfDeb = setTimeout(lfSearch, 1200);   // Usher sometimes calls remember twice in a row
  return true;
}
async function lfSearch() {
  const r = U.lf; if (!r) return;
  if (U.lfBusy) { U.lfAgain = true; return; }   // something new came while it searched: once more when this one ends
  U.lfBusy = true; U.lfAgain = false; U.lfGuess = null; U.lfPhase = 0; renderQ();
  const what = r.memory.slice(-3).join(" ");
  uSay(r.rounds
    ? `(App: searching again with what they just said: "${what}". Say ONE short line, thinking out loud about it. No title guesses, no questions.)`
    : `(App: searching now for the ${lfKind()} they described: "${what}". Say ONE short, warm line thinking out loud about it, like it rings a bell. No title guesses, no questions.)`);
  const news = [
    [9000, `(App: news: the ${lfKind()}s that could fit are named; now checking each one is real and reading its actual plot. One short line about that. No titles, no questions.)`],
    [24000, `(App: news: comparing each plot with what they remember, detail by detail. One short line. No titles, no questions.)`],
    [42000, `(App: news: nearly done, writing a few quick questions to tell the last ones apart. One short line. No titles.)`],
  ];
  const timers = news.map(([ms, line], i) => setTimeout(() => { if (U.lf === r && U.lfBusy) { U.lfPhase = i + 1; renderQ(); uSay(line); } }, ms));
  let res = null;
  try { res = await busyWhile(fn(r.body(lfSeen()), "lost-found")); } catch (e) { toast("Couldn't search just now. " + friendly(e), 3500); }
  timers.forEach(clearTimeout);
  U.lfBusy = false;
  if (U.lf !== r) return;
  if (U.lfAgain) { U.lfAgain = false; if (res) r.load(res); return lfSearch(); }
  if (!res) { U.lfView = r.all().length ? "stuck" : "describe"; return renderQ(); }
  r.load(res);
  if (!r.all().length) {
    U.lfView = "describe";
    const busy = res.note === "busy";
    toast(busy ? "The search was slow just now. Try again in a moment." : "No match yet. Add another detail you remember.", 3800);
    uSay(busy ? "(App: the search timed out this time, nothing was found yet. Say one short line that it was slow and they can try again in a moment.)" : "(App: nothing matched yet. Say one short line that nothing matched yet and that any other detail they remember will help.)");
    return renderQ();
  }
  const top = r.live().slice(0, 3).map((c) => `${c.title} (${c.year ?? "?"})`).join(", ");
  U.talk?.note?.(`(App: searched for the ${lfKind()}. Up front now: ${top || "nothing yet"}. Questions are on screen; don't read them out.)`);
  lfStep();
}
// what comes next: a guess when one clearly leads, else the most useful question, else search again (or ask for more)
function lfStep() {
  const r = U.lf; if (!r) return;
  const lead = r.lead();
  if (lead && !U.lfSkip.has(lead.id)) return lfShowGuess(lead.id, true);
  const q = r.next();
  if (q) { U.lfQ = q; U.lfView = "question"; U.lfN++; logStep("question", q.question, q.options, "lost-found"); return renderQ(); }
  // at most two searches in a row on its own; then the closest ones stay up and they can tap one or add a detail
  if (!r.all().length || (U.lfAuto || 0) >= 2) { U.lfView = r.all().length ? "stuck" : "describe"; return renderQ(); }
  U.lfAuto = (U.lfAuto || 0) + 1; lfSearch();
}
function lfShowGuess(id, auto) {
  const c = U.lf?.cand(id); if (!c) return;
  U.lfGuess = id; U.lfView = "guess"; renderQ();
  logStep("guess", `${c.title} (${c.year ?? "?"})`, [], auto ? "lead" : "tap");
  const aka = c.aka?.length ? ` Also known as: ${c.aka.join(", ")}.` : "";
  uSayNow(`(App: on screen now, the best guess: ${c.title} (${c.year ?? "?"}) [${shortId(c.id)}].${aka} Why it fits: ${c.why || "it matches what they said"}. Say ONE short line, like "Could it be ${c.title}${c.aka?.length ? `, also called ${c.aka[0]}` : ""}?", nothing more. Don't tell the plot. Call verdict only when they clearly say yes or no; a title that is one of its other names means yes.)`);
}
const SEEN_KEYS_SAID = () => G.SEEN_KEYS.map((k) => `"${SEEN[k].label}"`).join(", ");
async function lfVerdict(it, note = "", via = "tap") {
  const r = U.lf, id = U.lfGuess, c = id && r?.cand(id); if (!c) return { error: "No guess is on screen right now." };
  U.lastLfVia = via;
  if (it) {
    r.markFound(id); U.lfView = "found"; renderQ(); logStep("found", `${c.title} (${c.year ?? "?"})`, [], via);
    buzz("select");
    ensureTitle(id).catch(() => {});   // in the app, ready for the library buttons
    return { ok: true, id: shortId(id), say_after: `Say one happy line that it's ${c.title}. They can mark it on screen (${SEEN_KEYS_SAID()}, or Want to rewatch), or ask you to save or move it, or anything else in their library.` };
  }
  r.ruleOut(id, note); U.lfGuess = null; logStep("not it", c.title, [], via);
  if (note) { lfSearch(); return { ok: true, say_after: "Say \"Got it\" at most; the app searches again." }; }
  U.lfView = "off"; renderQ();
  return { ok: true, say_after: "Say nothing; the screen asks what was off." };
}
async function lfCall(name, a) {
  if (!U.lf) return { error: "Lost & Found isn't open." };
  if (name === "remember") { U.lastLfVia = "voice"; lfRemember(a.memory, a.media); return { ok: true, say_after: "Say \"Got it\" at most; the app is searching." }; }
  if (name === "verdict") return lfVerdict(!!a.it, a.note || "", "voice");
  if (name === "answer") {
    const q = U.lfView === "question" ? U.lfQ : null;
    if (!q) return { error: "No question is on screen right now." };
    const want = norm(a.option).join(" ");
    const i = a.option === "*" ? -1 : q.options.findIndex((o) => norm(o).join(" ") === want || (want && norm(o).join(" ").includes(want)));
    if (i < 0 && a.option !== "*") { lfRemember(`${q.question} ${a.option}`); return { ok: true, say_after: "Say \"Got it\" at most." }; }
    lfAnswer(i, "voice"); return { ok: true, say_after: "Say \"Got it\" at most." };
  }
  return { error: "Unknown." };
}
function lfAnswer(i, via = "tap") {
  const q = U.lfQ; if (!q || !U.lf) return;
  U.lf.answer(q, i); U.lfQ = null; U.lfAuto = 0;
  logStep("answer", i < 0 ? "Not sure" : q.options[i], [], via);
  lfStep();
}
// Just Me heard them describe a film they've seen: switch over with what they said
async function lfFromJustMe(a) {
  const memory = String(a.memory || "").trim(); if (!memory) return { error: "Pass what they remembered." };
  setTimeout(async () => {
    const t = U.talk; U.talk = null;
    try { t?.stop(); } catch {}
    await startUsher("find", { memory, media: a.media });
  }, 1800);   // their "Let's find it" line finishes first
  return { ok: true, say_after: "Say one short line, like \"Let's find it\". The app switches to Lost & Found." };
}

const lfPoster = (c, size = "w185") => c?.poster_path ? `<img src="${poster(c.poster_path, size)}" alt="" loading="lazy">` : `<span class="lf-noimg">🎬</span>`;
function renderLF() {
  const box = $("u-q"), mid = lfBox(), r = U.lf, off = U.paused && !U.talk;
  $("u-ask")?.classList.add("hidden");
  applyMic();
  const cands = r.all(), live = new Set(r.live().map((c) => c.id));
  // the middle: a guess or what was found big; otherwise the candidates so far (tap one to see it as a guess)
  const view = U.lfBusy ? "busy" : U.lfView;
  let midKey = [view, U.lfGuess, cands.map((c) => c.id + (live.has(c.id) ? "" : "~")).join(",")].join("|");
  if (mid.dataset.key !== midKey) {
    mid.dataset.key = midKey;
    const found = r.found;
    if (view === "found" && found) {
      mid.innerHTML = `<div class="lf-big found"><div class="lf-pic">${lfPoster(found, "w342")}</div><div class="lf-info"><span class="lf-tag">Found it</span>
        <b>${esc(found.title)}</b>${found.aka?.length ? `<span class="lf-aka">Also known as ${esc(found.aka.slice(0, 2).join(", "))}</span>` : ""}<span class="muted small">${found.year ?? ""}${found.genres?.length ? " · " + esc(found.genres.slice(0, 2).join(", ")) : ""}</span>
        <div class="lf-lib">${[...G.SEEN_KEYS.map((k) => [k, seenLabel(k)]), ["want", "♥ Want to rewatch"]].map(([k, l]) => `<button class="btn btn-dark sm" data-k="${k}">${l}</button>`).join("")}</div>
        <button class="lf-link" data-act="info">More about it</button></div></div>`;
    } else if (view === "guess" && U.lfGuess && r.cand(U.lfGuess)) {
      const c = r.cand(U.lfGuess);
      mid.innerHTML = `<div class="lf-big"><div class="lf-pic">${lfPoster(c, "w342")}</div><div class="lf-info"><span class="lf-tag">Could it be…</span>
        <b>${esc(c.title)}</b>${c.aka?.length ? `<span class="lf-aka">Also known as ${esc(c.aka.slice(0, 2).join(", "))}</span>` : ""}<span class="muted small">${c.year ?? ""}${c.genres?.length ? " · " + esc(c.genres.slice(0, 2).join(", ")) : ""}</span>
        ${c.why ? `<p class="lf-why">${esc(c.why)}</p>` : ""}${c.overview ? `<p class="lf-plot">${esc(c.overview)}</p>` : ""}</div></div>`;
    } else if (cands.length) {
      mid.innerHTML = `<div class="u-label">${view === "stuck" ? "Closest so far" : "Could be"}</div><div class="lf-row">${cands.slice(0, 10).map((c) =>
        `<button class="lf-c${live.has(c.id) ? "" : " back"}" data-id="${esc(c.id)}">${lfPoster(c)}<span>${esc(c.title)}</span></button>`).join("")}</div>`;
    } else {
      mid.innerHTML = view === "busy" ? "" : `<div class="lf-hint"><div class="lf-hint-i">🔎</div><b>What do you remember?</b><span>The story, a scene, an actor, roughly when you saw it. Talk to Usher or type it below.</span></div>`;
    }
    mid.querySelectorAll(".lf-c").forEach((b) => b.onclick = () => { U.talk?.active?.(); lfShowGuess(b.dataset.id, false); });
    mid.querySelectorAll(".lf-lib button").forEach((b) => b.onclick = async () => {
      const f = r.found; if (!f) return; b.disabled = true;
      const res = await libMark(f.id, b.dataset.k, "tap");
      if (res?.ok) mid.querySelectorAll(".lf-lib button").forEach((x) => x.classList.toggle("on", x === b)); b.disabled = false;
    });
    const inf = mid.querySelector('[data-act="info"]'); if (inf) inf.onclick = async () => { const t = await ensureTitle(r.found?.id); if (t) titleSheet(t); };
  }
  // the dock: describe box, a question, what was off, the guess buttons, or a short thinking line
  const q = U.lfQ;
  const key = [view, off ? 1 : 0, q?.question || "", r.memory.length, U.lfGuess || "", r.media, view === "busy" ? U.lfPhase || 0 : ""].join("|");
  box.classList.remove("hidden");
  if (box.dataset.key === key) {
    if (view === "question" && q) { const n = r.counts(q).n; n.forEach((x, i) => { const el = box.querySelector(`.q-row[data-i="${i}"] .q-n`); if (el) el.textContent = x ? `${x} could be it` : ""; }); }
    return;
  }
  box.dataset.key = key; box.classList.toggle("thinking", view === "busy");
  const typeBox = (ph) => `<form class="q-type"><input type="text" maxlength="300" enterkeyhint="send" autocomplete="off" placeholder="${esc(ph)}"><button type="submit" aria-label="Send">➤</button></form>`;
  if (view === "busy") {
    box.innerHTML = `<div class="q-think" role="status"><span class="q-dots"><i></i><i></i><i></i></span><span class="q-shim">${[r.rounds ? "Looking again with what you said…" : `Thinking of ${lfKind()}s that fit…`, "Checking each one and reading its plot…", "Comparing plots with what you remember…", "Nearly there…"][U.lfPhase || 0]}</span></div>`;
  } else if (view === "describe") {
    box.innerHTML = `<div class="q-head"><span class="q-step">Lost &amp; Found</span><span class="lf-media">${["movie", "tv"].map((m) => `<button class="lf-m${r.media === m ? " on" : ""}" data-m="${m}">${m === "tv" ? "Series" : "Film"}</button>`).join("")}</span></div>
      <form class="lf-desc"><textarea rows="3" maxlength="600" placeholder="e.g. a guy wakes up alone on a spaceship, can't remember why, and makes friends with an alien"></textarea>
      <button class="btn btn-red sm" type="submit">Find it</button></form>`;
  } else if (view === "question" && q) {
    const n = r.counts(q).n;
    box.innerHTML = `<div class="q-head"><span class="q-step">Question ${U.lfN || 1}</span><span class="q-fit">${r.live().length} could be it</span></div>
      <div class="q-main"><div class="q-text">${esc(q.question)}</div></div>
      <div class="q-rows">${q.options.map((o, i) => `<button class="q-row" data-i="${i}"><span class="q-l">${esc(o)}</span><span class="q-n">${n[i] ? `${n[i]} could be it` : ""}</span></button>`).join("")}</div>
      <button class="q-row any q-anyrow" data-i="-1"><span class="q-l">Not sure</span></button>${typeBox("Or type something you remember…")}`;
  } else if (view === "guess") {
    box.innerHTML = `<div class="lf-yn"><button class="btn btn-red" data-v="1">✓ That's it</button><button class="btn btn-dark" data-v="0">✕ Not it</button></div>
      <button class="lf-link" data-act="skip">Not sure, keep asking</button>`;
  } else if (view === "off") {
    const last = r.lastRuled();
    box.innerHTML = `<div class="q-head"><span class="q-step">Not ${esc(last?.title || "it")}</span></div><div class="q-main"><div class="q-text">What was off?</div></div>
      <div class="q-rows">${LFM.OFF_OPTIONS.filter((o) => !(o === "It was a series" && r.media === "tv") && !(o === "It was a film" && r.media === "movie")).map((o) => `<button class="q-row" data-o="${esc(o)}"><span class="q-l">${esc(o)}</span></button>`).join("")}</div>
      ${typeBox("Or type what was different…")}${last ? `<button class="lf-link" data-act="undo">Wait, it was ${esc(last.title)}</button>` : ""}`;
  } else if (view === "found") {
    box.innerHTML = `<div class="lf-yn"><button class="btn btn-dark" data-act="again">🔎 Find another</button></div>`;
  } else {   // stuck
    box.innerHTML = `<div class="q-head"><span class="q-step">Not pinned down yet</span></div>
      <div class="q-main"><div class="q-text">Tap one above to check it, or add a detail and I'll look again.</div></div>${typeBox("Add a detail you remember…")}`;
  }
  if (!RM.matches) box.animate?.([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
  const act = () => { U.talk?.active?.(); uHush(); };
  box.querySelectorAll(".lf-m").forEach((b) => b.onclick = () => { act(); r.setMedia(b.dataset.m); box.dataset.key = ""; renderQ(); });
  const d = box.querySelector(".lf-desc");
  if (d) {
    const ta = d.querySelector("textarea"); ta.oninput = () => U.talk?.active?.();
    d.onsubmit = (e) => { e.preventDefault(); const v = ta.value.trim(); if (!v) return ta.focus(); act(); ta.blur(); U.lastLfVia = "typed"; lfRemember(v); };
  }
  box.querySelectorAll(".q-row[data-i]").forEach((b) => b.onclick = () => { act(); lfAnswer(Number(b.dataset.i), "tap"); });
  box.querySelectorAll(".q-row[data-o]").forEach((b) => b.onclick = () => {
    act(); const last = r.lastRuled(); if (last) r.setOff(last.id, b.dataset.o);
    const o = b.dataset.o;
    if (o === "It was a series" || o === "It was a film") r.setMedia(o === "It was a series" ? "tv" : "movie");
    logStep("what was off", o, [], "tap"); U.lfAuto = 0; lfSearch();
  });
  box.querySelectorAll(".lf-yn [data-v]").forEach((b) => b.onclick = () => { act(); lfVerdict(b.dataset.v === "1"); });
  const un = box.querySelector('[data-act="undo"]');
  if (un) un.onclick = () => { act(); const last = r.lastRuled(); if (!last || !r.unRule(last.id)) return; U.lfGuess = last.id; logStep("undo not it", last.title, [], "tap"); lfVerdict(true); };
  const sk = box.querySelector('[data-act="skip"]'); if (sk) sk.onclick = () => { act(); U.lfSkip.add(U.lfGuess); U.lfGuess = null; lfStep(); };
  const ag = box.querySelector('[data-act="again"]'); if (ag) ag.onclick = () => { act(); lfStartState().then(() => { renderQ(); uSay(`(App: they want to find another ${lfKind()}. Say one short line inviting them to tell you what they remember.)`); }); };
  const f = box.querySelector(".q-type");
  if (f) f.onsubmit = (e) => {
    e.preventDefault(); const inp = f.querySelector("input"), v = inp.value.trim(); if (!v) return;
    act(); inp.value = ""; inp.blur(); U.lastLfVia = "typed";
    if (view === "off") { const last = r.lastRuled(); if (last) r.setOff(last.id, v); lfSearch(); }
    else { if (view === "question" && U.lfQ) { U.lf.answer(U.lfQ, -1); U.lfQ = null; } lfRemember(v); }
  };
}

// =====================================================================================================================
// ---------- Movie Night: the host talks to Usher, others join from their phones and vote (Supabase Realtime broadcast) ----------
// =====================================================================================================================
let nightChan = null, nightBannerTimer = null;
function nightSend(event, payload) {
  if (!nightChan || !(U.mode === "night" && U.talk) && !U.joinedHost) return;
  nightChan.send({ type: "broadcast", event, payload: { ...payload, from: S.user.id } });
}
// every phone in the room listens, so a running Movie Night shows up as a banner to join
function subscribeNight() {
  if (nightChan) sb.removeChannel(nightChan);
  const room = S.room;
  nightChan = sb.channel(`night-${S.room.id}`, { config: { broadcast: { self: false } } });
  const on = (ev, f) => nightChan.on("broadcast", { event: ev }, ({ payload }) => f(payload || {}));
  // ---- heard by everyone ----
  on("beat", (p) => {
    if (U.joinedHost === p.from || (U.mode === "night" && U.talk)) return;
    showNightBanner(p);
  });
  on("end", (p) => { hideNightBanner(); if (U.joinedHost === p.from) { toast("Movie Night ended"); exitJoin(); } });
  // ---- heard by people who joined ----
  on("cards", (p) => { if (U.joinedHost === p.from) { for (const t of p.titles || []) S.titles.set(t.id, { ...S.titles.get(t.id), ...t }); U.jCards = p.titles || []; renderJoinCards(); } });
  on("short", (p) => { if (U.joinedHost === p.from) { U.jShort = p.ids || []; renderJoinShort(); } });
  on("propose", (p) => { if (U.joinedHost === p.from) askConfirm(p); });
  on("ask", (p) => { if (U.joinedHost === p.from) { if (U.jQ?.id !== p.id) U.jA = null; U.jQ = p.id ? p : null; renderJoinQ(); } });
  on("locked", (p) => { if (U.joinedHost === p.from) { exitJoin(); showTonight({ title_ids: p.ids }); } });
  // ---- heard by the host ----
  on("join", (p) => {
    if (!(U.mode === "night" && U.talk)) return;
    U.joiners.set(p.from, p.name || "Someone"); renderPeople2();
    U.talk.nudge(`(App message: ${p.name} joined Movie Night on their own phone. They can see the titles you show and vote on them.)`);
    if (U.shown.length) showOnUsher(U.shown); renderShort(); if (B && F) renderQ(); nightWall(true);
  });
  on("leave", (p) => { if (U.joiners.delete(p.from)) { renderPeople2(); U.talk?.nudge(`(App message: ${p.name} left Movie Night.)`); } });
  on("vote", (p) => {
    if (!(U.mode === "night" && U.talk) || !U.joiners.has(p.from)) return;
    (U.votes.get(p.id) || U.votes.set(p.id, new Map()).get(p.id)).set(p.from, p.v);
    renderUCards(); renderShort();
    const t = S.titles.get(p.id);
    U.talk.nudge(`(App message: ${p.name} voted ${p.v > 0 ? "thumbs up 👍" : "thumbs down 👎"} on ${t?.title || "a title"}. Take it into account; you don't have to answer this message.)`);
  });
  on("answer", (p) => {   // a guest's tap counts too; a title moves back only when NOBODY chose its answer
    if (!(U.mode === "night" && U.talk) || !U.joiners.has(p.from) || !U.fun || U.final) return;
    const who = (p.name || "").split(" ")[0];
    if (Array.isArray(p.spot)) { mapAnswer(p.qid, p.spot, false, p.from, Array.isArray(p.start) ? p.start : null); return; }
    if (U.fun.open()?.map && U.fun.open().id === p.qid) return;   // "Doesn't matter" from one phone leaves the map open for the others
    const r = U.fun.answer(p.o === "Doesn't matter" ? "*" : p.o, p.qid, false);
    if (!r) return;
    B.applyPatch(U.brief, { note: `${who}: ${r.step.question} → ${p.o}` }); renderBrief();
    paintWall(); nightWall();
    U.talk.nudge(`(App message: ${who} tapped "${p.o}" on their phone for "${r.step.question}". ${U.fun.alive().length} are up front now. Carry on; you don't have to answer this.)`);
  });
  on("wall", (p) => { if (U.joinedHost === p.from) { for (const t of p.titles || []) if (!S.titles.has(t.id)) S.titles.set(t.id, t); const had = new Set((U.jWall || []).map((t) => t.id)), same = U.jWall?.length && (p.titles || []).slice(0, U.jWall.length).every((t, i) => t.id === U.jWall[i].id);
    if (same) { for (const t of (p.titles || []).filter((t) => !had.has(t.id))) makeTile($("j-wall"), t).classList.add("hide"); trickle($("j-wall")); } else buildWall($("j-wall"), p.titles || []);
    U.jWall = p.titles || []; renderJoinCards(); } });
  on("alive", (p) => { if (U.joinedHost === p.from && U.jWall?.length) { animateWall($("j-wall"), $("j-count"), p.ids || [], p.final || null, p.front ?? p.from, p.fresh || null); renderPicks($("j-wall"), $("j-count"), p.picks || null, null); } });
  on("note", (p) => { if (U.mode === "night" && U.talk && U.joiners.has(p.from)) U.talk.nudge(`(App message: ${p.name} typed: "${String(p.text).slice(0, 80)}")`); });
  on("confirm", (p) => onConfirm(p));
  // ---- room membership changes ----
  on("room-deleted", (p) => { closeSheet(); roomGone(room.id, `${(p.name || "The creator").split(" ")[0]} deleted “${room.name}”`); });
  on("kicked", (p) => { if (p.uid === S.user.id) { closeSheet(); roomGone(room.id, `You were removed from “${room.name}”`); } else refreshRoom(); });
  on("room-left", () => refreshRoom());
  // someone changed the room icon: it lands in everyone's header with the same pop
  on("room-icon", (p) => { if (!S.room || room.id !== S.room.id || !p.icon) return; S.room.icon = p.icon; renderRoomIcons(true); renderRoomList(); });
  nightChan.subscribe();
}

// --- host side ---
function startNightHost(ping = true) {   // ping false: "Continue with Usher" in the same Movie Night, nobody is pinged again
  const me = nameOf(S.user.id);
  clearInterval(U.beat);
  if (ping) notify("movienight", `🍿 ${me} started Movie Night`, "Tap to help pick what to watch", `./?room=${S.room.id}&night=${S.user.id}`);
  const beat = () => nightSend("beat", { name: S.members.find((m) => m.id === S.user.id)?.name || me, since: U.startedAt });
  beat(); U.beat = setInterval(beat, 8000);
}
function endNightHost() {
  clearInterval(U.beat); U.beat = null;
  if (U.mode === "night") { nightChan?.send({ type: "broadcast", event: "end", payload: { from: S.user.id } }); }
  if (U.proposal) { clearTimeout(U.proposal.timer); U.proposal = null; }
}
$("u-lock").onclick = () => {
  const ids = [...new Set([...U.short, ...U.shown.map((t) => t.id)])].filter((id) => S.titles.get(id)).slice(0, 12);
  if (!ids.length) return toast("Ask Usher for some ideas first");
  openSheet(`<h3>🔒 Lock in tonight</h3><div class="muted small">Pick one, or two for a double feature.</div>
    <div class="u-row big" id="lock-pick">${ids.map((id) => `<div class="uc"><label>${tile(S.titles.get(id))}<input type="checkbox" value="${esc(id)}" style="margin:6px auto;display:block"></label></div>`).join("")}</div>
    <button class="btn btn-red" id="lock-go">Lock in</button>`);
  $("lock-go").onclick = () => {
    const pick = [...$("sheet-body").querySelectorAll("input:checked")].map((x) => S.titles.get(x.value)).slice(0, 3);
    if (!pick.length) return toast("Tick at least one");
    closeSheet(); proposeTonight(pick);
  };
};
function proposeTonight(ts) {
  const names = ts.map((t) => t.title).join(" + ");
  if (!U.joiners.size) { lockTonight(ts); return { ok: true, locked: true, note: "Locked. Everyone in the room was notified." }; }
  if (U.proposal) clearTimeout(U.proposal.timer);
  U.proposal = { ids: ts.map((t) => t.id), names, answers: new Map(), timer: setTimeout(() => {
    if (!U.proposal) return;
    const missing = [...U.joiners.keys()].filter((id) => !U.proposal.answers.has(id)).map((id) => U.joiners.get(id).split(" ")[0]);
    U.proposal = null; toast(`No answer from ${missing.join(", ")} — not locked`);
    U.talk?.nudge(`(App message: ${missing.join(", ")} didn't confirm in time, so tonight's pick was not locked. Ask what they'd like.)`);
  }, 90000) };
  nightSend("propose", { ids: U.proposal.ids, titles: ts.map((t) => ({ id: t.id, title: t.title, year: t.year, poster_path: t.poster_path })), name: nameOf(S.user.id) });
  toast(`Asked ${[...U.joiners.values()].map((n) => n.split(" ")[0]).join(", ")} to confirm ${names}…`, 4000);
  return { status: "waiting", note: "The others were asked to confirm on their phones. You'll get an app message when they answer." };
}
function onConfirm(p) {
  if (!U.proposal || !U.joiners.has(p.from)) return;
  U.proposal.answers.set(p.from, !!p.ok);
  const who = (p.name || "").split(" ")[0];
  if (!p.ok) {
    clearTimeout(U.proposal.timer); U.proposal = null;
    toast(`${who} isn't sure — not locked`);
    U.talk?.nudge(`(App message: ${who} said no to locking that in. Ask what they'd prefer.)`);
    return;
  }
  if ([...U.joiners.keys()].every((id) => U.proposal.answers.get(id) === true)) {
    const ts = U.proposal.ids.map((id) => S.titles.get(id)).filter(Boolean);
    clearTimeout(U.proposal.timer); U.proposal = null;
    lockTonight(ts);
    U.talk?.nudge(`(App message: everyone confirmed. Tonight's pick is locked: ${ts.map((t) => t.title).join(" + ")}. Say a short happy goodbye.)`);
  }
}
async function lockTonight(ts) {
  const ids = ts.map((t) => t.id);
  const { error } = await sb.from("room_tonight").insert({ room_id: S.room.id, title_ids: ids, picked_by: S.user.id });
  if (error) return toast(friendly(error));
  const where = ts[0]?.providers?.stream?.length ? ` · on ${ts[0].providers.stream[0]}` : "";
  notify("tonight", `🍿 Tonight: ${ts.map((t) => t.title).join(" + ")}`, `Picked by ${nameOf(S.user.id)}${where}`, `./?room=${S.room.id}`);
  nightSend("locked", { ids });
  showTonight({ title_ids: ids });
  buzz("match");
}

// --- joining someone else's Movie Night ---
function showNightBanner(p) {
  const b = $("night-banner");
  b.innerHTML = `🍿 ${esc((p.name || "Someone").split(" ")[0])} is hosting Movie Night <button id="nb-join">Join</button><button class="bx" id="nb-x">✕</button>`;
  b.classList.remove("hidden");
  $("nb-join").onclick = () => joinNight(p.from, p.name);
  $("nb-x").onclick = () => { b.classList.add("hidden"); U.bannerDismissed = p.from; };
  if (U.bannerDismissed === p.from) b.classList.add("hidden");
  clearTimeout(nightBannerTimer); nightBannerTimer = setTimeout(hideNightBanner, 25000); // no heartbeat for a while: it's over
}
function hideNightBanner() { $("night-banner").classList.add("hidden"); }
function joinNight(host, name) {
  hideNightBanner();
  U.joinedHost = host; U.jCards = []; U.jShort = []; U.myVotes = new Map(); U.jQ = null; U.jA = null; U.jWall = []; renderJoinQ();
  $("j-wall").innerHTML = ""; $("j-count").textContent = ""; renderPicks($("j-wall"), $("j-count"), null, null);
  $("u-join-title").textContent = `🍿 Movie Night with ${(name || "your room").split(" ")[0]}`;
  uShow("u-join"); $("usher").classList.remove("hidden");
  renderJoinCards(); renderJoinShort();
  nightSend("join", { name: S.members.find((m) => m.id === S.user.id)?.name || "Someone" });
}
function leaveNight() { nightSend("leave", { name: nameOf(S.user.id) }); exitJoin(); }
function exitJoin() { U.joinedHost = null; $("usher").classList.add("hidden"); uShow("u-start"); }
$("j-leave").onclick = leaveNight;
$("j-send").onclick = () => {
  const text = $("j-note").value.trim(); if (!text) return;
  nightSend("note", { name: nameOf(S.user.id), text }); $("j-note").value = ""; toast("Sent to Usher");
};
function renderJoinCards() {
  $("j-cards").innerHTML = (U.jCards || []).map((t) => {
    const v = U.myVotes?.get(t.id) || 0;
    return `<div class="uc">${tile(t)}<div class="vb"><button data-v="1" data-id="${esc(t.id)}" class="${v > 0 ? "on" : ""}">👍</button><button data-v="-1" data-id="${esc(t.id)}" class="${v < 0 ? "on" : ""}">👎</button></div></div>`;
  }).join("") || (U.jWall?.length ? "" : `<div class="muted small">Waiting for Usher to suggest something…</div>`);
  $("j-cards").querySelectorAll(".tile").forEach((el) => el.onclick = () => titleSheet(S.titles.get(el.dataset.id)));
  $("j-cards").querySelectorAll("[data-v]").forEach((b) => b.onclick = () => {
    const v = Number(b.dataset.v); U.myVotes.set(b.dataset.id, v); renderJoinCards();
    nightSend("vote", { id: b.dataset.id, v, name: nameOf(S.user.id) });
  });
}
function renderJoinShort() {
  const ts = (U.jShort || []).map((id) => S.titles.get(id)).filter(Boolean);
  $("j-short-label").classList.toggle("hidden", !ts.length);
  $("j-short").innerHTML = ts.map((t) => tile(t)).join("");
}
function askConfirm(p) {
  const names = (p.titles || []).map((t) => t.title).join(" + ");
  for (const t of p.titles || []) S.titles.set(t.id, { ...S.titles.get(t.id), ...t });
  openSheet(`<h3>🔒 Lock in tonight?</h3><div class="u-row big">${(p.titles || []).map((t) => tile(t)).join("")}</div>
    <div class="ov">${esc((p.name || "The host").split(" ")[0])} wants to lock in <b>${esc(names)}</b>.</div>
    <div class="opts"><button class="btn btn-red" id="cf-yes">✓ Yes</button><button class="btn btn-dark" id="cf-no">✕ Not this</button></div>`);
  const answer = (ok) => { closeSheet(); nightSend("confirm", { ok, name: nameOf(S.user.id) }); toast(ok ? "Confirmed" : "Sent", 2200, ok); };
  $("cf-yes").onclick = () => answer(true); $("cf-no").onclick = () => answer(false);
}
// opened from the push notification
window.addEventListener("movienight-open", (e) => { const host = e.detail; if (host && host !== S.user.id) joinNight(host, S.members.find((m) => m.id === host)?.name); });

// --- tonight's pick: a banner for everyone in the room (kept for 12 hours) ---
async function loadTonight() {
  const { data } = await sb.from("room_tonight").select("*").eq("room_id", S.room.id).order("picked_at", { ascending: false }).limit(1);
  const r = data?.[0];
  if (r && Date.now() - new Date(r.picked_at).getTime() < 12 * 3600e3) showTonight(r); else $("tonight-banner").classList.add("hidden");
}
async function showTonight(r) {
  const key = (r.id || "") + r.title_ids.join(",");
  if (store.get("tonightSeen") === key) return;
  const ts = (await Promise.all(r.title_ids.map(ensureTitle))).filter(Boolean);
  if (!ts.length) return;
  const where = ts[0].providers?.stream?.length ? ` · ${esc(ts[0].providers.stream[0])}` : "";
  const b = $("tonight-banner");
  b.innerHTML = `🍿 Tonight: <span style="cursor:pointer;text-decoration:underline" id="tb-open">${esc(ts.map((t) => t.title).join(" + "))}</span>${where}<button class="bx" id="tb-x" style="color:#000">✕</button>`;
  b.classList.remove("hidden");
  $("tb-open").onclick = () => titleSheet(ts[0]);
  $("tb-x").onclick = () => { b.classList.add("hidden"); store.set("tonightSeen", key); };
}

// ---------- instant open: show the last screen from this phone straight away, then refresh it ----------
// (stale-while-revalidate, like Instagram/Tinder: cached cards first, fresh data a moment later)
function saveSnap() {
  if (!S.user || !S.room) return;
  try {
    store.set("snap", JSON.stringify({ uid: S.user.id, room: S.room, media: S.media, ts: Date.now(),
      members: S.members.map(({ id, name, avatar }) => ({ id, name, avatar })), customMoods: S.customMoods || [],
      deck: S.deck.filter((t) => !t.qcard && (t.back || !S.swipes.has(t.id))).slice(0, 30) }));
  } catch { /* storage full: skip */ }
}
// ---------- the app's own files kept on the phone (sw.js) ----------
// Registered on every phone (not only when notifications are on), a few seconds after opening so it never competes
// with the first screen. Each open then asks it to check for newer files; a newer version is used from the next open.
// A page left open in the background reloads itself onto the new version when you come back after a while,
// unless something is in progress (a sheet, Usher, More like this).
let updateReady = false, swHiddenAt = 0;
if ("serviceWorker" in navigator) {
  setTimeout(() => {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" })
      .then((r) => { swReg ||= r; navigator.serviceWorker.controller?.postMessage({ type: "refresh" }); })
      .catch((e) => console.warn("sw", e));
  }, 4000);
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "update-ready") updateReady = true; });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { swHiddenAt = Date.now(); return; }
    const busy = !$("sheet").classList.contains("hidden") || U.talk || !$("sim").classList.contains("hidden");
    if (updateReady && swHiddenAt && Date.now() - swHiddenAt > 5 * 60e3 && !busy) location.reload();
  });
}

// ---------- big-app touches (wave 3): pull to refresh, offline note, long-press menu, switches, tab icons, keyboard ----------
// posters fade in as they arrive instead of popping in line by line; ones already seen (or already loaded) show at once,
// so redrawing a list never makes them flash
(function imgFade() {
  const SEL = ".tile img, .mpost img, .sh-head img, .sr img, .face img, .person-pill img, .ps-head img";
  const seen = new Set();
  const mark = (img, now) => { if (img.classList.contains("in")) return; if (now) img.classList.add("now"); img.classList.add("in"); if (img.src) seen.add(img.src); };
  const done = (e) => { const t = e.target; if (t.tagName === "IMG" && t.matches(SEL)) mark(t, false); };
  document.addEventListener("load", done, true); document.addEventListener("error", done, true);
  const check = (img) => { if (seen.has(img.src) || (img.complete && img.naturalWidth)) mark(img, true); };
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches(SEL)) check(n); else n.querySelectorAll(SEL).forEach(check); } })
    .observe(document.body, { childList: true, subtree: true });
  document.querySelectorAll(SEL).forEach(check);
  document.documentElement.classList.add("imgfade"); // the CSS hides posters only once this code is running
})();
document.addEventListener("touchstart", () => {}, { passive: true }); // lets :active press states show on iPhone

// pull down at the top of Matches, Library or Room to fetch the room's latest (Gmail, Instagram, X): the circle
// follows the finger with a soft pull, turns pink with a tick once far enough, and spins while it fetches
(function pullToRefresh() {
  const ind = document.createElement("div"); ind.className = "ptr"; ind.setAttribute("aria-hidden", "true");
  ind.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.6h-4.6" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  document.body.appendChild(ind);
  let p = null, busy = false;
  const place = (top, d, spin) => { ind.style.top = top + "px"; ind.style.transform = `translate(-50%, ${d - 46}px) rotate(${spin}deg)`; };
  const hide = () => {
    if (calm()) { ind.className = "ptr"; ind.style.opacity = ""; return; }
    const a = ind.animate([{ opacity: +getComputedStyle(ind).opacity, transform: ind.style.transform }, { opacity: 0, transform: ind.style.transform + " scale(.6)" }], { duration: 180, easing: "ease-in" });
    a.onfinish = () => { ind.className = "ptr"; ind.style.opacity = ""; };
  };
  async function run(tab) {
    busy = true; ind.classList.add("spin");
    const t0 = Date.now();
    try {
      await refreshRoom(); await loadSwipes();
      await new Promise((r) => setTimeout(r, Math.max(0, 600 - (Date.now() - t0)))); // a spin too short to see looks like a glitch
      if (tab.id === "tab-matches") flip(tab, renderMatches); else if (tab.id === "tab-library") flip($("library"), renderLibrary); else { renderMembers(); renderLearned(); renderPeople(); }
    } catch (e) { toast("Couldn't refresh. " + friendly(e), 3500); }
    busy = false; hide();
  }
  for (const id of ["tab-matches", "tab-library", "tab-room"]) {
    const tab = $(id);
    tab.addEventListener("touchstart", (e) => {
      if (busy || e.touches.length !== 1 || tab.scrollTop > 0 || sheetIsOpen() || !S.room) return;
      p = { tab, x0: e.touches[0].clientX, y0: e.touches[0].clientY, on: false, armed: false };
    }, { passive: true });
    tab.addEventListener("touchmove", (e) => {
      if (!p || p.tab !== tab) return;
      const dx = e.touches[0].clientX - p.x0, dy = e.touches[0].clientY - p.y0;
      if (!p.on) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dy < 0 || Math.abs(dx) > dy || tab.scrollTop > 0) { p = null; return; } // a scroll or a sideways swipe
        p.on = true; p.top = tab.getBoundingClientRect().top; ind.className = "ptr on";
      }
      if (e.cancelable) e.preventDefault();
      const d = Mv.pullOf(dy - 8); p.d = d;
      place(p.top, d, d * 3.2); ind.style.opacity = String(Math.min(1, d / Mv.PULL_AT));
      const armed = d >= Mv.PULL_AT;
      if (armed !== p.armed) { p.armed = armed; ind.classList.toggle("armed", armed); if (armed) buzz("light"); }
    }, { passive: false });
    const end = () => {
      const q = p; p = null; if (!q?.on) return;
      if (!q.armed) return hide();
      ind.style.opacity = "1"; ind.style.transition = "transform .3s cubic-bezier(.3,1.3,.5,1)"; place(q.top, Mv.PULL_AT - 6, q.d * 3.2);
      setTimeout(() => { ind.style.transition = ""; }, 320);
      run(tab);
    };
    tab.addEventListener("touchend", end); tab.addEventListener("touchcancel", end);
  }
})();

// offline: a small strip at the top says so (and that swipes wait on the phone), then "Back online" when it returns
(function offlineStrip() {
  const el = document.createElement("div"); el.className = "net hidden"; el.setAttribute("role", "status"); document.body.appendChild(el);
  let t;
  const set = (on) => {
    clearTimeout(t); el.classList.remove("hidden"); el.classList.toggle("ok", on);
    el.textContent = on ? "Back online" : "You're offline. Swipes will be sent when you're back.";
    if (!calm()) el.animate([{ opacity: 0, transform: "translate(-50%, -12px)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
    if (on) t = setTimeout(() => el.classList.add("hidden"), 1800);
  };
  addEventListener("offline", () => set(false)); addEventListener("online", () => set(true));
  if (navigator.onLine === false) set(false);
})();

// press and hold a poster on Matches or Library for a quick menu (Netflix, Instagram, iOS): move it, watch the
// trailer or open the details, without opening the full panel first. A right-click does the same on a computer.
(function quickMenu() {
  let hold = null, skipClickUntil = 0;
  const target = (el) => el?.closest?.("#tab-matches .mtile[data-id], #tab-library .tile[data-id]");
  function open(el) {
    const t = S.titles.get(el.dataset.id); if (!t) return;
    buzz("confirm"); skipClickUntil = Date.now() + 600;
    const me = S.swipes.get(t.id);
    const now = !me ? null : me.status === "watched" ? verdictOf(me) : me.status;
    const opt = (k, label) => k === now ? "" : `<button class="qm-row" data-l="${k}">${label}</button>`;
    sheet(`<div class="qm-head">${t.poster_path ? `<img src="${poster(t.poster_path, "w185")}" alt="">` : ""}<div><b>${esc(t.title)}</b><div class="muted small">${esc([...new Set([t.year, fmtLen(t)].filter(Boolean).map(String))].join(" · "))}</div></div></div>
      <div class="qm">
        <button class="qm-row" data-l="trailer">▶ Watch trailer</button><button class="qm-row" data-l="info">ⓘ Details</button>
        ${opt("want", "♥ Move to Want")}${opt("maybe", "? Move to Maybe")}${G.SEEN_KEYS.map((k) => opt(k, seenLabel(k))).join("")}${opt("no", "✕ Not for me")}
      </div>`, (v) => v === "trailer" ? playTrailer(t) : v === "info" ? titleSheet(t) : moveTitle(t, v));
  }
  const cancel = () => { if (hold) { clearTimeout(hold.t); hold.el.classList.remove("holding"); hold = null; } };
  document.addEventListener("touchstart", (e) => {
    cancel(); const el = target(e.target); if (!el || e.touches.length !== 1) return;
    hold = { el, x: e.touches[0].clientX, y: e.touches[0].clientY, t: setTimeout(() => { const h = hold; cancel(); if (h) { h.fired = true; open(h.el); } }, 450) };
    el.classList.add("holding");
  }, { passive: true });
  document.addEventListener("touchmove", (e) => { if (hold && Math.hypot(e.touches[0].clientX - hold.x, e.touches[0].clientY - hold.y) > 8) cancel(); }, { passive: true });
  document.addEventListener("touchend", (e) => { cancel(); if (Date.now() < skipClickUntil && e.cancelable) e.preventDefault(); });
  document.addEventListener("touchcancel", cancel);
  document.addEventListener("scroll", cancel, true);
  document.addEventListener("click", (e) => { if (Date.now() < skipClickUntil && target(e.target)) { e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener("contextmenu", (e) => { const el = target(e.target); if (!el) return; e.preventDefault(); if (Date.now() >= skipClickUntil) open(el); });
})();

// settings turn into on/off switches (iOS, Material 3): built from the same checkboxes, with a tick of feel on change
document.addEventListener("change", (e) => { if (e.target.matches?.(".toggle input[type=checkbox]")) buzz("select"); });

// bottom bar: drawn icons (outline when off, filled when on, on a soft pill), like Material 3's navigation bar.
// Built here too, because a phone may still hold an older index.html with emoji in it.
const NAV_IC = {
  swipe: [`<rect x="7.5" y="3.5" width="12" height="16" rx="2.5"/><path d="M4.5 7.5v10.5a2.5 2.5 0 0 0 2.5 2.5h8.5"/>`, `<rect x="7.5" y="3.5" width="12" height="16" rx="2.5" fill="currentColor"/><path d="M4.5 7.5v10.5a2.5 2.5 0 0 0 2.5 2.5h8.5"/>`],
  matches: [`<path d="M12 20s-7.5-4.6-7.5-10.1A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>`, `<path d="M12 20s-7.5-4.6-7.5-10.1A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" fill="currentColor"/>`],
  library: [`<path d="M6.5 3.5h11a1 1 0 0 1 1 1V20.5l-6.5-4.1-6.5 4.1V4.5a1 1 0 0 1 1-1z"/>`, `<path d="M6.5 3.5h11a1 1 0 0 1 1 1V20.5l-6.5-4.1-6.5 4.1V4.5a1 1 0 0 1 1-1z" fill="currentColor"/>`],
  room: [`<circle cx="9" cy="8.5" r="3.3"/><path d="M3 19.5c.6-3.4 3-5.2 6-5.2s5.4 1.8 6 5.2z"/><circle cx="17" cy="9.3" r="2.5"/><path d="M17.2 14.3c2.3.1 3.8 1.5 4.3 3.8"/>`, `<circle cx="9" cy="8.5" r="3.3" fill="currentColor"/><path d="M3 19.5c.6-3.4 3-5.2 6-5.2s5.4 1.8 6 5.2z" fill="currentColor"/><circle cx="17" cy="9.3" r="2.5" fill="currentColor"/><path d="M17.2 14.3c2.3.1 3.8 1.5 4.3 3.8"/>`],
};
document.querySelectorAll(".bottom button").forEach((b) => {
  const ic = NAV_IC[b.dataset.tab], span = b.querySelector("span"); if (!ic || !span || span.querySelector("svg")) return;
  const svg = (d, cls) => `<svg class="${cls}" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${d}</svg>`;
  span.className = "ic"; span.innerHTML = svg(ic[0], "o") + svg(ic[1], "f");
});

// keyboard: Android resizes the page for it (viewport setting below); iPhone doesn't, so measure how much of the screen
// it covers and lift panels by that much, and bring the box being typed in into view
(function keyboard() {
  const m = document.querySelector('meta[name="viewport"]');
  if (m && !/interactive-widget/.test(m.content)) m.content += ", interactive-widget=resizes-content";
  const vv = window.visualViewport; if (!vv) return;
  const set = () => { const kb = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)); document.documentElement.style.setProperty("--kb", (kb > 80 ? kb : 0) + "px"); };
  vv.addEventListener("resize", set); vv.addEventListener("scroll", set); set();
  document.addEventListener("focusin", (e) => {
    const el = e.target; if (!el.matches?.("input:not([type=checkbox]):not([type=radio]), textarea") || el.closest(".usher")) return;
    setTimeout(() => { if (document.activeElement === el) el.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" }); }, 320);
  });
})();

// ---------- big-app touches (wave 4): the named effects list, where each one fits ----------

// touch ripple (Material's ink ripple, what Instagram and Gmail show on Android): a circle of light spreads from the
// exact spot you touched to the far edge of the button, then fades when you let go. On buttons, chips, rows and the tab
// bar; not on posters or the swipe card, which press in instead. On touch it waits a moment, so starting a scroll
// doesn't flash every row the finger passes.
(function ripple() {
  const SEL = ".btn, .mbtn, .see, .chips button, .seg button, .mrow, .qm-row, .bottom button, .usher-btn, .card .pill, .card .info-btn, .sim-x, .u-x, .room-btn, .rs-row, .u-mode, .q-opts button, .q-row, .q-pc, .q-chip, .u-pmenu button, .q-type button, .toast .undo, .person-pill, .vb button, .kick";
  let cur = null;
  function host(el) {
    const h = el.matches(".bottom button") ? el.querySelector(".ic") || el : el;
    let box = h.querySelector(":scope > .rpl");
    if (!box) {
      box = document.createElement("span"); box.className = "rpl"; box.setAttribute("aria-hidden", "true"); h.appendChild(box);
      if (getComputedStyle(h).position === "static") h.classList.add("rpl-host");
    }
    return box;
  }
  function start(c) {
    if (c.w) return;
    const box = host(c.el), r = box.getBoundingClientRect(); if (!r.width) return;
    const x = c.x - r.left, y = c.y - r.top, R = Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y));
    const w = c.w = document.createElement("i"); Object.assign(w.style, { left: x + "px", top: y + "px", width: R * 2 + "px", height: R * 2 + "px" });
    box.appendChild(w);
    c.grow = w.animate([{ transform: "translate(-50%,-50%) scale(.08)" }, { transform: "translate(-50%,-50%) scale(1)" }], { duration: Math.min(520, 240 + R * 1.4), easing: "cubic-bezier(.2,.6,.35,1)", fill: "forwards" });
    c.fade = w.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 90, fill: "forwards" });
  }
  function release(c, tapped) {
    clearTimeout(c.t);
    if (tapped && !c.w) start(c); // a quick tap still gets its whole ripple
    const w = c.w; if (!w) return;
    const out = () => w.animate([{ opacity: 1 }, { opacity: 0 }], { duration: tapped ? 260 : 140, easing: "ease-out", fill: "forwards" }).onfinish = () => w.remove();
    if (tapped && c.grow.playState === "running") { c.grow.playbackRate = 2.2; c.grow.onfinish = out; } else out();
  }
  document.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || calm()) return;
    const el = e.target.closest?.(SEL); if (!el || el.disabled) return;
    if (cur) release(cur, false);
    const c = cur = { el, x: e.clientX, y: e.clientY };
    if (e.pointerType === "touch") c.t = setTimeout(() => start(c), 70); else start(c);
  }, { passive: true });
  const up = (tapped) => () => { if (cur) { release(cur, tapped); cur = null; } };
  addEventListener("pointerup", up(true), true); addEventListener("pointercancel", up(false), true);
  document.addEventListener("scroll", up(false), true);
})();


// a button that's waiting on the network shows a small spinner and can't be pressed twice (Google Pay, Stripe)
async function busyBtn(b, work, doneHTML) {
  const was = b.innerHTML; b.disabled = true; b.classList.add("busy"); b.setAttribute("aria-busy", "true");
  try { await work(); b.classList.remove("busy"); b.removeAttribute("aria-busy"); if (doneHTML) { b.innerHTML = doneHTML; b.classList.add("done"); } return true; }
  catch (e) { b.classList.remove("busy"); b.removeAttribute("aria-busy"); b.innerHTML = was; b.disabled = false; toast("Couldn't do that. " + friendly(e), 3500); return false; }
}

// numbers that roll up to their value as the panel opens (Spotify Wrapped, Robinhood)
function countUp(root) {
  if (calm()) return;
  root.querySelectorAll("[data-count]").forEach((el, i) => {
    const n = +el.dataset.count, suf = el.dataset.suf || ""; if (!(n > 0)) return;
    const t0 = performance.now() + 120 + i * 70, ms = Math.min(1100, 500 + n * 12);
    el.textContent = "0" + suf;
    (function step(now) {
      if (!el.isConnected) return;
      const p = Math.max(0, Math.min(1, (now - t0) / ms)), e = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(n * e) + suf;
      if (p < 1) requestAnimationFrame(step);
    })(performance.now());
  });
}

// a big poster that isn't in the phone's cache yet shows a soft blurred copy of its tiny version first, then sharpens
// (Medium's "blur-up"), instead of a blank grey card
function blurUp(c, t) {
  tintCard(c, t);
  if (!t?.poster_path || calm()) return;
  const hi = new Image(); hi.src = poster(t.poster_path);
  if (hi.complete && hi.naturalWidth) return;
  c.style.setProperty("--lo", `url(${poster(t.poster_path, "w92")})`); c.classList.add("lo");
  const done = () => c.classList.remove("lo"); hi.onload = done; hi.onerror = done; setTimeout(done, 8000);
}

// the details panel's blurred backdrop drifts up slower than the text scrolling over it (Netflix, Apple TV)
(function parallax() {
  const body = $("sheet-body");
  body.addEventListener("scroll", () => {
    const bd = body.querySelector(":scope > .sh-bd, :scope > .pick-bd"); if (!bd) return;
    bd.style.transform = calm() ? "" : `translateY(${Math.min(body.scrollTop, 400) * 0.45}px)`;
  }, { passive: true });
})();

// the top bar slides away while you scroll down a long list of posters and comes back as soon as you scroll up
// (Instagram, Chrome); the status bar area stays clear
(function hideOnScroll() {
  const top = document.querySelector("#main > header.top"); if (!top) return;
  const set = (off) => {
    if (off === top.classList.contains("off")) return;
    if (off) { const pad = parseFloat(getComputedStyle(top).paddingTop) - 10; top.style.setProperty("--hh", Math.max(0, top.offsetHeight - Math.max(0, pad)) + "px"); }
    top.classList.toggle("off", off);
  };
  S.showTop = () => set(false);
  for (const id of ["tab-matches", "tab-search", "tab-library"]) {
    const tab = $(id); let last = 0;
    tab.addEventListener("scroll", () => {
      const st = tab.scrollTop, d = st - last; last = st;
      if (sheetIsOpen()) return;
      if (st < 60) set(false); else if (d > 8) set(true); else if (d < -6) set(false);
    }, { passive: true });
  }
})();

// lists give a little at their bottom end and spring back (the "rubber band" of iPhone lists, Android's stretch).
// iPhone does this itself, so only elsewhere; the top end belongs to pull to refresh.
(function rubberBand() {
  if (IOS) return;
  const band = (d) => 90 * (1 - 1 / (d * 0.5 / 90 + 1));
  for (const id of ["tab-matches", "tab-search", "tab-library", "tab-room"]) {
    const tab = $(id); let p = null;
    tab.addEventListener("touchstart", (e) => { p = e.touches.length === 1 ? { x0: e.touches[0].clientX, y0: e.touches[0].clientY, on: false } : null; }, { passive: true });
    tab.addEventListener("touchmove", (e) => {
      if (!p || calm()) return;
      const dx = e.touches[0].clientX - p.x0, dy = e.touches[0].clientY - p.y0;
      if (!p.on) {
        const atEnd = tab.scrollTop + tab.clientHeight >= tab.scrollHeight - 1;
        if (!atEnd || dy > -4) return; // only when already at the end and pushing further
        if (Math.abs(dx) > Math.abs(dy) || e.target.closest?.(".chips, .faces, .people-row, .morelike")) { p = null; return; }
        p.on = true; p.y0 = e.touches[0].clientY; tab.getAnimations().forEach((a) => a.cancel());
      }
      const off = band(Math.max(0, p.y0 - e.touches[0].clientY)); p.off = off;
      if (off > 0 && e.cancelable) e.preventDefault();
      tab.style.transform = off ? `translateY(${-off}px)` : "";
    }, { passive: false });
    const end = () => {
      const q = p; p = null; if (!q?.on || !q.off) { tab.style.transform = ""; return; }
      tab.style.transform = "";
      tab.animate([{ transform: `translateY(${-q.off}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.2,.9,.3,1)" });
    };
    tab.addEventListener("touchend", end); tab.addEventListener("touchcancel", end);
  }
})();

(function instantPaint() {
  let snap; try { snap = JSON.parse(store.get("snap") || "null"); } catch { return; }
  if (!snap?.uid || !snap.room || !snap.deck?.length || Date.now() - snap.ts > 7 * 864e5) return;
  if (params.get("room") && params.get("room") !== snap.room.id) return;
  let sent = {}; try { sent = JSON.parse(store.get("outbox-" + snap.uid) || "{}"); } catch {}
  const deck = snap.deck.filter((t) => !sent[t.id]); // a swipe the server hasn't confirmed still counts
  if (!deck.length) return;
  S.user = { id: snap.uid }; S.previewUser = true; S.snapRoom = snap.room; S.room = snap.room;
  S.members = snap.members; S.media = snap.media; S.customMoods = snap.customMoods;
  document.querySelectorAll("#media-seg button").forEach((b) => b.classList.toggle("on", b.dataset.media === S.media));
  S.deck = deck; for (const t of S.deck) S.titles.set(t.id, t);
  $("room-title").textContent = snap.room.name; renderRoomIcons();
  renderMoodChips(); show("main"); renderDeck();
  // the room's swipes from the last open, so Matches and Library are ready before the server answers
  idb.get("swipes:" + snap.room.id).then((c) => {
    if (!c?.rows || c.uid !== snap.uid || !S.previewUser || S.room?.id !== snap.room.id || S.swipesRoom === snap.room.id) return;
    for (const t of c.titles || []) if (!S.titles.has(t.id)) S.titles.set(t.id, t);
    applySwipes(c.rows, false); S.swipeGuess = c.rows.length; S.swipesRoom = snap.room.id; S.swipesFrom = "phone";
    updateBadge(); repaintLists(true);
  });
})();
// the code is up: the "Stuck? Reload fresh" pill in index.html is no longer needed
window.msReady = true; $("ms-stuck")?.remove();
