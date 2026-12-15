// Usher's memory (Movie Swipe). Pure code (no DOM, no network), shared by the app and tested with node.
//
// Philosophy, v2 (owner, Dec 13 2026: "too hard, too unbending"): the language model does what it's good at — understanding
// free-form wishes and knowing films by tone and plot — and the code does what models are bad at: remembering the whole
// conversation, hard limits, never repeating, skipping what's watched, checking titles are real, keeping a stable shortlist,
// and counting questions.
//
// The brief: the person's own words (newest count most; old ones fade out after 12 notes) + hard limits that stay until lifted.

export const MAX_NOTES = 12;

export function newBrief(media = "movie") {
  return { media, notes: [], hard: { not_genres: [], langs: [], year_from: null, year_to: null, max_minutes: null },
    rejected: [], shown: [], shortlist: [], turns: 0 };
}
const clampYear = (y) => (Number.isInteger(y) && y > 1900 && y < 2100 ? y : null);

/** Apply what the person just said. `p.note` is their wish in (nearly) their own words. */
export function applyPatch(b, p = {}) {
  b.turns++;
  if (p.fresh_start) { b.notes = []; b.shortlist = []; }
  if (p.media === "film" || p.media === "series") { const m = p.media === "film" ? "movie" : "tv"; if (m !== b.media) { b.media = m; b.shortlist = []; } }
  const note = String(p.note || "").trim().slice(0, 300);
  if (note) { b.notes.push({ text: note, turn: b.turns }); if (b.notes.length > MAX_NOTES) b.notes.shift(); }
  const h = b.hard;
  for (const g of p.never_genres || []) if (typeof g === "string" && !h.not_genres.includes(g)) h.not_genres.push(g);
  for (const g of p.allow_genres || []) h.not_genres = h.not_genres.filter((x) => x !== g);
  if (Array.isArray(p.only_languages)) h.langs = p.only_languages.filter((l) => typeof l === "string" && l.length === 2).slice(0, 5);
  if ("year_from" in p) h.year_from = clampYear(p.year_from);
  if ("year_to" in p) h.year_to = clampYear(p.year_to);
  if ("max_minutes" in p) h.max_minutes = Number.isInteger(p.max_minutes) && p.max_minutes >= 60 ? p.max_minutes : null;
  if (p.clear_limits) b.hard = newBrief().hard;
  for (const id of p.reject_ids || []) if (id) { if (!b.rejected.includes(id)) b.rejected.push(id); b.shortlist = b.shortlist.filter((x) => x !== id); }
  return b;
}

export function limitsText(b) {
  const h = b.hard, lim = [];
  if (h.not_genres.length) lim.push("no " + h.not_genres.join(", "));
  if (h.langs.length) lim.push("only languages: " + h.langs.join(", "));
  if (h.year_from) lim.push("released " + h.year_from + " or later");
  if (h.year_to) lim.push("released " + h.year_to + " or earlier");
  if (h.max_minutes && b.media === "movie") lim.push(`shorter than ${h.max_minutes} minutes`);
  return lim.join("; ");
}
/** What the voice model hears back, so it knows what Usher is holding on to. */
export function describe(b) {
  const recent = b.notes.slice(-4).map((n) => n.text);
  return [b.media === "tv" ? "series" : "films", limitsText(b) ? "limits: " + limitsText(b) : "", recent.length ? "they said: " + recent.join(" | ") : ""].filter(Boolean).join("; ");
}
/** The notes as the picker sees them: oldest first, the last few marked as what matters most now. */
export function notesForPicker(b) {
  const n = b.notes.length;
  return b.notes.map((x, i) => (i >= n - 3 ? "NOW: " : "earlier: ") + x.text);
}

export function passesHard(b, c) {
  const h = b.hard;
  if (c.media_type && c.media_type !== b.media) return false;
  if ((c.genres || []).some((g) => h.not_genres.includes(g))) return false;
  if (h.langs.length && c.original_language && !h.langs.includes(c.original_language)) return false;
  if (h.year_from && (c.year ?? 0) < h.year_from) return false;
  if (h.year_to && (c.year ?? 9999) > h.year_to) return false;
  if (h.max_minutes && b.media === "movie" && c.runtime && c.runtime > h.max_minutes) return false;
  return true;
}

/**
 * Turn the picker's verified candidates into what's on screen: kept shortlist titles first (stable), then new fits, then
 * one wildcard. `seen` = ids watched / not interested. Returns the new shortlist (ids) and the candidates shown.
 */
export function choose(b, cands, seen = new Set(), { n = 3 } = {}) {
  const ok = (c) => passesHard(b, c) && !b.rejected.includes(c.id) && !seen.has(c.id);
  const uniq = []; const ids = new Set();
  for (const c of cands) if (c && !ids.has(c.id) && ok(c)) { ids.add(c.id); uniq.push(c); }
  const kept = b.shortlist.map((id) => uniq.find((c) => c.id === id && c.keep)).filter(Boolean).slice(0, n);
  const fresh = uniq.filter((c) => !c.wildcard && !kept.includes(c) && !b.shown.includes(c.id));
  const fits = [...kept, ...fresh].slice(0, n);
  const wild = uniq.find((c) => c.wildcard && !fits.includes(c) && !b.shown.includes(c.id))
    || uniq.find((c) => !fits.includes(c) && !b.shown.includes(c.id));
  const out = [...fits, ...(wild ? [{ ...wild, wildcard: true }] : [])];
  b.shortlist = out.map((c) => c.id);
  for (const c of out) if (!b.shown.includes(c.id)) b.shown.push(c.id);
  return out;
}

// ---------- question mode: the voice model writes each question; the code counts ----------
export function startQuestions(target) { return { target: Math.max(1, Math.min(10, Number(target) || 4)), asked: 0, answered: 0, open: null }; }
export function asked(qs, question, options) { qs.asked++; qs.open = { question, options: (options || []).slice(0, 4) }; }
export function answered(qs) { if (qs.open) { qs.answered++; qs.open = null; } }
export const questionsLeft = (qs) => Math.max(0, qs.target - qs.answered);
