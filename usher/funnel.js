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
// written question helps, it waits (a "thinking" moment) while the picker writes more; the app then asks another kind of question with answers to tap (no open question, Dec 16 2026).

import * as FE from "./feel.js";

export const START = 24;      // owner, Dec 15 2026: a smaller wall that loads fast (was 100); answers can add more
export const ADD_BELOW = 8;   // fewer than this up front after an answer: look for a few more that fit
export const ADD_N = 3;       // how many join at a time
export const CAP = 40;        // the wall never grows past this
export const FLOOR = 4;       // fewer than this up front: offer instead of asking
export const DONE_AT = 4;     // the end shows 4: the best 3 + a surprise
const HIT = 0.35, MISS = 0.6, CLASH = 0.6;
const AFTER_PASS = 3;   // (Dec 15 2026, owner: the top 3 came back one answer after Keep going) answers before the next offer
const PASS = 0.5;             // "Keep going" on the offered 3: they move down this much, so the next offer isn't the same 3
const LEAD_GAP = 0.45;        // the top 3 "clearly lead" when the 4th is this far behind (or only 3 are up front)
// (Dec 19 2026, Usher × Feel) feeling is a soft target: the wish's feeling moves titles by up to this much, and feeling
// questions win only when story questions split the titles worse than this (they come in when story questions stop helping)
const FEEL_WISH = 0.5, FEEL_LEAD = -0.12, MAP_WHEN = 0.3;

export class Funnel {
  /** titles: light rows (id, genres, year, runtime, original_language, votes, media_type); score: id -> number (higher = better). */
  constructor(titles, { score = new Map(), media = "movie", limits = () => true, story = [], feel = new Map(), night = false, anchors = [], wishText = "" } = {}) {
    this.wishText = wishText;   // what they came for, so a second map isn't about something they already said
    this.anchors = anchors;   // films this person has seen and liked, shown beside a direction question's answers (never on movie night)
    this.titles = new Map(); this.order = []; this.joined = new Map();
    this.score = score; this.media = media; this.limits = limits;
    this.feel = feel; this.night = night; this.feelTarget = null;   // feel: id -> saved feel (a live Map: feels that arrive later count)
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
      // (Dec 16 2026, owner: "can't judge a movie I haven't seen") a question that names a title on the wall is skipped
      if (namesTitle(s, [...this.titles.values()].map((t) => t.title))) continue;
      const tags = s.tags instanceof Map ? s.tags : new Map(Object.entries(s.tags || {}));
      const key = "w" + this.nx++;
      this.extra[key] = { question: s.question, answers: s.answers, tags, level: Number(s.level) || 2, lead, source: s.source || "wish" };
      have.add(String(s.question).toLowerCase()); n++;
    }
    return n;
  }
  /** The feeling their wish asked for ({spot, want, avoid}, usher/feel.js): a soft nudge, never a limit. */
  setFeel(target) { this.feelTarget = target && (target.spot || target.want?.length || target.avoid?.length) ? target : null; }
  /** The map question, if it was asked (the first one: the opening map, and the only one rings are compared on). */
  mapStep() { return this.steps.find((s) => s.kind === "q" && s.map) || null; }
  mapsAsked() { return this.steps.filter((s) => s.kind === "q" && s.map).map((s) => FE.keyOf(s.m)); }
  /** (Dec 24 2026) the map they already answered (or skipped) while the films were loading: it counts as the first question. */
  placeMap(key, spot, start = null) {
    const step = this.pushMap(key);
    if (!spot) { step.chosen = new Set(["*"]); step.closed = true; return step; }
    this.answerSpot(step.id, spot, "me", true, start); return step;
  }
  /** Someone put their ring on the map (who: "me" or a person on movie night). More rings add up; close ends the question. */
  answerSpot(qid, spot, who = "me", close = true, start = null) {
    const s = this.steps.find((x) => x.id === qid && x.map);
    const on = (v) => (Array.isArray(v) && v.length >= 2 && v.slice(0, 2).every((x) => Number.isFinite(+x)) ? [Math.min(9, Math.max(1, +v[0])), Math.min(9, Math.max(1, +v[1]))] : null);
    const p = on(spot), st = on(start);
    if (!s || !p || p.some((v) => !Number.isFinite(v)) || (s.closed && s.chosen?.has("*"))) return null;
    s.starts = s.starts || new Map(); if (st) s.starts.set(who, st); else s.starts.delete(who);
    s.spots.set(who, p); s.chosen = new Set(["placed"]); if (close) s.closed = true;
    return { step: s, label: FE.mapWords(p, st, s.m) };
  }
  /** How many things they've told us (answers other than "doesn't matter", and their own words). */
  signals() { return this.steps.filter((s) => (s.kind === "q" && !s.offer && !s.open && !s.meet && s.chosen?.size && !s.chosen.has("*")) || s.kind === "keep" || s.kind === "lead").length; }

  /** Everything in play, scored: { front: ids best first, back: ids best first, sc: id -> score, miss: id -> count }. */
  rank() {
    const rejected = new Set(this.steps.filter((s) => s.kind === "reject").map((s) => s.id));
    const ids = this.order.filter((id) => !rejected.has(id) && this.limits(this.titles.get(id)));
    const sc = new Map(ids.map((id) => [id, this.score.get(id) || 0])), miss = new Map(ids.map((id) => [id, 0]));
    if (this.feelTarget) for (const id of ids) sc.set(id, sc.get(id) + FEEL_WISH * FE.fit(this.feel.get(id), this.feelTarget));
    for (const s of this.steps) {
      if (s.kind === "q" && s.map && s.spots?.size && !s.chosen?.has("*")) {   // the rings: closer moves up, outside every ring moves back
        for (const id of ids) {
          const f = this.feel.get(id), r = FE.ringScore(FE.pointOf(f, s.m), s.spots.values(), s.mode || "all");
          sc.set(id, sc.get(id) + r.add + FE.startScore(f, s.m, s.starts?.values())); if (r.miss) miss.set(id, miss.get(id) + 1);
        }
      } else if (s.kind === "q" && s.tags && s.chosen?.size && !s.chosen.has("*")) {
        const want = new Set([...s.chosen].map((l) => s.answers.indexOf(l)).filter((j) => j >= 0));
        for (const id of ids) {
          const a = s.tags.get(id); if (!a || !a.length) continue;
          if (a.some((j) => want.has(j))) sc.set(id, sc.get(id) + HIT);
          else { sc.set(id, sc.get(id) - MISS); miss.set(id, miss.get(id) + 1); }
        }
      } else if (s.kind === "keep") {
        (s.rank || []).forEach((id, i, all) => { if (sc.has(id)) sc.set(id, sc.get(id) + 0.8 * (1 - i / Math.max(1, all.length))); });
        for (const id of s.against || []) if (sc.has(id)) { sc.set(id, sc.get(id) - CLASH); miss.set(id, miss.get(id) + 1); }
      } else if (s.kind === "lead") {   // (Dec 24 2026) what the Thinker found goes first, whatever was answered before it; later answers move it like any other
        const m = Math.min(...ids.map((id) => miss.get(id))), t = Math.max(...ids.map((id) => sc.get(id)));
        s.ids.forEach((id, i) => { if (sc.has(id)) { sc.set(id, t + 0.3 - 0.02 * i); miss.set(id, m); } });
      } else if (s.kind === "pass") {   // they saw these 3 and wanted to keep going: others get a turn up front (the 3 stay
        for (const id of s.ids || []) if (sc.has(id)) { sc.set(id, sc.get(id) - PASS); miss.set(id, miss.get(id) + 1); }   // on the wall, can come back)
      }
    }
    const least = ids.length ? Math.min(...ids.map((id) => miss.get(id))) : 0;
    // titles they passed on ("Keep going") sort after the others with as many misses, so the next top 3 is new
    const passed = new Set(this.steps.filter((s) => s.kind === "pass").flatMap((s) => s.ids || []));
    const by = (a, b) => Number(passed.has(a)) - Number(passed.has(b)) || sc.get(b) - sc.get(a) || ids.indexOf(a) - ids.indexOf(b);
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
    if (n >= 2 && n >= this.offeredAt + 2 && this.sincePass() >= AFTER_PASS && (front.length < FLOOR || this.leading())) {
      this.offeredAt = n;
      const step = { kind: "q", id: ++this.qid, facet: "offer", offer: true, source: "offer", top: front.slice(0, 3), question: "These 3 look closest. Happy with them, or keep going?",
        answers: ["These look good", "Keep going"], options: [{ label: "These look good" }, { label: "Keep going" }] };
      this.steps.push(step); return step;
    }
    const last = this.steps[this.steps.length - 1];
    const after = last?.kind === "pass";   // right after "Keep going": ask what isn't right about the ones they saw, first
    // movie night: the rings didn't overlap, so how to bring them together comes next ("Meet halfway" first)
    const ms = this.mapStep();
    if (ms?.closed && ms.spots.size >= 2 && !ms.chosen?.has("*") && !FE.overlap(ms.spots.values()) && !this.steps.some((s) => s.meet)) {
      const answers = ["🤝 Meet halfway", "🎯 One from each"];
      const step = { kind: "q", id: ++this.qid, facet: "feel:meet", meet: true, source: "feel", question: "Your rings don't overlap. How should we pick?", answers, options: answers.map((label) => ({ label })) };
      this.steps.push(step); return step;
    }
    // movie night opens with everyone's ring on the map
    if (this.night && !ms && !this.steps.some((s) => s.kind === "q")) return this.pushMap();
    const best = after ? null : this.bestWritten(front);
    // just me: the map only when it helps (the titles up front sit far apart on it) and story questions aren't doing better
    if (!after && !ms && n >= 2 && (!best || best.cost > MAP_WHEN) && FE.scored(front.slice(0, 16), this.feel) >= FE.SCORED_SHARE && FE.mapHelps(front, this.feel)) return this.pushMap();
    // (Dec 24 2026) a second map, about something else, when the films up front sit far apart on it
    const maps = this.mapsAsked();
    if (!after && !this.night && maps.length === 1 && n >= 2 && (!best || best.cost > MAP_WHEN)) {
      const k = FE.nextMap(front, this.feel, maps, this.wishText); if (k) return this.pushMap(k);
    }
    if (best) {
      const f = this.extra[best.key];
      const step = { kind: "q", id: ++this.qid, facet: best.key, question: f.question, answers: f.answers, tags: f.tags, source: f.source,
        options: f.answers.map((label, j) => ({ label, n: best.counts[j] })) };
      this.steps.push(step); return step;
    }
    // (Dec 15 2026, owner: a stand-in question replaced seconds later felt like being cut off) an open step first WAITS
    // while the picker writes questions for what's up front; the app asks it out loud only if none arrives in time.
    // Right after "Keep going" it asks what isn't right about the 3 they just saw.
    const step = { kind: "q", id: ++this.qid, facet: "open" + this.qid, open: true, source: after ? "keepgoing" : "open", waiting: !after, about: after ? last.ids : null,
      question: after ? "What's not quite right about these three?" : "", answers: [], options: [] };   // (Dec 16 2026, owner) the open "What else matters?" question is gone: this step is only the "thinking" moment before a tap question
    this.steps.push(step); return step;
  }
  pushMap(key = FE.FIRST) {
    key = FE.keyOf(key);
    const step = { kind: "q", id: ++this.qid, facet: "feel:map:" + key, map: true, m: key, starts: new Map(), source: "feel", question: "Where should it leave you?", answers: [], options: [], spots: new Map() };
    this.steps.push(step); return step;
  }
  /** Among the written questions not asked yet: the one whose answers split the titles up front most evenly. Looks at the
   *  top of the front when it's big (that's where the choice is). Null when none tells them apart. */
  bestWritten(front = this.alive()) {
    const asked = new Set(this.steps.filter((s) => s.kind === "q").map((s) => s.facet));
    // what a map settled isn't asked again in words (the ending; the ride, when they drew it; the map's two directions)
    for (const s of this.steps) if (s.map && s.chosen?.size && !s.chosen.has("*")) {
      const m = FE.mapOf(s.m); if (m.y === "dark") asked.add("feel:ending"); if (s.starts?.size) asked.add("feel:ride");
      asked.add(`feel:dir:${m.y}`); asked.add(`feel:dir:${m.x}`);
    }
    const askedQs = this.steps.filter((s) => s.kind === "q" && !s.offer && !s.open);
    const top = front.slice(0, Math.max(12, Math.min(front.length, 40))), N = top.length;
    if (N < 2) return null;
    // feeling questions are built from the saved feels of what's up front now (after the first answer, never first)
    for (const k of Object.keys(this.extra)) if (k.startsWith("feel:") && !asked.has(k)) delete this.extra[k];
    if (this.signals() >= 1) for (const q of FE.questionsFor(top, this.feel, asked, { anchors: this.night ? [] : this.anchors })) this.extra[q.key] = { ...q, level: 2, lead: FEEL_LEAD };
    let best = null;
    for (const [key, f] of Object.entries(this.extra)) {
      if (asked.has(key)) continue;
      if (askedQs.some((a) => nearCopy(a, f))) continue;   // (Dec 15 2026) never the same question in other words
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
    if (s.meet) { const m = this.mapStep(); if (m) m.mode = s.chosen.has("🤝 Meet halfway") ? "mid" : s.chosen.has("🎯 One from each") ? "each" : undefined; }
    if (s.offer && hit === "Keep going" && s.top?.length) this.steps.push({ kind: "pass", ids: s.top });
    return { step: s, label: hit };
  }
  /** (Dec 15 2026, owner: tap or type, like Claude's questions) several answers to one card at once. */
  answerAll(labels = []) {
    const s = this.open(); if (!s || s.open || s.offer) return null;
    const hits = [...new Set(labels.map((l) => matchOption(s.options, l)).filter(Boolean))];
    if (!hits.length) return null;
    s.chosen = new Set(hits); s.closed = true;
    return { step: s, label: hits.join(" or ") };
  }
  /** Back: the last question answered (by tap or in their own words) is open again, and everything after it is undone
   *  (the question shown since, the reading of their words). Offers aren't stepped back into. */
  back() {
    let i = this.steps.length - 1;
    for (; i >= 0; i--) { const s = this.steps[i]; if (s.kind === "q" && !s.offer && s.closed && (s.chosen?.size || s.said)) break; }
    if (i < 0) return null;
    const s = this.steps[i];
    this.steps.splice(i + 1);
    delete s.chosen; delete s.said; s.closed = false; s.waiting = false;
    if (s.map) { s.spots = new Map(); s.starts = new Map(); delete s.mode; }
    const m = this.mapStep(); if (m && !this.steps.some((x) => x.meet && x.chosen?.size)) delete m.mode;
    this.done = false;
    if (this.offeredAt > this.signals()) this.offeredAt = Math.max(-1, this.signals() - 2);
    return s;
  }
  /** Is there an answer to step back from? */
  /** (Dec 16 2026) when questions stop helping, the app asks another kind of question (two films, a guess, the evening,
   *  what would ruin it, a film they loved) in place of the one just chosen; the one it replaces can come back later. */
  // (Dec 16 2026) the open question may no longer be the last step: their typed or spoken words are read in the
  // background, and the wall move that comes back is a step of its own after it. Then a swap failed and the empty
  // "What else matters?" card showed. The open question is swapped wherever it is.
  swapLast(step) {
    let i = this.steps.length - 1;
    while (i >= 0 && this.steps[i].kind !== "q") i--;
    const last = this.steps[i];
    if (!last || last.closed || last.offer) return null;
    const s = { ...step, kind: "q", id: ++this.qid, answers: step.answers || step.options.map((o) => o.label) };
    this.steps[i] = s; return s;
  }
  canBack() { return this.steps.some((s) => s.kind === "q" && !s.offer && s.closed && (s.chosen?.size || s.said)); }
  /** Close the open question without an answer (they said something else instead). */
  /** Answers given since the last "Keep going" (a card answer, "doesn't matter" or their own words); Infinity if none. */
  sincePass() {
    const at = this.steps.map((s) => s.kind).lastIndexOf("pass");
    if (at < 0) return Infinity;
    return this.steps.slice(at + 1).filter((s) => s.kind === "q" && !s.offer && (s.chosen?.size || s.said)).length;
  }
  skipOpen(said = "") { const s = this.open(); if (s) { s.closed = true; if (said) s.said = String(said).slice(0, 140); } }

  /** Their own words: the picker's fits move up (best first), the ones that clearly clash move back. Nothing is removed. */
  keep(ids, rank = ids, against = []) { this.steps.push({ kind: "keep", ids: new Set(ids), rank, against }); }
  lead(ids) { this.steps.push({ kind: "lead", ids: [...ids] }); }
  reject(id) { this.steps.push({ kind: "reject", id }); }

  /** The answers so far, in words (for the voice model, the picker and the final cards). */
  answers() {
    return this.steps.filter((s) => s.kind === "q" && !s.offer && !s.open && s.chosen?.size && !s.chosen.has("*")).map((s) => `${s.question} → ${s.map ? this.spotText(s) : [...s.chosen].join(" or ")}`);
  }

  /** The rings in words: "bright and slow" (one), or each person's on movie night. */
  spotText(s) { const v = [...s.spots.values()]; return v.length === 1 ? FE.mapWords(v[0], [...(s.starts?.values() || [])][0] || null, s.m) : s.mode === "mid" ? `halfway: ${FE.spotWords(FE.middle(v))}` : v.map(FE.spotWords).join(" / "); }
  /** Everything asked so far and what came of it, newest first (so the picker never asks the same thing again, in any
   *  words): an answer, "doesn't matter", their own words, or skipped; and the offers they passed on. */
  asked(n = 20) {
    const name = (id) => this.titles.get(id)?.title || id;
    const out = [];
    for (const s of this.steps) {
      if (s.kind !== "q" || !s.closed && !s.chosen?.size) continue;
      if (s.offer) { if (s.chosen?.has("Keep going")) out.push(`Offered ${(s.top || []).map(name).join(", ")} → they wanted to keep going (find others)`); continue; }
      if (s.open) { if (s.said) out.push(`${s.question} → in their words: ${s.said}`); continue; }
      const got = s.chosen?.has("*") ? "doesn't matter (don't ask about this again)" : s.map && s.spots?.size ? `a spot on the feeling map: ${this.spotText(s)}` : s.chosen?.size ? [...s.chosen].join(" or ") : s.said ? `in their words: ${s.said}` : "skipped";
      out.push(`${s.question} → ${got}`);
    }
    return out.reverse().slice(0, n);
  }

  /** The end, only when they say so: the best 3 + the 4th as a surprise (from the back if only 3 are up front). */
  finish(n = 3) {
    this.done = true; this.skipOpen();
    const { front, back } = this.rank(), all = [...front, ...back];
    const m = this.mapStep();   // "One from each": the picks come in turn from each person's ring
    const picks = m?.mode === "each" ? FE.pickEach(all, m.spots.values(), this.feel, n, m.m) : all.slice(0, n);
    const surprise = all.find((id) => !picks.includes(id)) || null;
    return { picks, surprise, surpriseCut: !!surprise && !front.includes(surprise) };
  }
  reopen() { this.done = false; }
  /** "Keep going" on picks they saw (the offer, or the final picks): those move behind the others, and the next step asks
   *  what isn't right about them. */
  passOn(ids = []) { if (ids.length) this.steps.push({ kind: "pass", ids: [...ids] }); }
}

// the same question in other words ("true story or fiction?" twice): most of the shorter one's words, answers included,
// are in the other. Small words don't count; "fictional" and "fiction" are the same word.
const STOP = new Set("a an the and or of to in on is are be do does you your would should prefer like want more mainly about it its this that these those with for what which how kind one some any".split(" "));
const words = (q) => new Set(`${q.question} ${(q.answers || []).join(" ")}`.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/)
  .filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(al|s)$/, "")));
export function nearCopy(a, b) {
  const x = words(a), y = words(b); if (x.size < 2 || y.size < 2) return false;
  let both = 0; for (const w of x) if (y.has(w)) both++;
  return both >= 2 && both / Math.min(x.size, y.size) >= 0.5;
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

// (Dec 16 2026, owner: "can't judge a movie I haven't seen") a film on the wall is one they haven't seen, so a question
// never shows it by name: it's described by what it's like (kind of film, language, year, length) and its story hook.
const NOUN = ["Drama", "Comedy", "Thriller", "Horror", "Documentary", "Western", "Musical", "Reality"];
const ADJ = { "Animation": "animated", "Romance": "romantic", "Science Fiction": "sci-fi", "Sci-Fi & Fantasy": "sci-fi", "History": "historical",
  "Action & Adventure": "action", "War & Politics": "political", "Kids": "kids'", "Music": "music" };
const LANG = { en: "English", hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", kn: "Kannada", bn: "Bengali", mr: "Marathi", ko: "Korean",
  ja: "Japanese", fr: "French", es: "Spanish", de: "German", it: "Italian", zh: "Chinese", cn: "Cantonese", pt: "Portuguese", tr: "Turkish" };
/** "Hindi crime drama" / "Animated comedy" / "Adventure film" from the genres (and the language when it helps). */
export function kindOf(t, lang = true) {
  const g = (t?.genres || []).slice(0, 3);
  const noun = NOUN.find((n) => g.includes(n)) || null;
  const mod = g.find((x) => x !== noun);
  const word = (x) => (ADJ[x] || x.toLowerCase());
  let k = noun ? `${mod ? word(mod) + " " : ""}${noun.toLowerCase()}` : mod ? `${word(mod)} ${t?.media_type === "tv" ? "series" : "film"}` : t?.media_type === "tv" ? "series" : "film";
  const l = lang && LANG[t?.original_language];
  if (l) k = `${l} ${k}`;
  return k.charAt(0).toUpperCase() + k.slice(1);
}
const len = (t) => t?.media_type !== "tv" && t?.runtime ? `${Math.floor(t.runtime / 60)}h${t.runtime % 60 ? ` ${t.runtime % 60}m` : ""}` : "";
/** A short label for a film they haven't seen, set apart from `other` where it can be: "Hindi crime drama, 1975, 2h 54m". */
export function traitLabel(t, other = null) {
  const langDiff = !other || other.original_language !== t?.original_language;
  return [kindOf(t, langDiff), t?.year || "", len(t)].filter(Boolean).join(", ");
}
/** The story in a line: the picker's reason it fits if there is one, else the start of the plot, cut at a word. */
export function hookOf(t, why = "") {
  const s = String(why || "").trim() || String(t?.overview || "").split(/(?<=[.!?])\s/)[0].trim();
  if (!s) return "";
  if (s.length <= 90) return s;
  return s.slice(0, 88).replace(/\s+\S*$/, "") + "…";
}
/** Does a written question (or its answers) name one of these titles? Short one-word titles only count as a whole word. */
export function namesTitle(q, titles = []) {
  const text = ` ${[q?.question, ...(q?.answers || [])].join(" | ").toLowerCase()} `;
  return titles.some((name) => {
    const n = String(name || "").toLowerCase().trim(); if (n.length < 3) return false;
    if (n.includes(" ") && n.length >= 6) return text.includes(n);
    return new RegExp(`[^a-z0-9]${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^a-z0-9]`).test(text) && n.length >= 5;
  });
}
