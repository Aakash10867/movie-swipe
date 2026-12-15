// node tests/usher-funnel.test.mjs — Usher's wall: nothing is cut, answers move titles forward or back, new titles can
// join, questions come from what the picker wrote, it offers the top 3 when they clearly lead and never ends by itself
import * as F from "../usher/funnel.js";
import assert from "node:assert/strict";
const ts = Array.from({ length: 100 }, (_, i) => ({ id: "movie:" + i, media_type: "movie", genres: ["Drama"], year: 1990 + (i % 35), votes: i }));
const score = new Map(ts.map((t, i) => [t.id, 1 - i / 200]));
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
// 14 written questions, each title tagged at random (about 10% unknown)
const story = Array.from({ length: 14 }, (_, k) => {
  const tags = new Map(); for (const t of ts) { const r = rnd(); if (r > 0.1) tags.set(t.id, [r < 0.55 ? 0 : 1]); }
  return { question: `Story question ${k}?`, answers: [`A${k}`, `B${k}`], level: 1 + (k % 3), tags };
});

// opening set: variety cap keeps any one first genre at ~30%
assert.equal(F.startSet(ts.map((t, i) => ({ ...t, genres: [["Comedy"], ["Thriller"], ["Drama"]][i % 3] })), () => 0, 50, () => 0.5).length, 50);

const f = new F.Funnel(ts, { score, story });
assert.equal(f.alive().length, 100);
let q = f.nextQuestion();
assert.ok(q && q.options.length === 2 && !q.offer && !q.open, "first question is a written one");
assert.equal(f.nextQuestion(), q, "an open question is not replaced");
f.answer(q.options[0].label);
assert.equal(f.all().length, 100, "nothing is cut: every title is still on the wall");
const front1 = f.alive().length;
assert.ok(front1 < 100 && front1 > 30, `about half up front after one answer (${front1})`);

// "doesn't matter" moves nothing
const before = f.all().join();
q = f.nextQuestion(); f.answer("*");
assert.equal(f.all().join(), before, "doesn't matter moves nothing");

// a title that went back can come forward again: a later remark favours it
const backOne = f.rank().back[0];
f.keep([backOne], [backOne], f.alive().slice(0, 3));
assert.ok(f.alive().includes(backOne) || f.rank().sc.get(backOne) > -1, "remark lifts a title");

// new titles join up front, marked new, and are never cut
const added = f.addTitles([{ id: "movie:new1", media_type: "movie", genres: ["Drama"] }, { id: "movie:new2", media_type: "movie", genres: ["Drama"] }], new Map([["movie:new1", 1.2], ["movie:new2", 0.4]]));
assert.deepEqual(added, ["movie:new1", "movie:new2"]);
assert.ok(f.alive().includes("movie:new1"), "a new fit joins up front (no answers against it)");
assert.deepEqual(f.fresh().sort(), ["movie:new1", "movie:new2"]);
assert.equal(f.addTitles([{ id: "movie:new1" }]).length, 0, "same title twice is skipped");

// keep answering: it never ends by itself; it offers the top 3 when they lead, and "keep going" carries on
const path = [f.alive().length]; let offers = 0, opens = 0, guard = 0;
while (guard++ < 30) {
  q = f.nextQuestion(); assert.ok(q, "always something to ask");
  if (q.offer) { offers++; f.answer("Keep going"); continue; }
  if (q.open) { opens++; f.skipOpen(); if (opens > 2) break; continue; }
  f.answer(q.options[guard % 2].label); path.push(f.alive().length);
  assert.equal(f.all().length, 102, "still nothing cut");
}
console.log("  front:", path.join(" > "), `| offers: ${offers} | open questions: ${opens}`);
assert.ok(offers >= 1, "offered the top 3 at some point");
assert.ok(opens >= 1, "asks an open question when no written one helps");
assert.ok(path.every((x) => x >= 1));

// the end comes only when they say so: best 3 + the 4th
const { picks, surprise } = f.finish();
assert.equal(picks.length, 3);
assert.ok(surprise && !picks.includes(surprise));

// rejected titles leave; limits hide
const g = new F.Funnel(ts.slice(0, 10), { score, limits: (t) => t.id !== "movie:1" });
g.reject("movie:0");
assert.ok(!g.all().includes("movie:0") && !g.all().includes("movie:1") && g.all().length === 8);

// Movie Night: a title moves back only when nobody chose its answer
const tags = new Map(ts.slice(0, 20).map((t, i) => [t.id, [i % 2]]));
const h = new F.Funnel(ts.slice(0, 20), { score, story: [{ question: "Real or made up?", answers: ["Real", "Made up"], tags }] });
q = h.nextQuestion();
h.answer("Real", q.id, false); assert.equal(h.alive().length, 10);
h.answer("Made up", q.id, false); assert.equal(h.alive().length, 20, "both answers chosen: all up front again");

// preview: what would be up front, without answering
const k = new F.Funnel(ts.slice(0, 20), { score, story: [{ question: "Real or made up?", answers: ["Real", "Made up"], tags }] });
k.nextQuestion();
assert.equal(k.preview("Real").length, 10); assert.equal(k.alive().length, 20, "preview changes nothing");

// with no written questions at all, the first thing asked is an open question (never the old fixed list)
const o = new F.Funnel(ts.slice(0, 30), { score });
assert.ok(o.nextQuestion().open);
assert.equal(F.matchOption([{ label: "Make us laugh" }, { label: "Edge of the seat" }], "laugh"), "Make us laugh");
console.log("usher funnel: all good");
