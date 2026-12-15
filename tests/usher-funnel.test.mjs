// node tests/usher-funnel.test.mjs — Usher's funnel: start wide, every answer cuts, never below 3, Movie Night adds answers up
import * as F from "../usher/funnel.js";
import assert from "node:assert/strict";
const GEN = [["Comedy"], ["Thriller"], ["Drama"], ["Science Fiction"], ["Comedy", "Romance"]];
const ts = Array.from({ length: 100 }, (_, i) => ({ id: "movie:" + i, media_type: "movie", genres: GEN[i % 5], year: 1990 + (i % 35),
  runtime: 85 + (i * 7) % 80, original_language: i % 4 === 0 ? "hi" : "en", votes: (i * 37) % 5000 }));
const score = new Map(ts.map((t, i) => [t.id, -i / 100]));

// opening set: variety cap keeps any one first genre at ~30%
const start = F.startSet(ts, () => 0, 50, () => 0.5);
assert.equal(start.length, 50);

const f = new F.Funnel(ts, { score });
assert.equal(f.alive().length, 100);
let q = f.nextQuestion();
assert.ok(q && q.options.length >= 2, "first question has answers");
assert.equal(f.nextQuestion(), q, "an open question is not replaced");
assert.ok(q.options.every((o) => o.n >= 2));
const first = q.options[0].label;
assert.ok(f.answer(first.toLowerCase()));
const after1 = f.alive().length;
assert.ok(after1 < 100 && after1 >= F.FLOOR, `cut to ${after1}`);

// keep going until it says done; each answer shrinks or holds
let n = after1, guard = 0;
while ((q = f.nextQuestion()) && guard++ < 10) { f.answer(q.options.at(-1).label); const m = f.alive().length; assert.ok(m <= n); n = m; }
assert.ok(n >= F.FLOOR);
const { picks, surprise } = f.finish();
assert.equal(picks.length, 3);
assert.ok(surprise && !picks.includes(surprise));

// never below 3: a wish that fits only 2 becomes a preference, those 2 move to the top
const g = new F.Funnel(ts, { score });
g.keep(["movie:98", "movie:99"]);
const a = g.alive();
assert.equal(a.length, 100); assert.deepEqual(a.slice(0, 2).sort(), ["movie:98", "movie:99"]);
assert.ok(g.steps[0].soft);

// Movie Night: a second person's answer brings titles back (cut only what nobody chose)
const h = new F.Funnel(ts, { score });
const hq = h.nextQuestion();
h.answer(hq.options[0].label); const one = h.alive().length;
h.answer(hq.options[1].label, hq.id); const two = h.alive().length;
assert.ok(two > one, `${one} -> ${two}`);
h.answer("*", hq.id); assert.equal(h.alive().length, 100, "doesn't matter cuts nothing");
// a guest's answer cuts at once but the question stays open for the host
const j = new F.Funnel(ts, { score }); const jq = j.nextQuestion();
j.answer(jq.options[0].label, jq.id, false); assert.ok(j.alive().length < 100); assert.equal(j.open(), jq);

// reject and limits
const k = new F.Funnel(ts, { score, limits: (t) => t.original_language === "en" });
assert.equal(k.alive().length, 75);
k.reject("movie:1"); assert.ok(!k.alive().includes("movie:1"));
assert.equal(F.matchOption([{ label: "Make us laugh" }, { label: "Edge of the seat" }], "laugh"), "Make us laugh");

// story questions (Dec 15 2026): asked first, cut by the picker's tags, untagged titles stay whatever is picked
const tags = new Map(ts.slice(0, 90).map((t, i) => [t.id, [i % 2]]));   // 45 "True story", 45 "Fiction", 10 untagged
const s = new F.Funnel(ts, { score, story: [{ question: "A true story or made up?", answers: ["True story", "Fiction"], tags }] });
const sq = s.nextQuestion();
assert.equal(sq.question, "A true story or made up?", "the story question goes first");
s.answer("True story");
assert.equal(s.alive().length, 55, "45 tagged true + 10 untagged");
assert.ok(!s.alive().includes("movie:1"), "a fiction-only title is cut");
assert.notEqual(s.nextQuestion()?.facet, "story0", "not asked twice");
// a broken story question (one answer) is ignored
assert.equal(new F.Funnel(ts, { story: [{ question: "x", answers: ["only"] }] }).nextQuestion().facet, "mood");
console.log("usher funnel: all good");
