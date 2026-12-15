// Lost & Found (Dec 16 2026): name a film or series someone has seen but can't remember.
//
// Pure logic, no DOM (tests/lostfound.test.mjs). The server (lost-found edge function) names candidates, checks them on
// TMDB and writes tap questions with each candidate's answer tagged. This keeps the candidates and their scores between
// calls: an answer moves candidates back (never removes them; "Not sure" changes nothing), a clear leader becomes a guess
// card, and when no question tells the live candidates apart any more, it asks the server again with everything learned.
//
// Owner's rules this follows: no open "what else" question (questions only come with tap answers), the person stays in
// control (Not it asks what was off with tap answers, That's it saves it to the library), nothing jumps to a conclusion
// early (a guess shows only when one title clearly leads).

export const LEAD_MIN = 70;        // a guess card shows when the top candidate scores at least this...
export const LEAD_GAP = 20;        // ...and leads the next one by this much (or is the only one left up front)
export const LIVE_MIN = 10;        // below this a candidate is moved back (dimmed); it can come back after a new search
export const MISMATCH = 0.35;      // an answer that doesn't fit a candidate multiplies its score by this
export const MATCH = 1.12;         // one that fits, by this (capped at 99: only the server's judgement reaches 100)
export const MAX_ROUNDS = 5;       // searches before it asks for more detail instead of searching again

export const OFF_OPTIONS = ["Wrong era", "Story's different", "It was a series", "It was a film", "Other language", "Close, but no"];

const clean = (s, n = 600) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export function createRecall({ media = "movie" } = {}) {
  const st = {
    media: media === "tv" ? "tv" : "movie",
    memory: [], answers: [], ruled: [], cands: new Map(), questions: [], asked: new Set(), rounds: 0, found: null,
  };
  const sorted = () => [...st.cands.values()].sort((a, b) => b.score - a.score);
  const live = () => sorted().filter((c) => c.score >= LIVE_MIN);

  function counts(q, ids = live().map((c) => c.id)) {
    const n = q.options.map(() => 0); let tagged = 0;
    for (const id of ids) { const t = q.tags[id]; if (Number.isInteger(t) && t >= 0 && t < n.length) { n[t]++; tagged++; } }
    return { n, tagged };
  }
  // how well a question splits the live candidates: how many it would move back if the biggest group is the answer
  function worth(q) {
    const { n, tagged } = counts(q);
    if (tagged < 2) return 0;
    const used = n.filter((x) => x > 0).length;
    return used < 2 ? 0 : tagged - Math.max(...n);
  }

  return {
    get media() { return st.media; },
    get memory() { return [...st.memory]; },
    get rounds() { return st.rounds; },
    get found() { return st.found; },
    setMedia(m) { st.media = m === "tv" ? "tv" : "movie"; },
    remember(text) { const t = clean(text); if (t && !st.memory.includes(t)) st.memory.push(t); return st.memory.length; },
    // a server reply: candidates (scored by the server against everything said) and fresh questions
    load(r) {
      st.rounds++;
      const ruled = new Set(st.ruled.map((x) => x.id));
      for (const c of r?.cands || []) {
        if (!c?.id || ruled.has(c.id)) continue;
        const old = st.cands.get(c.id);
        st.cands.set(c.id, { ...(old || {}), ...c, score: Math.max(0, Math.min(100, Number(c.match) || 0)) });
      }
      st.questions = (r?.questions || []).filter((q) => q?.question && Array.isArray(q.options) && q.options.length >= 2 && !st.asked.has(q.question.toLowerCase()))
        .map((q) => ({ question: q.question, options: q.options.slice(0, 4), tags: q.tags || {} }));
      return st.cands.size;
    },
    all: sorted,
    live,
    cand: (id) => st.cands.get(id) || null,
    // the guess to show, if one title clearly leads
    lead() {
      const l = live(); const top = l[0]; if (!top) return null;
      const gap = top.score - (l[1]?.score ?? 0);
      return top.score >= LEAD_MIN && (gap >= LEAD_GAP || l.length === 1) ? top : null;
    },
    // the most useful question left, with live counts per answer
    next() {
      let best = null, bw = 0;
      for (const q of st.questions) { const w = worth(q); if (w > bw) { bw = w; best = q; } }
      return best ? { ...best, counts: counts(best).n } : null;
    },
    counts,
    // their answer: an option index, or -1 for "Not sure"
    answer(q, i) {
      st.asked.add(q.question.toLowerCase());
      st.questions = st.questions.filter((x) => x.question !== q.question);
      if (i < 0 || i >= q.options.length) { st.answers.push({ q: q.question, a: "not sure" }); return; }
      st.answers.push({ q: q.question, a: q.options[i] });
      for (const c of st.cands.values()) {
        const t = q.tags[c.id];
        if (!Number.isInteger(t) || t < 0) continue;
        c.score = t === i ? Math.min(99, c.score * MATCH) : c.score * MISMATCH;
      }
    },
    // "Not it": never suggested again; what was off goes to the next search
    ruleOut(id, off = "") {
      const c = st.cands.get(id); if (!c) return;
      st.ruled.push({ id, title: c.title, year: c.year, off: clean(off, 120), cand: c });
      st.cands.delete(id);
    },
    // "Wait, it was that one": the last Not it was a slip
    unRule(id) {
      const i = st.ruled.findIndex((x) => x.id === id); if (i < 0) return null;
      const [r] = st.ruled.splice(i, 1); st.cands.set(id, r.cand); return r.cand;
    },
    setOff(id, off) { const r = st.ruled.find((x) => x.id === id); if (r) r.off = clean(off, 120); },
    lastRuled: () => st.ruled[st.ruled.length - 1] || null,
    markFound(id) { st.found = st.cands.get(id) || null; return st.found; },
    // ask the server again: nothing left to ask, or nobody leads
    needSearch() { return !this.lead() && !this.next(); },
    tooMany: () => st.rounds >= MAX_ROUNDS,
    body(seen = []) {
      return {
        media: st.media, memory: st.memory, answers: st.answers,
        ruled_out: st.ruled.map(({ title, year, off }) => ({ title, year, off })),
        keep: live().slice(0, 6).map(({ id, title, year }) => ({ id, title, year })),
        seen: seen.slice(0, 80),
      };
    },
    answers: () => [...st.answers],
  };
}
