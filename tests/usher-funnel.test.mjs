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
  const w = ["dragons", "pirates", "robots", "trains", "oceans", "deserts", "winters", "kitchens", "courtrooms", "hospitals", "schools", "farms", "rivers", "castles"][k];
  return { question: `Any ${w}?`, answers: [`Yes ${w}`, `No ${w}`], level: 1 + (k % 3), tags };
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

// (Dec 15 2026) the same question in other words is never asked; every question asked is reported to the picker
assert.ok(F.nearCopy({ question: "Do you prefer a real-life story or fiction?", answers: ["True story", "Fictional"] }, { question: "Would you like a true story or fiction?", answers: ["True story", "Fiction"] }));
assert.ok(!F.nearCopy({ question: "Should the tone be lighthearted or serious?", answers: ["Uplifting", "Serious"] }, { question: "Is the hardship about war?", answers: ["Yes, war", "No, personal"] }));
const gg = new F.Funnel(ts.slice(0, 20), { score, story: [
  { question: "Do you prefer a real-life story or fiction?", answers: ["True story", "Fictional"], tags: Object.fromEntries(ts.slice(0, 20).map((t, i) => [t.id, [i % 2]])) },
  { question: "Would you like a true story or fiction?", answers: ["True story", "Fiction"], tags: Object.fromEntries(ts.slice(0, 20).map((t, i) => [t.id, [(i >> 1) % 2]])) }] });
let gq = gg.nextQuestion(); gg.answer("*");
gq = gg.nextQuestion();
assert.ok(gq.open && gq.waiting, "the copy is skipped; the open step waits for written questions first");
assert.ok(gg.asked()[0].includes("doesn't matter"), "doesn't matter is reported as asked");
gg.skipOpen("something hopeful");
// Keep going: the offered 3 move down, and Usher asks what isn't right about them
const hh = new F.Funnel(ts.slice(0, 10), { score });
const three = [ts[5].id, ts[6].id, ts[7].id], rest = ts.slice(0, 10).map((t) => t.id).filter((id) => !three.includes(id));
hh.keep(three, three, rest.slice(0, 3)); hh.keep(three, three, rest.slice(3));
const off = hh.nextQuestion(); assert.ok(off.offer && off.top.length === 3, "offer remembers its 3");
const top = off.top.join(); hh.answer("Keep going");
const kq = hh.nextQuestion(); assert.ok(kq.open && !kq.waiting && /not quite right/.test(kq.question), "after Keep going: what isn't right about the 3");
assert.notEqual(hh.alive().slice(0, 3).join(), top, "a different top 3 after Keep going");
assert.ok(hh.asked().some((x) => x.includes("keep going")));
// (Dec 15 2026) after Keep going, no new top 3 until 3 more answers, even when they clearly lead
assert.equal(hh.sincePass(), 0);
hh.skipOpen("too gloomy"); hh.keep(rest.slice(0, 3), rest.slice(0, 3), three); hh.keep(rest.slice(0, 3), rest.slice(0, 3), three);
let n2 = 0, q2;
while ((q2 = hh.nextQuestion()) && !q2.offer && n2 < 8) { n2++; if (q2.open) hh.skipOpen(`more ${n2}`); else hh.answer(q2.options[0].label); hh.keep(rest.slice(0, 3), rest.slice(0, 3), three); }
assert.ok(q2?.offer, "offers again in time");
assert.ok(hh.sincePass() >= 3, `waited for 3 answers after Keep going (got ${hh.sincePass()})`);

// (Dec 15 2026) several answers at once, and Back
{
  const k = new F.Funnel(ts.slice(0, 20), { score, story: [{ question: "Which mood?", answers: ["Warm", "Dark", "Funny"], tags: Object.fromEntries(ts.slice(0, 20).map((t, i) => [t.id, [i % 3]])) }] });
  const q1 = k.nextQuestion(); assert.ok(!q1.open);
  const before = k.alive().length;
  const r = k.answerAll(["Warm", "Funny"]); assert.equal(r.step.chosen.size, 2);
  assert.ok(k.alive().length < before && k.alive().length > before / 3, "two answers keep both kinds up front");
  k.nextQuestion(); assert.ok(k.canBack());
  const b = k.back(); assert.equal(b, q1); assert.equal(k.open(), q1, "Back reopens the question");
  assert.equal(k.alive().length, before, "and undoes what it moved");
  k.skipOpen("something cosy"); assert.ok(k.canBack()); assert.equal(k.back(), q1); assert.ok(!q1.said);
}

// another kind of question in place of the one just chosen; answering it changes no tags; Back reopens it
{
  const pv = new F.Funnel(ts.slice(0, 10), { score });
  const q0 = pv.nextQuestion(); assert.ok(q0 && !q0.closed);
  const sw = pv.swapLast({ facet: "pivot1", pivot: "guess", question: "Something like X?", options: [{ label: "Yes, like that" }, { label: "Lighter" }] });
  assert.ok(sw && pv.open() === sw && sw.id !== q0.id);
  const before = pv.alive().join(",");
  assert.equal(pv.answer("Lighter")?.label, "Lighter");
  assert.equal(pv.alive().join(","), before);
  assert.ok(pv.canBack()); assert.equal(pv.back(), sw); assert.equal(pv.open(), sw);
}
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
// (Dec 16 2026) films they haven't seen are described, never named: labels, hooks, and written questions naming one are skipped
{
  const a = { title: "Deewaar", genres: ["Action", "Crime", "Drama"], original_language: "hi", year: 1975, runtime: 174, overview: "Two brothers grow up poor. One turns to crime." };
  const b = { title: "Candace", genres: ["Animation", "Comedy"], original_language: "en", year: 2020, runtime: 86, media_type: "movie" };
  assert.equal(F.traitLabel(a, b), "Hindi action drama, 1975, 2h 54m");
  assert.equal(F.traitLabel(b, a), "English animated comedy, 2020, 1h 26m");
  assert.equal(F.hookOf(a), "Two brothers grow up poor.");
  assert.ok(F.namesTitle({ question: "Something like Deewaar?", answers: ["Yes", "No"] }, ["Deewaar"]));
  assert.ok(!F.namesTitle({ question: "Should it feel lighter?", answers: ["Up", "Down"] }, ["Up"]));
  const w = new F.Funnel([{ ...a, id: "movie:1" }, { ...b, id: "movie:2" }]);
  assert.equal(w.addQuestions([{ question: "More like Deewaar or less?", answers: ["More", "Less"] }, { question: "Laugh or cry?", answers: ["Laugh", "Cry"] }]), 1);
}
console.log("usher funnel: all good");

// (Dec 24 2026) what the Thinker found goes first, even titles earlier answers had moved back
{
  const { Funnel: Fn } = await import("../usher/funnel.js");
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: "movie:" + i, title: "T" + i, genres: [], media_type: "movie" }));
  const f = new Fn(rows, { story: [{ question: "Old or new?", answers: ["Old", "New"], tags: new Map(rows.map((t, i) => [t.id, [i % 2]])) }] });
  f.nextQuestion(); f.answer("Old"); f.lead(["movie:1", "movie:3"]);
  if (f.alive().slice(0, 2).join() !== "movie:1,movie:3") throw new Error("lead: " + f.alive());
  console.log("thinker's films lead: ok");
}
