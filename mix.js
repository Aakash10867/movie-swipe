// Movie Swipe "mix": calibrated recommendations (Steck, "Calibrated Recommendations", Netflix, RecSys 2018).
// The deck's mix of genres, tones, formats, decades, regions, lengths and fame should mirror what the room enjoys —
// learned slowly from positive swipes, starting from an even spread (or the era people said they like).
// Plain maths, shared by the deck edge function (server) and the app (client). No AI involved.

export const DECADES = ["pre80", "80s", "90s", "00s", "10s", "20s"];
export const FAMES = ["blockbuster", "known", "gem"];
export const LENGTHS = ["short", "mid", "long"];
// language is mixed by region, not as one "other" bucket: Japanese and Korean films are a different kind of variety from French ones
export const REGIONS = ["en", "hi", "indian", "eastasia", "europe", "world"];
export const REGION_LANGS = {
  en: ["en"], hi: ["hi"], indian: ["ta", "te", "ml", "kn", "bn", "mr", "pa"], eastasia: ["ja", "ko", "zh", "cn", "th"],
  europe: ["fr", "es", "it", "de", "da", "sv", "no", "pl", "pt", "nl", "tr"], world: ["fa", "ar", "he", "id", "tl", "pt"],
};
export const FORMATS = ["live", "animated", "doc"];
// tone from genres (a title can be part light, part tense) — so two dark thrillers don't follow two more
export const TONE_OF = {
  Comedy: "light", Romance: "light", Family: "light", Music: "light", Animation: "light", Kids: "light",
  Thriller: "tense", Crime: "tense", Mystery: "tense", Horror: "tense", Action: "tense", "Action & Adventure": "tense",
  Drama: "heavy", History: "heavy", War: "heavy", "War & Politics": "heavy", Documentary: "heavy",
  "Science Fiction": "wonder", Fantasy: "wonder", Adventure: "wonder", "Sci-Fi & Fantasy": "wonder",
};
export const TONES = ["light", "tense", "heavy", "wonder"];
// themes the explore slot rotates through (TMDB keyword names) — real variety lives below genre level
export const THEMES = ["heist", "time travel", "coming of age", "courtroom", "survival", "road trip", "biography", "sports",
  "whodunit", "dystopia", "small town", "revenge", "space", "con artist", "time loop", "spy", "martial arts", "satire",
  "parallel world", "underdog", "friendship", "workplace", "based on true story", "cooking", "musician", "anthology"];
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
export function regionOf(t) {
  const l = t.original_language; if (!l) return null;
  for (const r of REGIONS) if (REGION_LANGS[r].includes(l)) return r;
  return "world";
}
export const formatOf = (t) => (t.genres || []).includes("Documentary") ? "doc" : (t.genres || []).includes("Animation") ? "animated" : "live";

// ---------- the bar: the further a title is from home (old, or not English/Hindi), the more acclaimed it must be ----------
// The Godfather (9.0, 20k votes) and Spirited Away (8.5, 17k) pass; an average 1974 drama or so-so foreign film doesn't.
// `skip` lifts parts of the bar for a category that asks for them ("Old classics" → old: true, "K-dramas" → foreign: true)
export function barFor(year, region, skip = {}) {
  let rating = 0, votes = 0;
  if (skip.old) year = null;
  if (skip.foreign) region = null;
  if (year && year < 1980) { rating = 8.0; votes = 3000; }
  else if (year && year < 2000) { rating = 7.6; votes = 2000; }
  else if (year && year < 2010) { rating = 6.8; votes = 500; }
  if (region === "indian") { rating = Math.max(rating, 7.0); votes = Math.max(votes, 100); }
  else if (region && region !== "en" && region !== "hi") { rating = Math.max(rating, 7.2); votes = Math.max(votes, 300); }
  return { rating, votes };
}
export function passesBar(t, skip = {}) {
  const b = barFor(t.year, regionOf(t), skip);
  if (!b.rating) return true;
  // brand-new foreign releases haven't had time to collect votes: judge them on rating with a small floor
  const fresh = t.year && t.year >= new Date().getFullYear() - 1;
  return (t.rating ?? 0) >= b.rating && (t.votes ?? 0) >= (fresh ? Math.min(b.votes, 60) : b.votes);
}
// does a category's own name ask for old or foreign titles? then that part of the bar doesn't apply inside it
const OLD_WORDS = /\b(classic|classics|old|older|retro|vintage|golden age|noir|black and white|b&w|[1-9]0s|19\d\d|nostalgi\w*)\b/i;
const FOREIGN_WORDS = /\b(anime|k-?drama|korean|japanese|chinese|cantonese|thai|french|spanish|italian|german|turkish|european|world cinema|foreign|international|subtitled|tamil|telugu|malayalam|kannada|bengali|marathi|punjabi|south indian|tollywood|kollywood|mollywood|bollywood|regional|asian)\b/i;
export const barSkipFor = (label) => ({ old: OLD_WORDS.test(label || ""), foreign: FOREIGN_WORDS.test(label || "") });
export const decadeBounds = (d) => ({ pre80: 1979, "80s": 1989, "90s": 1999, "00s": 2009, "10s": 2019, "20s": 2099 }[d]);

// a title's share in each attribute: one bucket gets 1, genres share 1 between them
export function bucketsOf(t) {
  const out = {};
  const d = decadeOf(t.year); if (d) out.decade = { [d]: 1 };
  const f = fameOf(t.votes, t.rating); if (f) out.fame = { [f]: 1 };
  const l = lengthOf(t); if (l) out.length = { [l]: 1 };
  const g = regionOf(t); if (g) out.region = { [g]: 1 };
  out.format = { [formatOf(t)]: 1 };
  const tones = (t.genres || []).map((x) => TONE_OF[x]).filter(Boolean);
  if (tones.length) { out.tone = {}; for (const x of tones) out.tone[x] = (out.tone[x] || 0) + 1 / tones.length; }
  const gs = (t.genres || []).filter((x) => (MAIN_GENRES[t.media_type] || MAIN_GENRES.movie).includes(x));
  if (gs.length) out.genre = Object.fromEntries(gs.map((x) => [x, 1 / gs.length]));
  return out;
}

// ---------- target mix ----------
const even = (keys) => Object.fromEntries(keys.map((k) => [k, 1 / keys.length]));
const norm = (m) => { const s = Object.values(m).reduce((a, b) => a + b, 0) || 1; return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v / s])); };
// default era mix leans recent: most nights people want something from the last 15 years; old films come in through the bar
const RECENT_PRIOR = { pre80: 0.04, "80s": 0.04, "90s": 0.08, "00s": 0.16, "10s": 0.32, "20s": 0.36 };
function eraPrior(era) {
  if (!era?.length) return { ...RECENT_PRIOR };
  if (era.includes("mix")) return norm(Object.fromEntries(DECADES.map((d) => [d, RECENT_PRIOR[d] + 1 / DECADES.length])));
  const want = new Set(era.flatMap((e) => ({ classic: ["pre80", "80s", "90s"], "2000s": ["00s", "10s"], recent: ["20s"] }[e] || [])));
  // what they said gets most of the weight; the rest keeps a small share so nothing is ruled out
  return norm(Object.fromEntries(DECADES.map((d) => [d, want.has(d) ? 1 : 0.15])));
}
export const isPositive = (s) => s.status === "want" || s.status === "maybe" || (s.status === "watched" && s.liked === true);

// One person's target. Learning is exposure-corrected (like-RATE per bucket, not share of likes):
// liking The Godfather out of six old films shown is a 1-in-6 rate, not "loves the 70s".
// target = prior × lift, lift = smoothed like-rate in the bucket ÷ overall like-rate, clamped 0.3–3.
// Up to 70% learned (fully after ~15 positives), the rest stays the prior. `shown` = every title they swiped.
export function personTarget(positives, prefs = {}, media = "movie", shown = null) {
  const genres = MAIN_GENRES[media] || MAIN_GENRES.movie;
  const never = new Set((prefs.never || []).flatMap((k) => NEVER_GENRES[k] || []));
  const okLangs = prefs.langs?.length && !prefs.langs.includes("any") ? prefs.langs : null;
  const regionPrior = { en: 0.45, hi: 0.25, indian: 0.08, eastasia: 0.1, europe: 0.08, world: 0.04 };
  const priors = {
    decade: eraPrior(prefs.era),
    fame: even(FAMES),
    length: prefs.length?.[0] === "90" ? norm({ short: 1, mid: 0.4, long: 0.1 }) : prefs.length?.[0] === "120" ? norm({ short: 1, mid: 1, long: 0.15 }) : even(LENGTHS),
    region: norm(Object.fromEntries(REGIONS.map((r) => [r, !okLangs || REGION_LANGS[r].some((l) => okLangs.includes(l)) ? regionPrior[r] : 0]))),
    format: media === "tv" ? norm({ live: 0.88, animated: 0.08, doc: 0.04 }) : norm({ live: 0.85, animated: 0.1, doc: 0.05 }),
    tone: even(TONES),
    genre: norm(Object.fromEntries(genres.map((g) => [g, never.has(g) ? 0 : 1]))),
  };
  const n = positives.length, w = 0.7 * Math.min(1, n / 15);
  const pos = {}, cnt = {};
  const add = (into, t) => { for (const [a, m] of Object.entries(bucketsOf(t))) for (const [k, v] of Object.entries(m)) ((into[a] ||= {})[k] = (into[a][k] || 0) + v); };
  for (const t of positives) add(pos, t);
  const base = shown?.length ? shown : null;
  if (base) for (const t of base) add(cnt, t);
  const p0 = base ? Math.max(0.05, n / base.length) : 0;
  const out = {};
  for (const [a, prior] of Object.entries(priors)) {
    let l;
    if (!pos[a]) l = prior;
    else if (base) l = norm(Object.fromEntries(Object.keys(prior).map((k) => {
      const rate = ((pos[a][k] || 0) + 2 * p0) / ((cnt[a]?.[k] || 0) + 2);
      return [k, (prior[k] || 0) * Math.max(0.3, Math.min(3, rate / p0))];
    })));
    else l = norm(pos[a]); // older callers without `shown`: plain share of likes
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

// ---------- sequencing (client) ----------
// Soft rules on the next ~40 cards: no two in a row with the same main genre or the same main tone,
// and the same director at most once in any 12 cards. A clash swaps in the nearest card (within 8) that fits.
export const mainTone = (t) => { const m = bucketsOf(t).tone; return m ? Object.entries(m).sort((a, b) => b[1] - a[1])[0][0] : null; };
export function spread(deck, limit = 40) {
  const clash = (t, i) => {
    const p = deck[i - 1]; if (!p) return false;
    if (t.genres?.[0] && t.genres[0] === p.genres?.[0]) return true;
    const a = mainTone(t); if (a && a === mainTone(p)) return true;
    const ds = t.directors || [];
    return ds.length > 0 && deck.slice(Math.max(0, i - 12), i).some((x) => (x.directors || []).some((d) => ds.includes(d)));
  };
  for (let i = 1; i < Math.min(deck.length, limit); i++) {
    if (!clash(deck[i], i)) continue;
    const j = deck.findIndex((t, k) => k > i && k < i + 8 && !clash(t, i));
    if (j > 0) [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
