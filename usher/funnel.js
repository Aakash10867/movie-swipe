// Usher's funnel (Movie Swipe). Pure code (no DOM, no network), shared by the app and tested with node.
//
// Philosophy (owner, Dec 14 2026: "start with a big set of options, show them all, ask questions and shorten the set; the
// decreasing set is very satisfying"): the set lives on the phone, so every answer cuts it AT ONCE — no model to wait for.
// The code picks the question that splits what's left best (the Akinator / Guess Who idea) and offers only answers that
// still have titles behind them; the voice model just says the question in its own words. Rules:
//   - never fewer than 3 left: an answer that would leave fewer is kept as a preference (those titles move up) instead of a cut
//   - Movie Night: a title is cut only when NOBODY chose its answer (answers from everyone's phones are added together)
//   - "Doesn't matter" cuts nothing; a free-form wish ("like Prisoners") cuts to the titles the picker says fit
//   - done when 6 or fewer are left (or no useful question remains, or they say "just pick"): the best 3 + one surprise
//   - story questions (Dec 15 2026): for a wish about the story ("people who keep doing right through hard times"), the picker
//     writes 2-3 questions about the stories on this wall and tags each title with its answers, so a tap still cuts at once.
//     They go before the fixed ones; a title with no tag for a question stays whatever is picked (unknown is not a no).

export const START = 100;     // owner, Dec 14 2026: 100 posters, 3 columns, scroll
export const FLOOR = 3;
export const DONE_AT = 6;

// genre names from TMDB (films and series both)
const G = (...g) => (t) => (t.genres || []).some((x) => g.includes(x));
const MOODS = [
  ["Make us laugh", G("Comedy", "Animation", "Family", "Kids")],
  ["Edge of the seat", G("Thriller", "Crime", "Mystery", "Horror", "Action", "Action & Adventure", "War & Politics")],
  ["Something moving", G("Drama", "Romance", "Music", "History", "War", "Documentary")],
  ["Big adventure", G("Adventure", "Science Fiction", "Fantasy", "Sci-Fi & Fantasy", "Western")],
];
const LANG = { en: "English", hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", ko: "Korean", ja: "Japanese", fr: "French", es: "Spanish" };

const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const round5 = (y) => Math.round(y / 5) * 5;
const hm = (m) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;

/** The questions the funnel can ask. Each builds its answers from the titles still in play, so every answer has titles behind it. */
export const FACETS = {
  mood: { question: "What mood are we in?", lead: 0.15, build: () => MOODS.map(([label, test]) => ({ label, test })) },
  era: { question: "Older or newer?", build: (ts) => {
    const ys = ts.map((t) => t.year).filter(Boolean); if (ys.length < 6) return [];
    let a = round5(quantile(ys, 1 / 3)), b = round5(quantile(ys, 2 / 3)); if (b <= a) b = a + 5;
    return [{ label: `Before ${a}`, test: (t) => (t.year || 0) < a }, { label: `${a} to ${b - 1}`, test: (t) => t.year >= a && t.year < b },
      { label: `${b} or newer`, test: (t) => (t.year || 0) >= b }];
  } },
  length: { question: "How long a film?", films: true, build: (ts) => {
    const rs = ts.map((t) => t.runtime).filter((r) => r > 40); if (rs.length < 6) return [];
    const a = Math.round(quantile(rs, 1 / 3) / 5) * 5, b = Math.max(a + 10, Math.round(quantile(rs, 2 / 3) / 5) * 5);
    return [{ label: `Under ${hm(a)}`, test: (t) => t.runtime && t.runtime < a }, { label: `${hm(a)} to ${hm(b)}`, test: (t) => t.runtime >= a && t.runtime <= b },
      { label: `Over ${hm(b)}`, test: (t) => t.runtime > b }];
  } },
  lang: { question: "Which language?", build: (ts) => {
    const n = {}; for (const t of ts) n[t.original_language] = (n[t.original_language] || 0) + 1;
    const big = Object.keys(n).filter((l) => LANG[l] && n[l] >= Math.max(2, ts.length * 0.12)).sort((a, b) => n[b] - n[a]).slice(0, 3);
    if (!big.length) return [];
    return [...big.map((l) => ({ label: LANG[l], test: (t) => t.original_language === l })), { label: "Other languages", test: (t) => !big.includes(t.original_language) }];
  } },
  fame: { question: "A famous one or a hidden gem?", build: (ts) => {
    const vs = ts.map((t) => t.votes || 0); if (vs.length < 6) return [];
    const m = quantile(vs, 0.5);
    return [{ label: "A famous one", test: (t) => (t.votes || 0) >= m }, { label: "A hidden gem", test: (t) => (t.votes || 0) < m }];
  } },
};
const ORDER = ["mood", "era", "length", "lang", "fame"];

export class Funnel {
  /** titles: light rows (id, genres, year, runtime, original_language, votes, media_type); score: id -> number (higher = better for them). */
  constructor(titles, { score = new Map(), media = "movie", limits = () => true, story = [] } = {}) {
    this.titles = new Map(titles.map((t) => [t.id, t]));
    // story: [{ question, answers: [labels], tags: Map(id -> [answer indexes]) }] from the picker; built like FACETS
    this.extra = {};
    story.filter((s) => s && s.question && (s.answers || []).length >= 2).slice(0, 3).forEach((s, k) => {
      const tags = s.tags instanceof Map ? s.tags : new Map(Object.entries(s.tags || {}));
      this.extra["story" + k] = { question: s.question, lead: 0.3, build: () => s.answers.map((label, j) => ({ label,
        test: (t) => { const a = tags.get(t.id); return !a || !a.length || a.includes(j); } })) };
    });
    this.order = titles.map((t) => t.id);
    this.score = score; this.media = media; this.limits = limits;
    this.steps = []; this.qid = 0; this.done = false;
  }
  get startCount() { return this.order.length; }

  /** Recomputes what's left from every step, in order (so an answer added later — a Movie Night guest's — can bring titles back). */
  alive() {
    const boost = new Map();
    let cur = this.order.filter((id) => this.limits(this.titles.get(id)));
    for (const s of this.steps) {
      s.soft = false;
      if (s.kind === "reject") { cur = cur.filter((id) => id !== s.id); continue; }
      let keep;
      if (s.kind === "keep") keep = (id) => s.ids.has(id);
      else if (s.kind === "q") {
        if (!s.chosen || !s.chosen.size || s.chosen.has("*")) continue;          // unanswered or "Doesn't matter": no cut
        const tests = s.options.filter((o) => s.chosen.has(o.label)).map((o) => o.test);
        keep = (id) => tests.some((f) => f(this.titles.get(id)));
      } else continue;
      const next = cur.filter(keep);
      if (next.length >= FLOOR) cur = next;
      else { s.soft = true; for (const id of next) boost.set(id, (boost.get(id) || 0) + 1); }
      if (s.kind === "keep" && s.rank) s.rank.forEach((id, i) => boost.set(id, (boost.get(id) || 0) + 0.5 * (1 - i / s.rank.length)));
    }
    const sc = (id) => (this.score.get(id) || 0) + (boost.get(id) || 0);
    return cur.map((id, i) => ({ id, i })).sort((a, b) => sc(b.id) - sc(a.id) || a.i - b.i).map((x) => x.id);
  }

  /** The open question, if any. */
  open() { return this.steps.find((s) => s.kind === "q" && !s.closed) || null; }

  /** Picks the question that leaves the fewest titles on average, among those not asked yet. Null when none helps. */
  nextQuestion() {
    if (this.done) return null;
    const pending = this.open(); if (pending) return pending;
    const ids = this.alive();
    if (ids.length <= DONE_AT) return null;
    const ts = ids.map((id) => this.titles.get(id));
    const asked = new Set(this.steps.filter((s) => s.kind === "q").map((s) => s.facet));
    let best = null;
    const facet = (key) => this.extra[key] || FACETS[key];
    const extras = Object.keys(this.extra);
    for (const key of [...extras, ...ORDER]) {
      if (best && extras.includes(best.key) && !extras.includes(key)) break;   // a story question that splits at all goes first
      const f = facet(key);
      if (asked.has(key) || (f.films && this.media !== "movie")) continue;
      const min = Math.max(FLOOR, Math.ceil(ts.length * 0.08));   // every answer offered really leaves at least 3
      const opts = f.build(ts).map((o) => ({ ...o, n: ts.filter(o.test).length })).filter((o) => o.n >= min && o.n < ts.length);
      if (opts.length < 2) continue;
      const expected = opts.reduce((a, o) => a + o.n, 0) / opts.length / ts.length;   // share left if one answer is picked at random
      if (expected > 0.75) continue;
      const cost = expected - (f.lead || 0);                                            // mood first when it splits at all well: it's the fun one
      if (!best || cost < best.cost - 0.02) best = { key, opts, expected, cost };
    }
    if (!best) return null;
    const step = { kind: "q", id: ++this.qid, facet: best.key, question: facet(best.key).question, options: best.opts.map(({ label, test, n }) => ({ label, test, n })) };
    this.steps.push(step);
    return step;
  }

  /** Someone answered the open question (or question `qid`). `label` is one of its answers, or "*" for "Doesn't matter".
   *  More answers to the same question add up (Movie Night): a title stays when any of them fits it. A guest's answer
   *  (close = false) cuts at once but leaves the question open for the person talking to Usher. */
  answer(label, qid = null, close = true) {
    const s = qid ? this.steps.find((x) => x.id === qid) : this.open() || [...this.steps].reverse().find((x) => x.kind === "q");
    if (!s) return null;
    const hit = label === "*" ? "*" : matchOption(s.options, label);
    if (!hit) return null;
    s.chosen = s.chosen || new Set(); s.chosen.add(hit); if (close) s.closed = true;
    return { step: s, label: hit };
  }
  /** Skip the open question without cutting (someone said something else instead). */
  skipOpen() { const s = this.open(); if (s) s.closed = true; }

  /** A free-form wish: keep the titles the picker said fit (best first). */
  keep(ids, rank = ids) { this.steps.push({ kind: "keep", ids: new Set(ids), rank }); }
  reject(id) { this.steps.push({ kind: "reject", id }); }

  /** The answers so far, in words (for the voice model and the final cards). */
  answers() {
    return this.steps.filter((s) => s.kind === "q" && s.chosen?.size && !s.chosen.has("*")).map((s) => [...s.chosen].join(" or ") + (s.soft ? " (preferred)" : ""));
  }

  /** The end: the best 3 still in play (topped up from the last cut if fewer) + one surprise from what was cut. */
  finish(n = 3) {
    this.done = true; this.skipOpen();
    const alive = this.alive(), rejected = new Set(this.steps.filter((s) => s.kind === "reject").map((s) => s.id));
    const cut = this.order.filter((id) => !alive.includes(id) && !rejected.has(id) && this.limits(this.titles.get(id)))
      .sort((a, b) => (this.score.get(b) || 0) - (this.score.get(a) || 0));
    const picks = alive.slice(0, n);
    while (picks.length < n && cut.length) picks.push(cut.shift());
    const surprise = cut.find((id) => !picks.includes(id)) || alive[n] || null;
    return { picks, surprise };
  }
  reopen() { this.done = false; }
}

/** "laugh" -> "Make us laugh", "the second one" is the voice model's job; this only forgives case and partial words. */
export function matchOption(options, said) {
  const s = String(said || "").toLowerCase().trim(); if (!s) return null;
  const exact = options.find((o) => o.label.toLowerCase() === s); if (exact) return exact.label;
  const part = options.filter((o) => o.label.toLowerCase().includes(s) || s.includes(o.label.toLowerCase()));
  return part.length === 1 ? part[0].label : null;
}

/** Picks the opening set: best for them first, with variety (no one genre takes more than ~30% of the wall). */
export function startSet(cands, scoreOf, n = START, rnd = Math.random) {
  const jit = cands.map((t) => ({ t, s: scoreOf(t) + 0.15 * -Math.log(-Math.log(Math.max(1e-9, rnd()))) * 0.5 })).sort((a, b) => b.s - a.s);
  const cap = Math.ceil(n * 0.3), per = {}, out = [], spill = [];
  for (const x of jit) {
    const g = (x.t.genres || [])[0] || "?";
    if ((per[g] || 0) >= cap) { spill.push(x.t); continue; }
    per[g] = (per[g] || 0) + 1; out.push(x.t);
    if (out.length >= n) break;
  }
  for (const t of spill) { if (out.length >= n) break; out.push(t); }
  return out;
}
