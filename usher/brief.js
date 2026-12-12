// Usher's memory and decision engine. Pure code (no DOM, no network), shared by the app and tested with node.
//
// Philosophy (owner, Dec 13 2026): the APP keeps the memory and controls the flow; the voice model only understands what was
// said (it calls update_brief with a small patch) and words the reply. Gemini never picks titles.
//
// 1. The brief: hard constraints stay until lifted; soft leanings fade each turn (×0.7, dropped under 0.2), so picks drift
//    along a line instead of jumping, without getting stuck. "Something completely different" clears the soft side.
// 2. Recommend: score a TMDB candidate pool against the brief, then calibrated re-ranking (mix.js, Steck 2018) so the three
//    picks aren't clones, plus one wildcard from further down for serendipity.
// 3. Interview (20-questions style): each question is the one whose answers split the remaining pool most evenly (maximum
//    entropy = most information); answers down-weight rather than delete; the code, not the model, decides when to stop.
import * as Mix from "../mix.js";

export const DECAY = 0.7, FLOOR = 0.2;

// ---------- the vocabulary the voice model may use (enums in the function declarations) ----------
export const MOODS = Object.keys(Mix.MOOD_GENRES);                    // light, comedy, romance, thrill, action, emotional, mind, horror, animated, family
export const ERAS = ["classic", "2000s", "recent"];
export const FAMES = ["blockbuster", "known", "gem"];
export const LANGS = ["en", "hi", "other"];
export const TRAITS = [...MOODS.map((m) => "mood:" + m), ...ERAS.map((e) => "era:" + e), ...FAMES.map((f) => "fame:" + f),
  ...LANGS.map((l) => "lang:" + l), "acclaimed", "crowd-pleaser"];

const yearOf = (c) => c.year ?? null;
const eraOf = (y) => (y == null ? null : y < 2000 ? "classic" : y < 2015 ? "2000s" : "recent");

/** How much a candidate has a trait, 0..1 (genres share: a Comedy/Romance film is half of each). */
export function match(trait, c) {
  const [k, v] = trait.split(":");
  if (k === "mood") {
    const gs = c.genres || []; if (!gs.length) return 0;
    const want = new Set(Mix.MOOD_GENRES[v] || []);
    return Math.min(1, gs.filter((g) => want.has(g)).length / Math.min(gs.length, 2));   // one matching genre of the main two = half
  }
  if (k === "genre") return (c.genres || []).includes(v) ? 1 : 0;
  if (k === "era") return eraOf(yearOf(c)) === v ? 1 : 0;
  if (k === "fame") return (Mix.fameOf(c.votes, c.rating) || "known") === v ? 1 : 0;
  if (k === "lang") return Mix.langOf(c) === v ? 1 : 0;
  if (trait === "acclaimed") return (c.rating ?? 0) >= 7.5 ? 1 : 0;
  if (trait === "crowd-pleaser") return (c.votes ?? 0) >= 3000 && (c.rating ?? 0) < 7.5 ? 1 : 0;
  return 0;
}

// ---------- the brief ----------
export function newBrief(media = "movie") {
  return { media, hard: { not_genres: [], langs: [], year_from: null, year_to: null, max_minutes: null },
    soft: {}, avoid: {}, rejected: [], anchor: null, shown: [], turns: 0 };
}
const clampYear = (y) => (Number.isInteger(y) && y > 1900 && y < 2100 ? y : null);

/** Apply what the person just said (a patch from the voice model). Returns what changed, for logging. */
export function applyPatch(b, p = {}) {
  // fade what was said before: recent turns count most
  for (const k of Object.keys(b.soft)) { b.soft[k] *= DECAY; if (b.soft[k] < FLOOR) delete b.soft[k]; }
  if (b.anchor) { b.anchor.w *= DECAY; if (b.anchor.w < FLOOR) b.anchor = null; }
  b.turns++;
  if (p.fresh_start) { b.soft = {}; b.anchor = null; }
  if (p.media === "film" || p.media === "series") { const m = p.media === "film" ? "movie" : "tv"; if (m !== b.media) { b.media = m; b.anchor = null; } }
  for (const t of p.want || []) if (TRAITS.includes(t) || /^genre:/.test(t)) { b.soft[t] = 1; delete b.avoid[t]; }
  for (const t of p.avoid || []) if (TRAITS.includes(t) || /^genre:/.test(t)) { b.avoid[t] = 1; delete b.soft[t]; }
  const h = b.hard;
  for (const g of p.never_genres || []) if (!h.not_genres.includes(g)) h.not_genres.push(g);
  for (const g of p.allow_genres || []) h.not_genres = h.not_genres.filter((x) => x !== g);
  if (Array.isArray(p.only_languages)) h.langs = p.only_languages.filter((l) => typeof l === "string" && l.length === 2).slice(0, 5);
  if ("year_from" in p) h.year_from = clampYear(p.year_from);
  if ("year_to" in p) h.year_to = clampYear(p.year_to);
  if ("max_minutes" in p) h.max_minutes = Number.isInteger(p.max_minutes) && p.max_minutes >= 60 ? p.max_minutes : null;
  if (p.clear_limits) b.hard = newBrief().hard;
  for (const id of p.reject_ids || []) if (id && !b.rejected.includes(id)) b.rejected.push(id);
  return b;
}
export const setAnchor = (b, c, similarIds = []) => { b.anchor = { id: c.id, title: c.title, genres: c.genres || [], similar: similarIds, w: 1 }; };

/** A short line the voice model hears back, so it knows what Usher is holding on to. */
export function describe(b) {
  const r = (o) => Object.entries(o).sort((x, y) => y[1] - x[1]).map(([k, w]) => `${k.replace(/^\w+:/, "")}${w < 0.8 ? " (fading)" : ""}`);
  const h = b.hard, lim = [];
  if (h.not_genres.length) lim.push("no " + h.not_genres.join("/")); if (h.langs.length) lim.push("languages " + h.langs.join("/"));
  if (h.year_from) lim.push("from " + h.year_from); if (h.year_to) lim.push("up to " + h.year_to); if (h.max_minutes) lim.push(`under ${h.max_minutes} min`);
  return [`${b.media === "tv" ? "series" : "films"}`, lim.length ? "limits: " + lim.join(", ") : "", Object.keys(b.soft).length ? "leaning: " + r(b.soft).join(", ") : "",
    Object.keys(b.avoid).length ? "avoiding: " + r(b.avoid).join(", ") : "", b.anchor ? `like ${b.anchor.title}${b.anchor.w < 0.8 ? " (fading)" : ""}` : ""].filter(Boolean).join("; ");
}

/** The hard side, as the deck function's "pool" action takes it. A change here means a new pool. */
export const poolKey = (b) => JSON.stringify([b.media, b.hard, b.anchor?.id || null]);
export function passesHard(b, c) {
  const h = b.hard;
  if (c.media_type && c.media_type !== b.media) return false;
  if ((c.genres || []).some((g) => h.not_genres.includes(g))) return false;
  if (h.langs.length && c.original_language && !h.langs.includes(c.original_language)) return false;
  if (h.year_from && (c.year ?? 0) < h.year_from) return false;
  if (h.year_to && (c.year ?? 9999) > h.year_to) return false;
  return true;
}

const jaccard = (a, b) => { const A = new Set(a), B = new Set(b); const i = [...A].filter((x) => B.has(x)).length; return i / ((A.size + B.size - i) || 1); };

/** Relevance to the brief: soft leanings + the anchor − what they're avoiding + a little quality + a little luck. */
export function score(b, c, rand = Math.random) {
  let s = 0;
  for (const [t, w] of Object.entries(b.soft)) s += w * match(t, c);
  for (const [t, w] of Object.entries(b.avoid)) s -= 1.2 * w * match(t, c);
  if (b.anchor) s += b.anchor.w * (0.9 * (b.anchor.similar.includes(c.id) ? 1 : 0) + 0.6 * jaccard(b.anchor.genres, c.genres || []));
  if (c.onList) s += 0.3;                                  // already on their Want/Maybe list (or a room match)
  return s + 0.25 * ((c.rating ?? 6) / 10) + 0.3 * rand();
}
const usable = (b, c, seen) => passesHard(b, c) && !b.rejected.includes(c.id) && !b.shown.includes(c.id) && !seen.has(c.id);

/** Three picks that fit and differ from each other, plus one wildcard. `seen` = ids watched / not interested. */
export function recommend(b, pool, seen = new Set(), { n = 3, wildcard = true, rand = Math.random } = {}) {
  const ranked = pool.filter((c) => usable(b, c, seen)).map((c) => ({ ...c, rel: score(b, c, rand) })).sort((x, y) => y.rel - x.rel);
  if (!ranked.length) return [];
  const top = ranked.slice(0, 30), max = top[0].rel || 1;
  // calibrated re-ranking: the 3 should mirror the mix of the best 15, not be three of the same thing
  const picks = Mix.calibratedPick(top, Mix.mixOf(top.slice(0, 15)), n, [], (c) => c.rel / max, 0.35).map((c) => ({ ...c, why: whyOf(b, c) }));
  if (wildcard) {
    const rest = ranked.slice(30, 150).filter((c) => (c.rating ?? 0) >= 7 && !Object.keys(b.avoid).some((t) => match(t, c) > 0.5));
    const w = rest.sort((x, y) => (y.rating ?? 0) * (0.6 + rand()) - (x.rating ?? 0) * (0.6 + rand()))[0];
    if (w) picks.push({ ...w, wildcard: true, why: "a wildcard, a bit outside what you asked" });
  }
  return picks;
}
export function whyOf(b, c) {
  const hits = Object.keys(b.soft).filter((t) => match(t, c) > 0.4).map((t) => t.replace(/^\w+:/, ""));
  if (b.anchor && (b.anchor.similar.includes(c.id) || jaccard(b.anchor.genres, c.genres || []) >= 0.5)) hits.push("like " + b.anchor.title);
  return hits.join(", ");
}

// ---------- the interview ----------
// Question templates. Each option is a trait; "any" is always offered. Labels are what the card and the voice say.
export const QUESTIONS = [
  { id: "feel", text: "What kind of feeling tonight?", options: [
    ["mood:light", "Light & fun"], ["mood:thrill", "Edge of the seat"], ["mood:action", "Big & exciting"], ["mood:emotional", "Something that moves me"], ["mood:mind", "Mind-bending"]] },
  { id: "era", text: "New or old?", options: [["era:recent", "Recent (2015+)"], ["era:2000s", "2000–2014"], ["era:classic", "A classic (pre-2000)"]] },
  { id: "fame", text: "A crowd favourite or a hidden gem?", options: [["fame:blockbuster", "Big famous one"], ["fame:known", "Fairly known"], ["fame:gem", "Hidden gem"]] },
  { id: "lang", text: "Which language?", options: [["lang:en", "English"], ["lang:hi", "Hindi"], ["lang:other", "Something foreign"]] },
  { id: "acclaim", text: "Critically acclaimed, or just a good time?", options: [["acclaimed", "Acclaimed"], ["crowd-pleaser", "Just a good time"]] },
  { id: "romance", text: "Any romance in it?", options: [["mood:romance", "Yes, some romance"], ["!mood:romance", "No romance"]] },
  { id: "laugh", text: "Should it make you laugh?", options: [["mood:comedy", "Yes, laughs"], ["!mood:comedy", "Not a comedy"]] },
];
// a dynamic "which of these" question from the genres still in play (asked once the broad ones are done)
function genreQuestion(cands, w) {
  const mass = {};
  cands.forEach((c, i) => (c.genres || []).forEach((g) => { mass[g] = (mass[g] || 0) + w[i] / (c.genres.length || 1); }));
  const top = Object.entries(mass).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([g]) => g);
  return top.length >= 2 ? { id: "genre", text: "Which of these sounds best?", options: top.map((g) => ["genre:" + g, g]) } : null;
}
const m = (opt, c) => (opt.startsWith("!") ? 1 - match(opt.slice(1), c) : match(opt, c));
const entropy = (ps) => -ps.filter((p) => p > 0).reduce((s, p) => s + p * Math.log2(p), 0);

/** How evenly a question splits the weighted pool (bits). An option that holds < 8% of the mass doesn't count as real. */
export function splitScore(q, cands, w) {
  const total = w.reduce((a, x) => a + x, 0) || 1;
  const mass = q.options.map(([o]) => cands.reduce((s, c, i) => s + w[i] * Math.min(1, m(o, c)), 0) / total);
  const real = mass.filter((x) => x >= 0.08);
  if (real.length < 2) return 0;
  const sum = real.reduce((a, x) => a + x, 0);
  return entropy(real.map((x) => x / sum));
}

export function startInterview(b, pool, seen = new Set(), { budget = 5 } = {}) {
  const cands = pool.filter((c) => usable(b, c, seen));
  // the brief so far gives the starting weights, softly (it's a lean, not a filter)
  const base = cands.map((c) => score(b, c, () => 0.5));
  const lo = Math.min(...base, 0), hi = Math.max(...base, 1);
  return { cands, w: base.map((s) => 0.5 + 0.5 * (s - lo) / ((hi - lo) || 1)), asked: [], answers: [], budget: Math.max(2, Math.min(10, budget)), q: null, done: false, start: cands.length };
}
/** How many titles are still really in the running (weight close to the best). */
export const alive = (iv) => { const mx = Math.max(...iv.w, 0); return iv.w.filter((x) => x >= 0.6 * mx).length; };

/** The next question, or null when it's time to reveal. */
export function nextQuestion(iv) {
  // the person's question count is honoured; only stop early when there's nothing left to tell apart
  if (!iv.cands.length || iv.asked.length >= iv.budget || alive(iv) <= 3) return (iv.q = null);
  const pool = [...QUESTIONS.filter((q) => !iv.asked.includes(q.id)), ...(iv.asked.includes("genre") ? [] : [genreQuestion(iv.cands, iv.w)].filter(Boolean))];
  let best = null, bs = 0.6;   // under ~0.6 bits a question barely tells anything apart: stop asking
  for (const q of pool) { const s = splitScore(q, iv.cands, iv.w); if (s > bs) { bs = s; best = q; } }
  if (best) best = { ...best, options: best.options.filter(([o]) => iv.cands.reduce((s, c, i) => s + iv.w[i] * Math.min(1, m(o, c)), 0) / (iv.w.reduce((a, x) => a + x, 0) || 1) >= 0.05) };
  return (iv.q = best);
}

/** Apply one answer (an option's trait, or "any"). `strength` < 1 for a group member's answer. Returns the trait applied. */
export function answer(iv, opt, strength = 1) {
  const q = iv.q; if (!q) return null;
  const said = String(opt || "").toLowerCase().trim();
  const words = (x) => x.toLowerCase().split(/[^a-z0-9\u0900-\u097f]+/).filter((w) => w.length > 2);
  const o = q.options.find(([t, label]) => t === opt || label.toLowerCase() === said)?.[0]
    || (/^(any|either|doesn'?t matter|don'?t mind|no preference|anything)$/.test(said) ? "any" : null)
    || q.options.find(([t, label]) => { const v = t.replace(/^!?\w+:/, "").toLowerCase(); return said.includes(v) || words(label).some((w) => said.includes(w)); })?.[0]
    || null;
  if (!o) return null;                                           // not understood: the question stays open
  if (o !== "any") iv.w = iv.w.map((x, i) => x * (1 - strength * 0.75 * (1 - Math.min(1, m(o, iv.cands[i])))));   // never to zero
  if (strength >= 1) { iv.asked.push(q.id); iv.answers.push([q.id, o || "any"]); }
  return o;
}
/** Carry what was learned in the interview into the brief, so chatting afterwards stays on the same line. */
export function interviewToBrief(b, iv) {
  for (const [, o] of iv.answers) if (o && o !== "any") { if (o.startsWith("!")) b.avoid[o.slice(1)] = 1; else b.soft[o] = 1; }
}
/** The reveal: one pick + two backups (the second backup a wildcard from outside the top). */
export function reveal(iv, b, rand = Math.random) {
  const ranked = iv.cands.map((c, i) => ({ ...c, rel: Math.log(iv.w[i] + 1e-6) + 0.4 * ((c.rating ?? 6) - 6) + 0.15 * rand() + (c.onList ? 0.15 : 0) }))
    .filter((c) => !b.rejected.includes(c.id) && !b.shown.includes(c.id)).sort((x, y) => y.rel - x.rel);
  if (!ranked.length) return [];
  const out = [ranked[0], ...Mix.calibratedPick(ranked.slice(1, 12), Mix.mixOf(ranked.slice(0, 12)), 1, [ranked[0]], (c) => c.rel)];
  const wild = ranked.slice(12, 60).filter((c) => (c.rating ?? 0) >= 7).sort(() => rand() - 0.5)[0];
  if (wild) out.push({ ...wild, wildcard: true });
  return out;
}
