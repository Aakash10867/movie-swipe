// How it feels, inside Usher (Movie Swipe). Pure code (no DOM, no network), shared by the app and tested with node.
//
// Philosophy (owner, Dec 18-19 2026, "Usher × Feel" plan, "Build with your picks"):
//   - Feeling is a soft target, never a firm limit: it moves titles forward or back, it never cuts one.
//   - Each saved feel (titles.feel) has a remembered spot on the map, dot = [heavy, intense] on 1-9 scales. Since Dec 19
//     (v2 axes, "Switch the map") heavy means dark (Bright 1, Paddington 2 ... Dark 9, Grave of the Fireflies) and
//     intense means pace only (Slow 1, Lost in Translation ... Fast 9, Mad Max: Fury Road; tension doesn't count, so a
//     slow-burn thriller is slow): two separate scales. f.funny
//     (1-9) is a third, hidden one for "Laughs or serious?".
//     and up to 6 feeling tiles with a strength 1-3. Since Dec 19 the tiles are free words; f.base keeps the strength of
//     each of the 30 base words behind them, which is what the questions here use.
//   - Feeling questions join the story questions in the same shape (question, answers, tags), but only once a story
//     question has been answered, only when most titles up front are scored, and they win only when story questions stop
//     telling the titles apart. Kinds: a pair of feelings ("Cozy or thrilling tonight?"), the ending ("How should it leave
//     you?"), the ride ("Steady or a rollercoaster?"), laughs ("Laughs or serious?") and a tap on the map ("Where should
//     it leave you?", at most once).
//   - Just me: the map question only when it helps (the titles up front are spread far apart on the map).
//   - Movie night: everyone places a ring on their own phone first; titles in the overlap come first, then any ring
//     (like Spotify Blend: "maximize the joy", everyone is represented). No overlap: "Meet halfway" first, then "One from each".

export const RING = 1.5;          // a ring's radius on the 1-9 map
const REACH = 2 * RING;           // closeness falls to 0 at this distance
export const SCORED_SHARE = 0.7;  // feeling questions only when this share of the titles up front is scored

// the 30 feeling words (supabase/functions/feel/vocab.ts), by family, with the emoji the app shows
export const WORDS = {
  Funny: ["joy", "😂"], Witty: ["joy", "😏"], Joyful: ["joy", "😄"], Cozy: ["joy", "☕"], Uplifting: ["joy", "🌤️"], Heartwarming: ["joy", "🥹"],
  Romantic: ["love", "💞"], Tender: ["love", "🤍"], Steamy: ["love", "🔥"], Yearning: ["love", "🌙"],
  Sad: ["sad", "😢"], Bittersweet: ["sad", "🥲"], Heartbreaking: ["sad", "💔"], Nostalgic: ["sad", "📼"], Bleak: ["sad", "🌫️"], Dark: ["sad", "🖤"],
  Tense: ["fear", "😬"], Suspenseful: ["fear", "⏳"], Scary: ["fear", "😱"], Eerie: ["fear", "👁️"], Disturbing: ["fear", "😵"],
  Thrilling: ["rush", "⚡"], Epic: ["rush", "🏔️"], Wild: ["rush", "🎢"], Gritty: ["rush", "🪨"],
  Dreamy: ["mind", "☁️"], Mysterious: ["mind", "🔍"], "Thought-provoking": ["mind", "💭"], Quirky: ["mind", "🙃"], Surreal: ["mind", "🌀"],
};
export const isWord = (w) => Object.prototype.hasOwnProperty.call(WORDS, w);

const num = (v) => (Number.isFinite(+v) ? +v : null);
const pt = (a) => (Array.isArray(a) && num(a[0]) != null && num(a[1]) != null ? [+a[0], +a[1]] : null);
/** The remembered spot of a saved feel: [heavy, intense], or null. */
export const dotOf = (f) => pt(f?.map?.dot);
// ---------- the maps (Dec 24 2026, owner: "some of the first questions should be the 2D maps, where we place the pointer of
// where we want the movies to start or end"; "Build all") ----------
// One map opens every talk, while the films load. A tap says where it should LEAVE you; a drag draws the way from how it
// starts to how it leaves you. (Jan 1 2027, owner: "in Usher you have not updated the maps that gets asked to the latest
// ones that are in feels. Update that") Usher asks the same four maps the Feel button shows, in the same order, words and
// colours (app.js FEEL_MAPS), all from the feel space v3. The old Bright-Dark x Slow-Fast map (f.map) is never drawn now;
// "legacy" keeps its words only for describing an old saved spot, and an old "feel" key reads as the first map.
// A spot is always [y value, x value] on 1-9. ax: [top, bottom, left, right]; down: the y value grows downwards.
export const MAPS = {
  world: { y: "dark", x: "fantasy", down: true, ax: ["Bright", "Dark", "Real", "Fantasy"], yw: ["bright", "dark"], xw: ["real", "fantasy"], ft: "#f5c518, #d65cc8", fb: "#8b1e3f, #3b3a9e" },
  mind: { y: "complex", x: "pace", ax: ["Complex", "Simple", "Slow", "Fast"], yw: ["simple", "complex"], xw: ["slow", "fast"], ft: "#3b3a9e, #b36bf0", fb: "#2f8f86, #ff7a45" },
  heart: { y: "romance", x: "funny", ax: ["Romantic", "Not romantic", "Not funny", "Funny"], yw: ["not romantic", "romantic"], xw: ["serious", "funny"], ft: "#b3456e, #ff8fb1", fb: "#4b5563, #f5c518" },
  chills: { y: "scary", x: "tears", ax: ["Scary", "Not scary", "No tears", "Tears"], yw: ["not scary", "scary"], xw: ["no tears", "tears"], ft: "#8b1e3f, #5b2a86", fb: "#2f8f86, #2486b8" },
};
export const FIRST = "world";   // the first Feel map: every talk and movie night opens with it unless their words settle it
const LEGACY = { y: "dark", x: "pace", down: true, ax: ["Bright", "Dark", "Slow", "Fast"], yw: ["bright", "dark"], xw: ["slow", "fast"] };
export const keyOf = (key) => (MAPS[key] ? key : FIRST);
export const mapOf = (key) => (key === "legacy" ? LEGACY : MAPS[keyOf(key)]);
/** Where a title sits on a map: which = "dot" (where it leaves you) or "start". Null when it isn't on the feel space yet. */
export function pointOf(f, key = FIRST, which = "dot") {
  if (key === "legacy") return pt(f?.map?.[which]);
  const m = MAPS[keyOf(key)], v = +f?.space?.v === 3 ? f.space.trail?.[which] : null; if (!Array.isArray(v) || v.length !== 8) return null;
  return pt([v[DIRS.indexOf(m.y)], v[DIRS.indexOf(m.x)]]);
}
// what their words already settle, per direction: a map about something they've said is a wasted question
const SAID = {
  dark: /\b(dark|bright|light(?:er|hearted)?|heavy|happy|cheerful|bleak|grim|gritty|feel[- ]?good|uplifting|cozy|cosy|wholesome|depressing)\b/i,
  pace: /\b(slow|fast|quick|slow[- ]?burn|fast[- ]?paced|high[- ]?octane|non[- ]?stop|action|adrenaline|calm|relax\w*|chill)\b/i,
  funny: /\b(funny|comed\w*|laugh\w*|hilarious|rom-?com|serious|witty)\b/i,
  romance: /\b(roman\w*|rom-?com|love stor\w+)\b/i,
  fantasy: /\b(fantas\w*|sci-?fi|science fiction|superhero\w*|magic\w*|aliens?|space|realistic|true stor\w+|real life|documentar\w*|biopic|supernatural)\b/i,
  complex: /\b(mind[- ]?bend\w*|twist\w*|complex|clever|simple|easy|puzzle|myster\w*|whodunn?it|thought[- ]?provoking|makes? (?:me|us) think)\b/i,
  tears: /\b(cry\w*|tears?|tear ?jerker|sad|emotional|weep\w*|heart ?break\w*)\b/i,
  scary: /\b(scary|horror|creepy|spooky|terrif\w*|ghost\w*)\b/i,
};
export const saidDirs = (text) => new Set(Object.keys(SAID).filter((d) => SAID[d].test(String(text || ""))));
/** The map worth asking first: the one that settles the most they haven't said. all: are the other four maps scored? */
export function openingMap(text) {
  const said = saidDirs(text), open = (k) => [MAPS[k].y, MAPS[k].x].filter((d) => !said.has(d)).length;
  return Object.keys(MAPS).reduce((best, k) => (open(k) > open(best) ? k : best), FIRST);   // a tie goes to the first map
}
/** A second map, once there are films to look at: scored for most of them, about something new, where they sit far apart. */
export function nextMap(top, feels, used = [], text = "") {
  const said = saidDirs(text), usedDirs = new Set(used.flatMap((k) => [mapOf(k).y, mapOf(k).x]));
  let best = null;
  for (const [k, m] of Object.entries(MAPS)) {
    if (used.includes(k) || [m.y, m.x].some((d) => usedDirs.has(d)) || [m.y, m.x].every((d) => said.has(d))) continue;
    const s = spread(top, feels, k); if (s >= 1.3 && (!best || s > best.s)) best = { k, s };
  }
  return best?.k || null;
}
function spread(top, feels, key) {
  const all = top.slice(0, 16), dots = all.map((id) => pointOf(feels.get(id), key)).filter(Boolean);
  if (dots.length < 6 || dots.length < all.length * SCORED_SHARE) return 0;
  const sd = (k) => { const m = dots.reduce((a, d) => a + d[k], 0) / dots.length; return Math.sqrt(dots.reduce((a, d) => a + (d[k] - m) ** 2, 0) / dots.length); };
  return Math.max(sd(0), sd(1));
}
const START_W = 0.3;   // how it starts counts half as much as where it leaves you, and never moves a title back
/** What the start they drew adds to one title. */
export const startScore = (f, key, starts) => { const p = pointOf(f, key, "start"), s = [...(starts || [])].filter(Boolean); return p && s.length ? START_W * Math.max(...s.map((x) => closeness(p, x))) : 0; };
/** A map answer in words: "bright and slow", or "starts dark, ends bright". */
export function mapWords(end, start = null, key = FIRST) {
  const e = spotWords(end, key); if (!start) return e;
  const b = spotWords(start, key); return b === e ? `${e} all the way` : `starts ${b}, ends ${e}`;
}

/** Distance between two spots; a spot may leave one axis open (null), then only the other counts. */
export function dist(a, b) {
  if (!a || !b) return Infinity;
  const dh = a[0] == null || b[0] == null ? 0 : a[0] - b[0], di = a[1] == null || b[1] == null ? 0 : a[1] - b[1];
  return Math.hypot(dh, di);
}
/** 1 on the spot, 0 at two ring-widths away or further. */
export const closeness = (dot, spot) => (dot && spot ? Math.max(0, 1 - dist(dot, spot) / REACH) : 0);
/** How strongly a title has a feeling: 0 (not at all) to 3. */
export function tile(f, word) {
  if (f?.base && typeof f.base === "object") return Number(f.base[word]) || 0; // v2: free words on screen, base levels hidden
  const t = (f?.tiles || []).find((x) => x[0] === word); return t ? Number(t[1]) || 0 : 0;
}
const clamp = (v) => Math.min(9, Math.max(1, v));

/** Share of these titles that have a saved feel. */
export function scored(ids, feels) { if (!ids.length) return 0; return ids.filter((id) => dotOf(feels.get(id))).length / ids.length; }

/** "Like X, but lighter": X's spot moved one step. dir: lighter | heavier | calmer | wilder. */
export function shift(spot, dir) {
  if (!spot) return null;
  const [h, i] = spot, s = 1.8;
  if (dir === "lighter") return [clamp(h - s), i];
  if (dir === "heavier") return [clamp(h + s), i];
  if (dir === "calmer") return [h, clamp(i - s)];
  if (dir === "wilder") return [h, clamp(i + s)];
  return [h, i];
}

/** A wish's feeling target ({spot, want, avoid}) as a number from -1 to 1 for one title; 0 when unknown. */
export function fit(f, target) {
  if (!f || !target) return 0;
  let s = 0, n = 0;
  const dot = dotOf(f);
  if (dot && target.spot && (target.spot[0] != null || target.spot[1] != null)) { s += closeness(dot, target.spot) * 2 - 1; n++; }
  const want = (target.want || []).filter(isWord), avoid = (target.avoid || []).filter(isWord);
  if (want.length) { s += Math.max(...want.map((w) => tile(f, w))) / 3 * 2 - 0.5; n++; }
  if (avoid.length) { s -= Math.max(...avoid.map((w) => tile(f, w))) / 3 * 1.5; n++; }
  return n ? Math.max(-1, Math.min(1, s / n)) : 0;
}
/** Clean a feel target read from the picker; null when it says nothing about feeling. */
export function cleanTarget(t) {
  if (!t || typeof t !== "object") return null;
  const ax = (v) => (num(v) != null && +v >= 1 && +v <= 9 ? +v : null);
  const spot = [ax(t.heavy), ax(t.intense)];
  const out = { spot: spot[0] == null && spot[1] == null ? null : spot,
    want: (Array.isArray(t.want) ? t.want : []).filter(isWord).slice(0, 4), avoid: (Array.isArray(t.avoid) ? t.avoid : []).filter(isWord).slice(0, 4),
    like: typeof t.like === "string" && t.like.trim() ? t.like.trim().slice(0, 80) : null,
    shift: ["lighter", "heavier", "calmer", "wilder"].includes(t.shift) ? t.shift : null };
  return out.spot || out.want.length || out.avoid.length || out.like ? out : null;
}

// ---------- feeling questions (same shape as the story questions: question, answers, tags Map id -> [answer indexes]) ----------

/** Two feelings from different families that split the titles: "Cozy or thrilling tonight?". skip: words already asked. */
export function pairQuestion(ids, feels, skip = new Set()) {
  const have = ids.filter((id) => feels.get(id)?.tiles?.length || feels.get(id)?.base), N = have.length;
  if (N < 4) return null;
  const sets = new Map();
  for (const w of Object.keys(WORDS)) {
    if (skip.has(w)) continue;
    const s = new Set(have.filter((id) => tile(feels.get(id), w) >= 2));
    if (s.size >= 2 && s.size <= N * 0.8) sets.set(w, s);
  }
  let best = null;
  const ws = [...sets.keys()];
  for (let x = 0; x < ws.length; x++) for (let y = x + 1; y < ws.length; y++) {
    const a = ws[x], b = ws[y];
    if (WORDS[a][0] === WORDS[b][0]) continue;
    const A = sets.get(a), B = sets.get(b);
    let both = 0; for (const id of A) if (B.has(id)) both++;
    const cover = (A.size + B.size - both) / N;
    const cost = (1 - cover) + both / N * 1.5 + Math.abs(A.size - B.size) / N * 0.6;
    if (cover >= 0.5 && (!best || cost < best.cost)) best = { a, b, cost };
  }
  if (!best) return null;
  const { a, b } = best, tags = new Map();
  for (const [id, f] of feels) {
    if (!f?.tiles && !f?.base) continue;
    const ha = tile(f, a) >= 2, hb = tile(f, b) >= 2;
    if (ha && hb) tags.set(id, [0, 1, 2]); else if (ha) tags.set(id, [0]); else if (hb) tags.set(id, [1]);
  }
  return { key: `feel:pair:${a}|${b}`, words: [a, b], question: `${a} or ${b.toLowerCase()} tonight?`,
    answers: [`${WORDS[a][1]} ${a}`, `${WORDS[b][1]} ${b}`, "A bit of both"], tags, source: "feel" };
}
/** How it leaves you, from where the ending sits: Smiling / Warm but teary / Shaken. */
export function endingQuestion(feels) {
  const tags = new Map();
  for (const [id, f] of feels) {
    const e = pt(f?.map?.end); if (!e) continue;
    const h = e[0];
    tags.set(id, [h < 4.5 ? 0 : h < 6.5 ? 1 : 2]);
  }
  return { key: "feel:ending", question: "How should it leave you?", answers: ["😊 Smiling", "🥲 Warm but teary", "😶 Shaken"], tags, source: "feel" };
}
/** Steady or a rollercoaster, from how far the strongest stretch is from the start. */
export function rideQuestion(feels) {
  const tags = new Map();
  for (const [id, f] of feels) {
    const s = pt(f?.map?.start), k = pt(f?.map?.peak); if (!s || !k) continue;
    const d = dist(s, k);
    tags.set(id, d < 2.2 ? [0] : d >= 3.2 ? [1] : [0, 1]);
  }
  return { key: "feel:ride", question: "Steady or a rollercoaster?", answers: ["🛶 Steady", "🎢 A rollercoaster"], tags, source: "feel" };
}
/** Laughs or serious, from the hidden funny score; only when the titles up front differ on it. */
export function funnyQuestion(top, feels) {
  const fs = top.map((id) => num(feels.get(id)?.funny)).filter((v) => v != null);
  if (fs.length < 4 || fs.length < top.length * SCORED_SHARE) return null;
  const hi = fs.filter((v) => v >= 6).length, lo = fs.filter((v) => v <= 3).length;
  if (hi < 2 || lo < 2) return null;
  const tags = new Map();
  for (const [id, f] of feels) { const v = num(f?.funny); if (v == null) continue; tags.set(id, v >= 6 ? [0] : v <= 3 ? [1] : [0, 1]); }
  return { key: "feel:funny", question: "Laughs or serious?", answers: ["😂 Laughs", "🎭 Serious"], tags, source: "feel" };
}
// ---------- the feel space: one direction per question (Dec 19 2026; v3 plain directions Dec 23 2026) ----------
// Every title on the v3 feel space has eight plain directions on 1-9 (titles.feel.space.spots.overall, DIRS order), each one
// idea with one plain word at each end (owner, Dec 23: names "pretty intuitive", one meaning each). A direction question asks
// about one of them in those words, with three answers; each answer can show a film this person has seen and liked that
// sits there ("like Deadpool 2"), never one they haven't seen. The funnel picks the direction where the titles up front
// differ most (like Akinator); a direction the titles share tells nothing apart and isn't asked. Answers nudge, never cut.
// Bright-Dark and Slow-Fast have their own questions (the ending and the ride, on the map), so they aren't asked here.
export const DIRS = ["dark", "fantasy", "pace", "complex", "funny", "romance", "tears", "scary"];
export const DIR_Q = {
  funny: ["Funny?", ["🎭 Not funny", "🙂 A few laughs", "😂 Funny"]],
  romance: ["Romantic?", ["🙅 Not romantic", "💗 A little", "💞 Romantic"]],
  fantasy: ["Real or fantasy?", ["🏠 Real", "✨ A bit of both", "🐉 Fantasy"]],
  complex: ["Simple or complex?", ["🛋️ Simple", "🤔 In between", "🧩 Complex"]],
  tears: ["Tears tonight?", ["🙂 No tears", "🥹 Maybe a few", "😭 Tears"]],
  scary: ["Scary?", ["😌 Not scary", "😬 A bit", "😱 Scary"]],
};
const LOW = 3.5, HIGH = 6.5, EDGE_BAND = 0.5;   // on the 1-9 scale: 3.5 or less is the low end, 6.5 or more the high end
/** A saved feel's eight plain directions (whole watch, 1-9), or null. */
export const spaceOf = (f) => {
  const o = +f?.space?.v === 3 ? f.space.spots?.overall : null;
  return Array.isArray(o) && o.length === 8 && o.every((v) => v !== null && Number.isFinite(+v)) ? o.map(Number) : null;
};
const band = (v) => (v <= LOW ? 0 : v >= HIGH ? 2 : 1);
/** One direction's question. anchors: [{id, title}] of films this person has seen and liked (feels holds their feels). */
export function dirQuestion(dir, feels, anchors = []) {
  const j = DIRS.indexOf(dir), spec = DIR_Q[dir]; if (j < 0 || !spec) return null;
  const tags = new Map();
  for (const [id, f] of feels) {
    const v = spaceOf(f)?.[j]; if (v == null) continue;
    const b = band(v), t = [b];
    if (Math.abs(v - LOW) < EDGE_BAND) t.push(b === 0 ? 1 : 0);
    if (Math.abs(v - HIGH) < EDGE_BAND) t.push(b === 2 ? 1 : 2);
    tags.set(id, [...new Set(t)].sort());
  }
  // an example for each answer: the clearest of their liked films there (the far end for the ends, the middle for the middle)
  const like = [null, null, null];
  for (const a of anchors || []) {
    const v = spaceOf(feels.get(a?.id))?.[j]; if (v == null || !a.title) continue;
    const b = band(v), score = b === 1 ? -Math.abs(v - 5) : Math.abs(v - 5);
    if (!like[b] || score > like[b].score) like[b] = { title: String(a.title), score };
  }
  const answers = spec[1].map((w, i) => (like[i] ? `${w} · like ${like[i].title}` : w));
  return { key: `feel:dir:${dir}`, dir, question: spec[0], answers, tags, source: "feel" };
}

/** The feeling questions worth considering for the titles up front now (none when too few are scored). */
export function questionsFor(top, feels, asked = new Set(), { anchors = [] } = {}) {
  if (scored(top, feels) < SCORED_SHARE) return [];
  const spaced = top.filter((id) => spaceOf(feels.get(id))).length >= top.length * SCORED_SHARE;
  const skip = new Set([...asked].filter((k) => k.startsWith("feel:pair:")).flatMap((k) => k.slice(10).split("|")));
  const out = [];
  if (!asked.has("feel:ending")) out.push(endingQuestion(feels));
  if (!asked.has("feel:ride")) out.push(rideQuestion(feels));
  if (spaced) { for (const d of Object.keys(DIR_Q)) if (!asked.has(`feel:dir:${d}`)) { const q = dirQuestion(d, feels, anchors); if (q) out.push(q); } }
  else if (!asked.has("feel:funny")) { const q = funnyQuestion(top, feels); if (q) out.push(q); }   // before the feel space: laughs from the funny score
  const p = pairQuestion(top, feels, skip); if (p && !asked.has(p.key)) out.push(p);
  return out;
}

/** Does a tap on the map help? Only when the titles up front sit far apart on it. */
export const mapHelps = (top, feels, key = FIRST) => spread(top, feels, key) >= 1.3;

// ---------- rings (the map answer; one per person on movie night) ----------

/** Do everyone's rings share some ground? (every two rings overlap) */
export function overlap(spots) {
  const s = [...spots]; if (s.length < 2) return true;
  for (let x = 0; x < s.length; x++) for (let y = x + 1; y < s.length; y++) if (dist(s[x], s[y]) > REACH) return false;
  return true;
}
export const middle = (spots) => { const s = [...spots]; return s.length ? [s.reduce((a, p) => a + p[0], 0) / s.length, s.reduce((a, p) => a + p[1], 0) / s.length] : null; };
/** What the rings do to one title: { add: score to add, miss: true when it sits outside every ring }. Unknown: nothing.
 *  mode "all" (or one ring): titles in more rings come first; "mid": the one ring halfway between; "each": any ring. */
export function ringScore(dot, spots, mode = "all", w = 0.6) {
  const s = [...spots]; if (!dot || !s.length) return { add: 0, miss: false };
  if (mode === "mid") { const c = closeness(dot, middle(s)); return { add: w * c, miss: c === 0 }; }
  const cs = s.map((p) => closeness(dot, p));
  const add = mode === "each" ? w * Math.max(...cs) : w * cs.reduce((a, c) => a + c, 0) / Math.sqrt(s.length);
  return { add, miss: cs.every((c) => c === 0) };
}
/** "One from each": the picks, taken in turn from each person's ring (best first), then the rest. */
export function pickEach(ranked, spots, feels, n = 3, key = FIRST) {
  const s = [...spots]; if (s.length < 2) return ranked.slice(0, n);
  const out = [];
  for (let round = 0; out.length < n && round < n; round++) for (const p of s) {
    if (out.length >= n) break;
    const id = ranked.find((x) => !out.includes(x) && closeness(pointOf(feels.get(x), key), p) > 0);
    if (id) out.push(id);
  }
  for (const id of ranked) { if (out.length >= n) break; if (!out.includes(id)) out.push(id); }
  return out;
}
/** A spot in a few words, in the map's own words: "bright and slow", "dark and fast", "in between". */
export function spotWords(p, key = FIRST) {
  if (!p) return "";
  const m = mapOf(key), h = p[0] < 4 ? m.yw[0] : p[0] > 6 ? m.yw[1] : "", i = p[1] < 4 ? m.xw[0] : p[1] > 6 ? m.xw[1] : "";
  return h && i ? `${h} and ${i}` : h || i || "in between";
}

// ---------- the feeling in their own words (no AI call: read straight from the wish) ----------
// Words people use for a feeling -> the feeling word on the map, and which way the two scales lean.
const SAY = [
  [/\b(funny|comed(y|ies)|laugh(s|ing)?|hilarious|lol)\b/, "Funny", { heavy: 2 }],
  [/\b(witty|clever dialogue|smart humou?r)\b/, "Witty"],
  [/\b(happy|joyful|fun|feel[- ]?good|cheerful)\b/, "Joyful", { heavy: 2 }],
  [/\b(cozy|cosy|comfort(ing)?|warm and fuzzy|chill(ed)?|easy watch|light[- ]?hearted)\b/, "Cozy", { heavy: 2, intense: 2 }],
  [/\b(uplifting|inspiring|hopeful|motivating)\b/, "Uplifting"],
  [/\b(heart ?warming|wholesome|sweet)\b/, "Heartwarming", { heavy: 3 }],
  [/\b(romantic|romance|rom-?com|love story)\b/, "Romantic"],
  [/\b(tender|gentle|soft)\b/, "Tender", { intense: 3 }],
  [/\b(steamy|sexy|spicy|sensual)\b/, "Steamy"],
  [/\b(longing|yearning|pining)\b/, "Yearning"],
  [/\b(sad|cry|crying|tear ?jerker|weep(y|ie)?|emotional)\b/, "Sad", { heavy: 7 }],
  [/\bbitter ?sweet\b/, "Bittersweet"],
  [/\b(heart ?break(ing)?|devastating|gut[- ]?wrenching)\b/, "Heartbreaking", { heavy: 8 }],
  [/\b(nostalgi[ac]|nostalgia|childhood)\b/, "Nostalgic"],
  [/\b(bleak|hopeless|depressing)\b/, "Bleak", { heavy: 8 }],
  [/\b(dark|grim)\b/, "Dark", { heavy: 7 }],
  [/\b(tense|nail[- ]?biting|edge of (my|our|the) seat)\b/, "Tense", {}],
  [/\b(suspense(ful)?|keeps? (me|us) guessing)\b/, "Suspenseful", {}],
  [/\b(scary|horror|terrifying|spooky|creepy|frightening)\b/, "Scary", {}],
  [/\b(eerie|unsettling|haunting|uncanny)\b/, "Eerie"],
  [/\b(disturbing|messed up|twisted)\b/, "Disturbing", { heavy: 7 }],
  [/\b(thrill(ing|er)?|adrenaline|action[- ]?packed|exciting)\b/, "Thrilling", { intense: 7 }],
  [/\b(epic|grand|sweeping)\b/, "Epic", {}],
  [/\b(wild|crazy|chaotic|bonkers|unhinged)\b/, "Wild", { intense: 7 }],
  [/\b(gritty|raw|brutal)\b/, "Gritty", {}],
  [/\b(dreamy|whimsical|magical)\b/, "Dreamy", { intense: 3 }],
  [/\b(myster(y|ious)|whodunn?it|puzzle)\b/, "Mysterious"],
  [/\b(thought[- ]?provoking|makes? (me|you|us) think|deep|philosophical|mind[- ]?bending)\b/, "Thought-provoking"],
  [/\b(quirky|offbeat|weird|odd)\b/, "Quirky"],
  [/\b(surreal|trippy)\b/, "Surreal"],
];
const AX = [
  [/\b(light|easy|breezy|not (too )?(heavy|serious|dark|sad))\b/, { heavy: 2 }],
  [/\b(heavy|serious|intense drama|hard[- ]hitting)\b/, { heavy: 7 }],
  [/\b(calm|slow|quiet|relax(ing|ed)?|mellow|slow[- ]?burn|unhurried|gentle pace)\b/, { intense: 2 }],
  [/\b(fast|fast[- ]?paced|quick|high[- ]?octane|non[- ]?stop|action[- ]?packed)\b/, { intense: 8 }],
];
const NOT = /\b(no|not|nothing|don'?t|without|avoid|skip|never|too)\s+(\w+\s+){0,2}$/;
/** {heavy, intense, want, avoid, like, shift} from their own words, or null when they said nothing about feeling. */
export function readWish(text) {
  const s = ` ${String(text || "").toLowerCase().replace(/[’']/g, "'")} `;
  const out = { heavy: null, intense: null, want: [], avoid: [], like: null, shift: null };
  const lean = (h) => { if (h.heavy != null && out.heavy == null) out.heavy = h.heavy; if (h.intense != null && out.intense == null) out.intense = h.intense; };
  for (const [re, word, h] of SAY) {
    const m = s.match(re); if (!m) continue;
    const before = s.slice(Math.max(0, m.index - 30), m.index);
    if (NOT.test(before)) { if (!out.avoid.includes(word)) out.avoid.push(word); }
    else { if (!out.want.includes(word)) out.want.push(word); if (h) lean(h); }
  }
  for (const [re, h] of AX) { const m = s.match(re); if (m && !(NOT.test(s.slice(Math.max(0, m.index - 20), m.index)) && !/^not/.test(m[0]))) lean(h); }
  const like = s.match(/\blike ([a-z0-9][^,.!?]*?)(?:,|\s+but\b|\s+only\b|\s+just\b|[.!?]|\s*$)/);
  if (like && like[1].trim().split(/\s+/).length <= 7 && !/^(a|an|the way|that|this|it|something|to|when|what)\b/.test(like[1].trim())) out.like = like[1].trim();
  const sh = s.match(/\b(?:but|only|just|bit|little|more|less)\b[^.]*?\b(lighter|less (?:dark|heavy|sad)|happier|heavier|darker|sadder|calmer|slower|gentler|wilder|crazier|faster|quicker)\b/);
  if (sh) out.shift = /lighter|less (dark|heavy|sad)|happier/.test(sh[1]) ? "lighter" : /heavier|darker|sadder/.test(sh[1]) ? "heavier" : /calmer|slower|gentler/.test(sh[1]) ? "calmer" : "wilder";
  out.want = out.want.slice(0, 4); out.avoid = out.avoid.slice(0, 4);
  return out.heavy != null || out.intense != null || out.want.length || out.avoid.length || (out.like && out.shift) ? out : null;
}
