// Movie Swipe "mix": calibrated recommendations (Steck, "Calibrated Recommendations", Netflix, RecSys 2018).
// The deck's mix of genres, decades, languages, lengths and fame should mirror what the room enjoys —
// learned slowly from positive swipes, starting from an even spread (or the era people said they like).
// Plain maths, shared by the deck edge function (server) and the app (client). No AI involved.

export const DECADES = ["pre80", "80s", "90s", "00s", "10s", "20s"];
export const FAMES = ["blockbuster", "known", "gem"];
export const LENGTHS = ["short", "mid", "long"];
export const LANGS = ["en", "hi", "other"];
export const MAIN_GENRES = {
  movie: ["Comedy", "Romance", "Drama", "Thriller", "Action", "Adventure", "Crime", "Mystery", "Science Fiction", "Fantasy", "Animation", "Family", "Horror", "History", "Music"],
  tv: ["Comedy", "Drama", "Crime", "Mystery", "Action & Adventure", "Sci-Fi & Fantasy", "Animation", "Family", "Reality", "War & Politics"],
};
export const NEVER_GENRES = { horror: ["Horror"], reality: ["Reality"], war: ["War", "War & Politics"], musicals: ["Music"] };
export const MOOD_GENRES = {
  light: ["Comedy", "Romance", "Family", "Animation", "Music"], comedy: ["Comedy"], romance: ["Romance"],
  thrill: ["Thriller", "Crime", "Mystery"], action: ["Action", "Adventure", "Action & Adventure", "War", "War & Politics"],
  emotional: ["Drama", "History"], mind: ["Science Fiction", "Sci-Fi & Fantasy", "Fantasy", "Mystery"],
  horror: ["Horror"], animated: ["Animation"], family: ["Family", "Kids"],
};

// ---------- buckets ----------
export function decadeOf(year) {
  if (!year) return null;
  return year < 1980 ? "pre80" : year < 1990 ? "80s" : year < 2000 ? "90s" : year < 2010 ? "00s" : year < 2020 ? "10s" : "20s";
}
export function decadeRange(d) {
  return { pre80: ["1900-01-01", "1979-12-31"], "80s": ["1980-01-01", "1989-12-31"], "90s": ["1990-01-01", "1999-12-31"],
    "00s": ["2000-01-01", "2009-12-31"], "10s": ["2010-01-01", "2019-12-31"], "20s": ["2020-01-01", "2099-12-31"] }[d];
}
// fame from TMDB vote counts: blockbuster > 10k votes, known 1k–10k, hidden gem 200–1k and rated ≥ 7
export function fameOf(votes, rating) {
  if (votes == null) return null;
  return votes > 10000 ? "blockbuster" : votes >= 1000 ? "known" : votes >= 200 && (rating ?? 0) >= 7 ? "gem" : null;
}
export function fameRange(f) {
  return { blockbuster: { "vote_count.gte": 10001 }, known: { "vote_count.gte": 1000, "vote_count.lte": 10000 }, gem: { "vote_count.gte": 200, "vote_count.lte": 999, "vote_average.gte": 7 } }[f];
}
export const lengthOf = (t) => t.media_type !== "movie" || !t.runtime ? null : t.runtime < 90 ? "short" : t.runtime <= 120 ? "mid" : "long";
export const lengthRange = (l) => ({ short: { "with_runtime.lte": 89 }, mid: { "with_runtime.gte": 90, "with_runtime.lte": 120 }, long: { "with_runtime.gte": 121 } }[l]);
export const langOf = (t) => !t.original_language ? null : ["en", "hi"].includes(t.original_language) ? t.original_language : "other";

// a title's share in each attribute: one bucket gets 1, genres share 1 between them
export function bucketsOf(t) {
  const out = {};
  const d = decadeOf(t.year); if (d) out.decade = { [d]: 1 };
  const f = fameOf(t.votes, t.rating); if (f) out.fame = { [f]: 1 };
  const l = lengthOf(t); if (l) out.length = { [l]: 1 };
  const g = langOf(t); if (g) out.lang = { [g]: 1 };
  const gs = (t.genres || []).filter((x) => (MAIN_GENRES[t.media_type] || MAIN_GENRES.movie).includes(x));
  if (gs.length) out.genre = Object.fromEntries(gs.map((x) => [x, 1 / gs.length]));
  return out;
}

// ---------- target mix ----------
const even = (keys) => Object.fromEntries(keys.map((k) => [k, 1 / keys.length]));
const norm = (m) => { const s = Object.values(m).reduce((a, b) => a + b, 0) || 1; return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v / s])); };
function eraPrior(era) {
  if (!era?.length || era.includes("mix")) return even(DECADES);
  const want = new Set(era.flatMap((e) => ({ classic: ["pre80", "80s", "90s"], "2000s": ["00s", "10s"], recent: ["20s"] }[e] || [])));
  // what they said gets most of the weight; the rest keeps a small share so nothing is ruled out
  return norm(Object.fromEntries(DECADES.map((d) => [d, want.has(d) ? 1 : 0.15])));
}
export const isPositive = (s) => s.status === "want" || s.status === "maybe" || (s.status === "watched" && s.liked === true);

// one person's target: up to 70% learned from their positive swipes (fully after ~15 of them), the rest from the prior
export function personTarget(positives, prefs = {}, media = "movie") {
  const genres = MAIN_GENRES[media] || MAIN_GENRES.movie;
  const never = new Set((prefs.never || []).flatMap((k) => NEVER_GENRES[k] || []));
  const okLangs = prefs.langs?.length && !prefs.langs.includes("any") ? prefs.langs : null;
  const priors = {
    decade: eraPrior(prefs.era),
    fame: even(FAMES),
    length: prefs.length?.[0] === "90" ? norm({ short: 1, mid: 0.4, long: 0.1 }) : prefs.length?.[0] === "120" ? norm({ short: 1, mid: 1, long: 0.15 }) : even(LENGTHS),
    lang: okLangs ? norm(Object.fromEntries(LANGS.map((l) => [l, l === "other" ? (okLangs.some((x) => x !== "en" && x !== "hi") ? 1 : 0) : okLangs.includes(l) ? 1 : 0]))) : norm({ en: 1, hi: 0.5, other: 0.3 }),
    genre: norm(Object.fromEntries(genres.map((g) => [g, never.has(g) ? 0 : 1]))),
  };
  const learned = {}, n = positives.length;
  for (const t of positives) for (const [a, m] of Object.entries(bucketsOf(t))) for (const [k, v] of Object.entries(m)) (learned[a] ||= {})[k] = (learned[a]?.[k] || 0) + v;
  const w = 0.7 * Math.min(1, n / 15);
  const out = {};
  for (const [a, prior] of Object.entries(priors)) {
    const l = learned[a] ? norm(learned[a]) : prior;
    const keys = new Set([...Object.keys(prior), ...Object.keys(l)]);
    out[a] = norm(Object.fromEntries([...keys].map((k) => [k, (prior[k] || 0) === 0 && a !== "decade" ? 0 : w * (l[k] || 0) + (1 - w) * (prior[k] || 0)])));
  }
  return out;
}
// the room's target: everyone's targets averaged (so two different tastes both stay in the deck)
export function roomTarget(people) {
  const out = {};
  for (const t of people) for (const [a, m] of Object.entries(t)) for (const [k, v] of Object.entries(m)) (out[a] ||= {})[k] = (out[a]?.[k] || 0) + v / people.length;
  return out;
}

// ---------- current mix & distance ----------
export function mixOf(titles) {
  const out = {};
  for (const t of titles) for (const [a, m] of Object.entries(bucketsOf(t))) for (const [k, v] of Object.entries(m)) (out[a] ||= {})[k] = (out[a]?.[k] || 0) + v;
  for (const a in out) out[a] = norm(out[a]);
  return out;
}
// Kullback–Leibler divergence of the list's mix q from the target p, smoothed as in Steck (α = 0.01)
export function kl(p, q) {
  let s = 0;
  for (const [k, pk] of Object.entries(p)) if (pk > 0) s += pk * Math.log(pk / (0.99 * (q?.[k] || 0) + 0.01 * pk));
  return s;
}
export const totalKL = (target, mix) => Object.keys(target).reduce((s, a) => s + kl(target[a], mix[a] || {}), 0);

// Greedy calibrated re-ranking: repeatedly add the candidate that best trades relevance against closeness to the target mix.
// `base` = titles already queued (they count towards the mix). λ = 0.5 as in the paper's middle setting.
export function calibratedPick(cands, target, n, base = [], rel = (c) => c.rel ?? 0, lambda = 0.5) {
  const chosen = [], pool = [...cands];
  while (chosen.length < n && pool.length) {
    let best = -Infinity, bi = 0;
    for (let i = 0; i < pool.length; i++) {
      const score = (1 - lambda) * rel(pool[i]) - lambda * totalKL(target, mixOf([...base, ...chosen, pool[i]]));
      if (score > best) { best = score; bi = i; }
    }
    chosen.push(pool.splice(bi, 1)[0]);
  }
  return chosen;
}

// sample a bucket in proportion to target × how under-represented it is (gaps get filled first)
export function sampleBucket(target, current, rand = Math.random) {
  const w = Object.entries(target).map(([k, p]) => [k, p * Math.max(0.2, 1 + 3 * (p - (current?.[k] || 0)))]).filter(([, x]) => x > 0);
  let r = rand() * w.reduce((s, [, x]) => s + x, 0);
  for (const [k, x] of w) if ((r -= x) <= 0) return k;
  return w[w.length - 1]?.[0];
}

// client-side ordering nudge: + for cards that fill a gap in what you've recently been shown, − for overflow. Capped ±0.3.
export function balanceBonus(t, target, recentMix) {
  let s = 0;
  for (const [a, m] of Object.entries(bucketsOf(t))) for (const [k, v] of Object.entries(m)) s += v * ((target[a]?.[k] || 0) - (recentMix[a]?.[k] || 0));
  return Math.max(-0.3, Math.min(0.3, s * 0.6));
}
