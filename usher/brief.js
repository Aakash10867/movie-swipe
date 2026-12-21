// Usher's memory (Movie Swipe). Pure code (no DOM, no network), shared by the app and tested with node.
//
// Philosophy, v2 (owner, Dec 13 2026: "too hard, too unbending"): the language model does what it's good at — understanding
// free-form wishes and knowing films by tone and plot — and the code does what models are bad at: remembering the whole
// conversation, hard limits, never repeating, skipping what's watched, checking titles are real, keeping a stable shortlist,
// and counting questions.
//
// The brief: the person's own words (newest count most; old ones fade out after 12 notes) + hard limits that stay until lifted.
// (Dec 16 2026, owner: "after we reach a conclusion and I ask to keep trying, it forgets the core ask from the start and
// builds up what I want again") the wish they started with is kept apart as the core ask: it never fades out with the
// notes, it goes first to the picker every time, and only "something completely different" (fresh_start) replaces it.

export const MAX_NOTES = 12;

export function newBrief(media = "movie") {
  return { media, ask: [], notes: [], hard: { not_genres: [], langs: [], year_from: null, year_to: null, max_minutes: null, genres: [], pace: null, laughs: false, romance_ok: false },
    rejected: [], shown: [], shortlist: [], turns: 0 };
}
const clampYear = (y) => (Number.isInteger(y) && y > 1900 && y < 2100 ? y : null);

/** Apply what the person just said. `p.note` is their wish in (nearly) their own words. */
export function applyPatch(b, p = {}) {
  b.turns++;
  if (p.fresh_start) { b.notes = []; b.shortlist = []; b.ask = []; }
  b.ask = b.ask || [];
  if (p.media === "film" || p.media === "series") { const m = p.media === "film" ? "movie" : "tv"; if (m !== b.media) { b.media = m; b.shortlist = []; } }
  const note = String(p.note || "").trim().slice(0, 300);
  if (note) { b.notes.push({ text: note, turn: b.turns }); if (b.notes.length > MAX_NOTES) b.notes.shift(); }
  // p.core: these words are part of the wish they came with (said before the wall was ready, or a new start)
  if (note && p.core && !b.ask.includes(note)) { b.ask.push(note); while (b.ask.length > 1 && b.ask.join(" ").length > 700) b.ask.splice(1, 1); }
  const h = b.hard;
  for (const g of p.never_genres || []) if (typeof g === "string" && !h.not_genres.includes(g)) h.not_genres.push(g);
  for (const g of p.allow_genres || []) { h.not_genres = h.not_genres.filter((x) => x !== g); if (/^romance$/i.test(g)) h.romance_ok = true; }
  // (Dec 21 2026, owner: "I want a comedy, fast paced comedy, I want to laugh my ass out. Why does it not follow that to the
  // bones?") what they ask for is held as firmly as what they rule out: the genre (every title has it), the pace and big
  // laughs (read from each title's saved feel), until they lift it
  if (Array.isArray(p.need_genres)) h.genres = [...new Set(p.need_genres.filter((g) => typeof g === "string" && g))].slice(0, 3);
  if ("pace" in p) h.pace = p.pace === "fast" || p.pace === "slow" ? p.pace : null;
  if ("laughs" in p) h.laughs = p.laughs === true;
  if ((h.genres || []).some((g) => /romance/i.test(g))) h.romance_ok = true;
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
  if (h.genres?.length) lim.push("only " + h.genres.join(" + "));
  if (h.pace) lim.push(h.pace === "fast" ? "fast-paced" : "slow and calm");
  if (h.laughs) lim.push("big laughs");
  if (romanceLed(h)) lim.push("not romance-led");
  if (h.not_genres.length) lim.push("no " + h.not_genres.join(", "));
  if (h.langs.length) lim.push("only languages: " + h.langs.join(", "));
  if (h.year_from) lim.push("released " + h.year_from + " or later");
  if (h.year_to) lim.push("released " + h.year_to + " or earlier");
  if (h.max_minutes && b.media === "movie") lim.push(`shorter than ${h.max_minutes} minutes`);
  return lim.join("; ");
}
/** The wish they came with, in their words ("" if none yet). */
export function askText(b) { return (b.ask || []).join(" ").trim(); }
/** What the voice model hears back, so it knows what Usher is holding on to. */
export function describe(b) {
  const ask = new Set(b.ask || []), recent = b.notes.filter((n) => !ask.has(n.text)).slice(-4).map((n) => n.text);
  return [b.media === "tv" ? "series" : "films", askText(b) ? "what they came for: " + askText(b) : "", limitsText(b) ? "limits: " + limitsText(b) : "", recent.length ? "since then: " + recent.join(" | ") : ""].filter(Boolean).join("; ");
}
/** The notes as the picker sees them: the core ask first (it always holds), then the rest oldest first, the last few
 *  marked as what matters most now (they narrow the core ask; they don't replace it). */
export function notesForPicker(b) {
  const ask = new Set(b.ask || []), rest = b.notes.filter((x) => !ask.has(x.text)), n = rest.length;
  const core = askText(b) ? [`CORE ASK (what they came for; it still holds, every NOW line is within it): ${askText(b)}`] : [];
  return [...core, ...rest.map((x, i) => (i >= n - 3 ? "NOW: " : "earlier: ") + x.text)];
}
/** A genre they asked for in the core ask is never ruled out by a limit read from later words (they can still say so
 *  themselves, but the picker's reading of an answer can't undo what they came for). */
export function clashesWithAsk(b, genre) {
  const a = askText(b).toLowerCase(), g = String(genre || "").toLowerCase();
  if (!a || !g) return false;
  const stem = g.split(/[\s&]+/).filter((w) => w.length > 3).map((w) => w.slice(0, 5));
  return stem.some((w) => a.includes(w)) || (g.includes("science") && /sci-?fi/.test(a));
}

// a genre was asked for and it isn't romance: a title whose main pull is romance (a rom-com when they asked for a comedy)
// isn't what they asked for. "Romance is fine" (allow_genres Romance) lifts it.
const romanceLed = (h) => !!h.genres?.length && !h.romance_ok;
// (checked on the catalogue, Dec 21 2026) fast: 22 Jump Street 7.4, The Hangover 6.4, Hera Pheri 5.2 pass, 50 First Dates
// 4.4 and Hitch 4.8 don't; series run slower on the same scale (Friends 4.6, Big Bang Theory 4.4), so they get their own line.
// Romance-led: Romantic or Steamy 2+ (Yearning alone isn't: Futurama has it)
const FAST = { movie: 5, tv: 4.3 }, SLOW = { movie: 4.5, tv: 3.8 }, BIG_LAUGHS = 7.5;
const love = (f) => Math.max(0, ...["Romantic", "Steamy"].map((w) => Number(f?.base?.[w]) || 0));
const hasFeel = (f) => Array.isArray(f?.map?.dot);
/** A firm ask that needs the title's saved feel (pace, laughs, romance-led), and it has none yet: let through for now,
 *  but behind the titles known to fit (the feel is scored within a minute and then decides). */
export function unsure(b, c, f) {
  const h = b.hard;
  return !hasFeel(f ?? c?.feel) && !!(h.pace || h.laughs || romanceLed(h));
}

export function passesHard(b, c, f) {
  const h = b.hard;
  if (c.media_type && c.media_type !== b.media) return false;
  if ((c.genres || []).some((g) => h.not_genres.includes(g))) return false;
  if (h.genres?.length && c.genres?.length && !h.genres.every((g) => c.genres.includes(g))) return false;
  if (h.langs.length && c.original_language && !h.langs.includes(c.original_language)) return false;
  if (h.year_from && (c.year ?? 0) < h.year_from) return false;
  if (h.year_to && (c.year ?? 9999) > h.year_to) return false;
  if (h.max_minutes && b.media === "movie" && c.runtime && c.runtime > h.max_minutes) return false;
  f = f ?? c.feel;
  if (hasFeel(f)) {
    const pace = Number(f.map.dot[1]);
    const m = b.media === "tv" ? "tv" : "movie";
    if (h.pace === "fast" && pace < FAST[m]) return false;
    if (h.pace === "slow" && pace > SLOW[m]) return false;
    if (h.laughs && Number.isFinite(+f.funny) && +f.funny < BIG_LAUGHS) return false;
    if (romanceLed(h) && love(f) >= 2) return false;
  }
  return true;
}

// what they came for, read straight from their words when the picker can't be reached (the genre named, fast or slow,
// big laughs); a word after "no" / "not" doesn't count
const GENRE_WORDS = [
  [/\b(comed(y|ies)|comic|funny|hilarious|laugh)/, "Comedy"], [/\baction\b/, "Action"], [/\bhorror|scary\b/, "Horror"],
  [/\bthriller/, "Thriller"], [/\bromance|romantic|rom-?com\b/, "Romance"], [/\banimat/, "Animation"], [/\bsci-?fi|science fiction/, "Science Fiction"],
  [/\bdocumentar/, "Documentary"], [/\bmyster(y|ies)|whodunn?it/, "Mystery"], [/\bcrime\b/, "Crime"], [/\bfantasy\b/, "Fantasy"], [/\bwar (film|movie)/, "War"],
];
const NEG = /\b(no|not|nothing|don'?t|without|avoid|skip|never|but)\s+(\w+\s+){0,2}$/;
export function readAsk(text, media = "movie") {
  const s = ` ${String(text || "").toLowerCase()} `, out = {}, genres = [];
  const said = (re) => { const m = s.match(re); return m && !NEG.test(s.slice(Math.max(0, m.index - 24), m.index)); };
  for (const [re, g] of GENRE_WORDS) if (said(re)) genres.push(media === "tv" && g === "Science Fiction" ? "Sci-Fi & Fantasy" : media === "tv" && g === "Action" ? "Action & Adventure" : g);
  if (genres.length) out.need_genres = genres.slice(0, 2);
  if (said(/\b(fast[- ]?paced|fast|high[- ]?energy|non[- ]?stop|quick|high[- ]?octane|action[- ]?packed)\b/)) out.pace = "fast";
  else if (said(/\b(slow[- ]?paced|slow[- ]?burn|slow|calm|unhurried)\b/)) out.pace = "slow";
  if (said(/\b(laugh (my|our) (ass|butt|heart)s? (out|off)|lol|rofl|hilarious|laugh out loud|crack (me|us) up|big laughs|belly laugh|laugh (a lot|hard|till))/)) out.laughs = true;
  return out;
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
