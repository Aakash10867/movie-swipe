// Usher's wall (Movie Swipe). Pure code (no DOM, no network), shared by the app and tested with node.
//
// Philosophy, as the owner set it:
//   Dec 14 2026: start with a big set, show them all, ask questions; watching the set settle is satisfying.
//   Dec 15 2026: the questions are written for THIS wish and THIS person (the picker writes them, tags every title with
//     its answer, and writes deeper ones ahead for each possible answer), never a fixed list.
//   Dec 15 2026 (later): "it still jumped to conclusions, which feels forceful. A question doesn't need to cut movies.
//     Any number of questions is fine if the user gets what they're looking for. Movies can be added after finding out more."
// So nothing is ever cut. Every title on the wall has a score; each answer moves titles forward or back:
//   - a title whose story fits the chosen answer moves up; one that clearly goes the other way moves back
//   - a title the picker can't place stays where it is (unknown is not a no)
//   - something said in their own words moves the titles the picker says fit up, and the ones that clearly clash back
//   - "Doesn't matter" moves nothing; only "not this one" (reject) takes a title off
//   - Movie Night: a title moves back only when NOBODY chose its answer (answers from everyone's phones add up)
// "Up front" = the titles that go against the fewest answers; the rest stay on the wall, dimmed, and come forward again
// if later answers favour them. New titles that fit what was learned can join at any time (addTitles).
// Questions: the one that best tells apart the titles up front right now (what's still unclear), any number of them.
// It never ends by itself: when three titles clearly lead, it OFFERS them ("These look good" / "Keep going"); when no
// written question helps, it asks an open one ("what else matters?") while the picker writes more.

export const START = 24;      // owner, Dec 15 2026: a smaller wall that loads fast (was 100); answers can add more
export const ADD_BELOW = 8;   // fewer than this up front after an answer: look for a few more that fit
export const ADD_N = 3;       // how many join at a time
export const CAP = 40;        // the wall never grows past this
export const FLOOR = 4;       // fewer than this up front: offer instead of asking
export const DONE_AT = 4;     // the end shows 4: the best 3 + a surprise
const HIT = 0.35, MISS = 0.6, CLASH = 0.6;
const LEAD_GAP = 0.45;        // the top 3 "clearly lead" when the 4th is this far behind (or only 3 are up front)

export class Funnel {
  /** titles: light rows (id, genres, year, runtime, original_language, votes, media_type); score: id -> number (higher = better). */
  constructor(titles, { score = new Map(), media = "movie", limits = () => true, story = [] } = {}) {
    this.titles = new Map(); this.order = []; this.joined = new Map();
    this.score = score; this.media = media; this.limits = limits;
    this.steps = []; this.qid = 0; this.done = false; this.offeredAt = -1;
    this.extra = {}; this.nx = 0;
    this.addTitles(titles);
    this.addQuestions(story);
  }
  get startCount() { return this.order.length; }

  /** More titles on the wall (the first fill, or new fits found after an answer). They join with no answers against them. */
  addTitles(rows = [], score = null) {
    const added = [];
    for (const t of rows || []) {
      if (!t?.id || this.titles.has(t.id)) continue;
      this.titles.set(t.id, t); this.order.push(t.id); added.push(t.id);
      if (score && score.has?.(t.id)) this.score.set(t.id, score.get(t.id));
      this.joined.set(t.id, this.signals());
    }
    return added;
  }
  /** Titles that joined since the last answer (shown as "New"). */
  fresh() { const n = this.signals(); return [...this.joined].filter(([, at]) => at === n && n > 0).map(([id]) => id); }

  /** More written questions (the ones made up front, or deeper ones after an answer). Same words twice are skipped.
   *  tags: Map(id -> [answer indexes]); a Map passed in is used as is, so tags added later (new titles) count too. */
  addQuestions(list = [], { lead = 0 } = {}) {
    const have = new Set(Object.values(this.extra).map((q) => q.question.toLowerCase()));
    let n = 0;
    for (const s of list || []) {
      if (!s || !s.question || (s.answers || []).length < 2 || have.has(String(s.question).toLowerCase())) continue;
      const tags = s.tags instanceof Map ? s.tags : new Map(Object.entries(s.tags || {}));
      const key = "w" + this.nx++;
      this.extra[key] = { question: s.question, answers: s.answers, tags, level: Number(s.level) || 2, lead, source: s.source || "wish" };
      have.add(String(s.question).toLowerCase()); n++;
    }
    return n;
  }
  /** How many things they've told us (answers other than "doesn't matter", and their own words). */
  signals() { return this.steps.filter((s) => (s.kind === "q" && !s.offer && !s.open && s.chosen?.size && !s.chosen.has("*")) || s.kind === "keep").length; }

  /** Everything in play, scored: { front: ids best first, back: ids best first, sc: id -> score, miss: id -> count }. */
  rank() {
    const rejected = new Set(this.steps.filter((s) => s.kind === "reject").map((s) => s.id));
    const ids = this.order.filter((id) => !rejected.has(id) && this.limits(this.titles.get(id)));
    const sc = new Map(ids.map((id) => [id, this.score.get(id) || 0])), miss = new Map(ids.map((id) => [id, 0]));
    for (const s of this.steps) {
      if (s.kind === "q" && s.tags && s.chosen?.size && !s.chosen.has("*")) {
        const want = new Set([...s.chosen].map((l) => s.answers.indexOf(l)).filter((j) => j >= 0));
        for (const id of ids) {
          const a = s.tags.get(id); if (!a || !a.length) continue;
          if (a.some((j) => want.has(j))) sc.set(id, sc.get(id) + HIT);
          else { sc.set(id, sc.get(id) - MISS); miss.set(id, miss.get(id) + 1); }
        }
      } else if (s.kind === "keep") {
        (s.rank || []).forEach((id, i, all) => { if (sc.has(id)) sc.set(id, sc.get(id) + 0.8 * (1 - i / Math.max(1, all.length))); });
        for (const id of s.against || []) if (sc.has(id)) { sc.set(id, sc.get(id) - CLASH); miss.set(id, miss.get(id) + 1); }
      }
    }
    const least = ids.length ? Math.min(...ids.map((id) => miss.get(id))) : 0;
    const by = (a, b) => sc.get(b) - sc.get(a) || ids.indexOf(a) - ids.indexOf(b);
    const front = ids.filter((id) => miss.get(id) === least).sort(by), back = ids.filter((id) => miss.get(id) > least).sort(by);
    return { front, back, sc, miss };
  }
  /** The titles up front, best first (what "left" means now). */
  alive() { return this.rank().front; }
  /** Everything on the wall in order: up front first, then the rest. */
  all() { const r = this.rank(); return [...r.front, ...r.back]; }

  /** What would be up front if the open question were answered with `label` (to write the next question ahead). */
  preview(label) {
    const s = this.open(); if (!s || s.offer || s.open) return this.alive();
    const had = s.chosen; s.chosen = new Set([label]);
    try { return this.alive(); } finally { s.chosen = had; }
  }

  /** The open question, if any. */
  open() { return this.steps.find((s) => s.kind === "q" && !s.closed) || null; }

  /** Do the top 3 clearly lead? */
  leading() {
    const { front, sc } = this.rank();
    if (front.length <= 3) return front.length > 0;
    return sc.get(front[2]) - sc.get(front[3]) >= LEAD_GAP;
  }

  /** The next thing to ask. An offer when the top 3 clearly lead (after at least 2 things said, and not again until 2 more);
   *  otherwise the written question that best tells apart what's up front; otherwise an open question. */
  nextQuestion() {
    if (this.done) return null;
    const pending = this.open(); if (pending) return pending;
    const n = this.signals(), { front } = this.rank();
    if (n >= 2 && n >= this.offeredAt + 2 && (front.length < FLOOR || this.leading())) {
      this.offeredAt = n;
      const step = { kind: "q", id: ++this.qid, facet: "offer", offer: true, source: "offer", question: "These 3 look closest. Happy with them, or keep going?",
        answers: ["These look good", "Keep going"], options: [{ label: "These look good" }, { label: "Keep going" }] };
      this.steps.push(step); return step;
    }
    const best = this.bestWritten(front);
    if (best) {
      const f = this.extra[best.key];
      const step = { kind: "q", id: ++this.qid, facet: best.key, question: f.question, answers: f.answers, tags: f.tags, source: f.source,
        options: f.answers.map((label, j) => ({ label, n: best.counts[j] })) };
      this.steps.push(step); return step;
    }
    const step = { kind: "q", id: ++this.qid, facet: "open" + this.qid, open: true, source: "open", question: "What else matters to you in this one?", answers: [], options: [] };
    this.steps.push(step); return step;
  }
  /** Among the written questions not asked yet: the one whose answers split the titles up front most evenly. Looks at the
   *  top of the front when it's big (that's where the choice is). Null when none tells them apart. */
  bestWritten(front = this.alive()) {
    const asked = new Set(this.steps.filter((s) => s.kind === "q").map((s) => s.facet));
    const top = front.slice(0, Math.max(12, Math.min(front.length, 40))), N = top.length;
    if (N < 2) return null;
    let best = null;
    for (const [key, f] of Object.entries(this.extra)) {
      if (asked.has(key)) continue;
      const counts = f.answers.map(() => 0); let tagged = 0;
      for (const id of top) { const a = f.tags.get(id); if (!a || !a.length) continue; tagged++; for (const j of a) if (counts[j] != null) counts[j]++; }
      if (tagged < Math.max(2, N * 0.4)) continue;                               // the picker couldn't place most of them
      const used = counts.filter((c) => c > 0).length; if (used < 2) continue;   // every answer the same: tells nothing apart
      const shares = counts.map((c) => c / tagged);
      if (Math.max(...shares) > 0.85) continue;
      const even = shares.reduce((a, x) => a + Math.abs(x - 1 / used) * (x > 0 ? 1 : 0), 0) / used;
      const broad = N > 30 ? 0.04 * (f.level - 1) : 0;
      const cost = even + broad + (1 - tagged / N) * 0.3 - f.lead;
      if (!best || cost < best.cost) best = { key, cost, counts };
    }
    return best;
  }

  /** Someone answered the open question (or question `qid`). `label` is one of its answers, or "*" for "Doesn't matter".
   *  More answers to the same question add up (Movie Night). A guest's answer (close = false) leaves it open for the host. */
  answer(label, qid = null, close = true) {
    const s = qid ? this.steps.find((x) => x.id === qid) : this.open() || [...this.steps].reverse().find((x) => x.kind === "q");
    if (!s || s.open) return null;
    const hit = label === "*" ? "*" : matchOption(s.options, label);
    if (!hit) return null;
    s.chosen = s.chosen || new Set(); s.chosen.add(hit); if (close) s.closed = true;
    return { step: s, label: hit };
  }
  /** Close the open question without an answer (they said something else instead). */
  skipOpen() { const s = this.open(); if (s) s.closed = true; }

  /** Their own words: the picker's fits move up (best first), the ones that clearly clash move back. Nothing is removed. */
  keep(ids, rank = ids, against = []) { this.steps.push({ kind: "keep", ids: new Set(ids), rank, against }); }
  reject(id) { this.steps.push({ kind: "reject", id }); }

  /** The answers so far, in words (for the voice model, the picker and the final cards). */
  answers() {
    return this.steps.filter((s) => s.kind === "q" && !s.offer && !s.open && s.chosen?.size && !s.chosen.has("*")).map((s) => `${s.question} → ${[...s.chosen].join(" or ")}`);
  }

  /** The end, only when they say so: the best 3 + the 4th as a surprise (from the back if only 3 are up front). */
  finish(n = 3) {
    this.done = true; this.skipOpen();
    const { front, back } = this.rank(), all = [...front, ...back];
    const picks = all.slice(0, n), surprise = all[n] || null;
    return { picks, surprise, surpriseCut: !!surprise && !front.includes(surprise) };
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
