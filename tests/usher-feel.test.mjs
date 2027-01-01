// node tests/usher-feel.test.mjs — feeling inside Usher: a soft target that never cuts, feeling questions only after a
// story answer and only when most titles are scored, the map question when it helps, movie night rings
import * as FE from "../usher/feel.js";
import * as F from "../usher/funnel.js";
import assert from "node:assert/strict";
// (Jan 1 2027) Usher's maps are the Feel maps: the first is Real-Fantasy (across) x Bright-Dark (down), read from the v3 trail.
// v3(m) gives a fixture the same spots on that map as its old f.map ([dark, across]).
const v3 = (m) => { const o = (p) => (p ? [p[0], p[1], 5, 5, 5, 5, 5, 5] : undefined); return { v: 3, trail: { dot: o(m.dot), start: o(m.start || m.dot), peak: o(m.peak || m.dot), end: o(m.end || m.dot) } }; };
const withV3 = (f) => ({ ...f, space: v3(f.map) });

// 40 titles: half light and calm (cozy, ends smiling), half heavy and intense (thrilling, ends shaken)
const ts = Array.from({ length: 40 }, (_, i) => ({ id: "movie:" + i, media_type: "movie", genres: ["Drama"], title: "T" + i }));
const feels = new Map(ts.map((t, i) => {
  const light = i % 2 === 0, h = light ? 2.5 : 7.5, x = light ? 2.5 : 7.5;
  return [t.id, { v: 1, map: { dot: [h, x], start: [h, light ? 2.4 : 3], peak: [h, light ? 3 : 8.5], end: [light ? 2 : 7.2, x] },
    tiles: light ? [["Cozy", 3], ["Funny", 2]] : [["Thrilling", 3], ["Tense", 2]] }].map((x, k) => (k ? withV3(x) : x));
}));

// helpers
assert.ok(FE.closeness([3, 3], [3, 3]) === 1 && FE.closeness([3, 3], [8, 8]) === 0);
assert.deepEqual(FE.shift([5, 5], "lighter"), [3.2, 5]);
assert.ok(FE.fit(feels.get("movie:0"), { spot: [2, 2], want: ["Cozy"] }) > 0.5, "a cozy light title fits a cozy light wish");
assert.ok(FE.fit(feels.get("movie:1"), { spot: [2, 2], want: ["Cozy"] }) < 0, "a heavy thriller doesn't");
assert.equal(FE.cleanTarget({ heavy: null, intense: null, want: ["Nope"] }), null, "nothing about feeling: no target");
assert.deepEqual(FE.cleanTarget({ heavy: 3, want: ["Cozy", "x"] }).spot, [3, null]);
assert.ok(FE.overlap([[3, 3], [4, 4]]) && !FE.overlap([[2, 2], [8, 8]]));
assert.equal(FE.spotWords([2, 8]), "bright and fantasy"); assert.equal(FE.spotWords([2, 8], "legacy"), "bright and fast"); assert.equal(FE.mapOf("feel"), FE.MAPS.world, "an old saved map key reads as the first Feel map");
const pq = FE.pairQuestion(ts.map((t) => t.id), feels);
assert.ok(pq && /tonight\?$/.test(pq.question) && pq.answers.length === 3, "a pair of feelings that splits them: " + pq?.question);

// v2 (Dec 19): free words on screen, base levels hidden in f.base; the questions read the base levels
const feels2 = new Map([...feels].map(([id, f]) => [id, { v: 2, map: f.map,
  tiles: f.tiles.map(([w, l]) => [w === "Cozy" ? "Snug" : "Breakneck", l, "•", w === "Cozy" ? "joy" : "rush", w]),
  base: Object.fromEntries(f.tiles) }]));
assert.equal(FE.tile(feels2.get("movie:0"), "Cozy"), 3, "base level read from f.base");
assert.equal(FE.tile(feels2.get("movie:0"), "Snug"), 0, "free words are not base words");
const pq2 = FE.pairQuestion(ts.map((t) => t.id), feels2);
assert.ok(pq2 && pq2.words.every(FE.isWord), "pair question still asks base words with free words on screen: " + pq2?.question);
assert.ok(FE.fit(feels2.get("movie:0"), { spot: [2, 2], want: ["Cozy"] }) > 0.5, "v2 cozy title fits a cozy wish");

// the wish's feeling: a soft nudge, nothing cut
let f = new F.Funnel(ts, { feel: feels });
f.setFeel({ spot: [2, 2], want: ["Cozy"] });
assert.equal(f.all().length, 40, "nothing is cut");
assert.ok(feels.get(f.alive()[0]).map.dot[0] < 5, "light ones come first");

// feeling questions never first; a story question goes first
const story = [{ question: "Big city or small town?", answers: ["City", "Town"], tags: new Map(ts.map((t, i) => [t.id, [i % 4 < 2 ? 0 : 1]])) }];
f = new F.Funnel(ts, { feel: feels, story });
let q = f.nextQuestion();
assert.equal(q.source, "wish", "first question is a story one");
f.answer("City");
q = f.nextQuestion();
assert.equal(q.source, "feel", "after the story question runs out, a feeling question");
assert.ok(q.options.length >= 2);
f.answer(q.options[0].label);
assert.equal(f.all().length, 40, "still nothing cut");

// too few scored: no feeling questions
const few = new Map([...feels].slice(0, 5));
f = new F.Funnel(ts, { feel: few, story });
f.answer(f.nextQuestion().options[0].label);
q = f.nextQuestion();
assert.notEqual(q.source, "feel", "under 70% scored: no feeling question");

// the map question in just me: when the titles up front sit far apart on the map and no feeling question splits them
const flat = new Map(ts.map((t, i) => { const x = i % 2 ? 8 : 2; return [t.id, { v: 1, map: { dot: [5, x], start: [5, x], peak: [5, x + 0.5], end: [5, x] }, tiles: [["Epic", 3]] }].map((x, k) => (k ? withV3(x) : x)); }));
const two = [...story, { question: "Any dogs?", answers: ["Dogs", "No dogs"], tags: new Map(ts.map((t, i) => [t.id, [i % 3 ? 0 : 1]])) }];
f = new F.Funnel(ts, { feel: flat, story: two });
q = f.nextQuestion(); assert.ok(!q.map, "never first"); f.answer(q.options[0].label);
q = f.nextQuestion(); assert.ok(!q.map, "not after one answer"); f.answer(q.options[0].label);
q = f.nextQuestion();
assert.ok(q?.map, "the map question comes when it helps");
f.answerSpot(q.id, [5, 2]);
assert.ok(f.alive().every((id) => flat.get(id).map.dot[1] < 5), "outside the ring moves back");
assert.equal(f.all().length, 40, "and nothing is cut");
assert.ok(f.answers().some((a) => a.includes("real")));
f.back(); assert.equal(f.mapStep().spots.size, 0, "back clears the ring");
// all on one spot: the map doesn't help, so it isn't asked
const same = new Map(ts.map((t) => [t.id, withV3({ v: 1, map: { dot: [5, 5], start: [5, 5], peak: [5, 5.5], end: [5, 5] }, tiles: [["Epic", 3]] })]));
f = new F.Funnel(ts, { feel: same, story: two });
f.answer(f.nextQuestion().options[0].label); f.answer(f.nextQuestion().options[0].label);
q = f.nextQuestion(); assert.ok(!q?.map, "map not asked when it can't help");

// movie night: rings first; overlap first, then any ring
f = new F.Funnel(ts, { feel: feels, night: true, story });
q = f.nextQuestion();
assert.ok(q.map, "movie night opens with the map");
f.answerSpot(q.id, [2.5, 2.5], "a", false); f.answerSpot(q.id, [3, 3], "b", true);
q = f.nextQuestion();
assert.ok(!q.meet, "rings overlap: no meet question");
assert.ok(feels.get(f.alive()[0]).map.dot[0] < 5);
// no overlap: Meet halfway first, then One from each
f = new F.Funnel(ts, { feel: feels, night: true, story });
q = f.nextQuestion(); f.answerSpot(q.id, [2.5, 2.5], "a", false); f.answerSpot(q.id, [7.5, 7.5], "b", true);
q = f.nextQuestion();
assert.ok(q.meet && q.options[0].label.includes("Meet halfway"), "no overlap: meet halfway first");
f.answer(q.options[1].label);
assert.equal(f.mapStep().mode, "each");
const end = f.finish();
const sides = end.picks.map((id) => feels.get(id).map.dot[0] < 5);
assert.ok(sides.includes(true) && sides.includes(false), "one from each ring");
console.log("usher-feel: ok");
// reading the feeling from their own words
assert.deepEqual(FE.readWish("something cozy and funny tonight").want, ["Funny", "Cozy"]);
assert.ok(FE.readWish("something cozy").heavy <= 3);
assert.deepEqual(FE.readWish("a thriller but nothing too scary").avoid, ["Scary"]);
const lw = FE.readWish("like Gone Girl but lighter");
assert.equal(lw.like, "gone girl"); assert.equal(lw.shift, "lighter");
assert.equal(FE.readWish("a film about a chef who opens a restaurant"), null, "no feeling words: no target");
assert.ok(FE.readWish("I want a good cry").want.includes("Sad"));
console.log("usher-feel wish: ok");

// v2 axes: laughs or serious from the hidden funny score
{
  const fz = new Map([["a", { funny: 8 }], ["b", { funny: 7 }], ["c", { funny: 2 }], ["d", { funny: 1 }], ["e", { funny: 5 }]]);
  const q = FE.funnyQuestion(["a", "b", "c", "d", "e"], fz);
  assert.equal(q.key, "feel:funny");
  assert.deepEqual(q.tags.get("a"), [0]); assert.deepEqual(q.tags.get("d"), [1]); assert.deepEqual(q.tags.get("e"), [0, 1]);
  assert.equal(FE.funnyQuestion(["a", "b", "e"], fz), null); // too few
  const flat = new Map([["a", { funny: 8 }], ["b", { funny: 7 }], ["c", { funny: 9 }], ["d", { funny: 6 }]]);
  assert.equal(FE.funnyQuestion(["a", "b", "c", "d"], flat), null); // nothing to tell apart
}

// the feel space (v3, Dec 23): one plain direction per question, answers shown beside films this person liked, only once
// most titles up front are on it
{
  const ov = (scary) => [4, 2, 5, 3, 4, 2, 3, scary];
  const sp3 = (o) => ({ v: 3, spots: { start: o, peak: o, end: o, overall: o } });
  const sp = new Map(ts.map((t, i) => [t.id, { ...feels.get(t.id), space: sp3(ov(i % 3 === 0 ? 1.5 : i % 3 === 1 ? 5 : 8.5)) }]));
  sp.set("movie:liked1", { map: { dot: [3, 3] }, space: sp3(ov(9)) });
  sp.set("movie:liked2", { map: { dot: [3, 3] }, space: sp3(ov(1)) });
  const anchors = [{ id: "movie:liked1", title: "Hereditary" }, { id: "movie:liked2", title: "Paddington 2" }];
  const q = FE.dirQuestion("scary", sp, anchors);
  assert.equal(q.question, "Scary?");
  assert.ok(q.answers[2].endsWith("like Hereditary") && q.answers[0].endsWith("like Paddington 2") && !q.answers[1].includes("like"), q.answers.join(" | "));
  assert.deepEqual(q.tags.get("movie:0"), [0]); assert.deepEqual(q.tags.get("movie:2"), [2]); assert.deepEqual(q.tags.get("movie:1"), [1]);
  const top = ts.map((t) => t.id);
  const qs = FE.questionsFor(top, sp, new Set(), { anchors });
  assert.ok(qs.some((x) => x.key === "feel:dir:scary"), "scary is offered when titles differ on it");
  assert.ok(!qs.some((x) => x.key === "feel:funny"), "laughs comes from the feel space once it is there");
  // the funnel prefers the direction the titles differ on (scary) over one they share (tears)
  const fun = new F.Funnel(ts, { feel: sp, anchors });
  const story = { question: "Old or new?", answers: ["Old", "New"], tags: new Map(ts.map((t, i) => [t.id, [i < 20 ? 0 : 1]])), level: 2 };
  fun.addQuestions([story]); fun.nextQuestion(); fun.answer("Old");
  const best = fun.bestWritten(); assert.ok(!best || best.key !== "feel:dir:tears", "a direction everyone shares is never asked");
  assert.equal(FE.spaceOf({ space: { z: [1, 2] } }), null, "the old v2 space is not read");
  assert.equal(FE.spaceOf({ space: { v: 2, spots: { overall: [1, 2, 3, 4, 5, 6, 7, 8] } } }), null);
  // movie night: no anchors (someone may not have seen the film)
  const night = new F.Funnel(ts, { feel: sp, anchors, night: true });
  night.addQuestions([story]); night.nextQuestion(); night.answer("Old");
  const nq = FE.questionsFor(ts.map((t) => t.id), sp, new Set(), { anchors: night.night ? [] : anchors }).find((x) => x.key === "feel:dir:scary");
  assert.ok(nq && !nq.answers.some((a) => a.includes("like")));
}
console.log("feel space questions ok");

// (Dec 24 2026) the opening map: one gesture, a tap (where it leaves you) or a drag (how it starts, how it leaves you)
{
  assert.equal(FE.openingMap("very romantic, very comedy, Christmas"), "world", "both ends unsaid: the first Feel map");
  assert.equal(FE.openingMap("a dark fantasy epic"), "mind", "both of the first map's ends said: a map about something unsaid");
  assert.ok(Object.keys(FE.MAPS).every((k) => k !== "feel"), "the old Bright-Dark x Slow-Fast map is never asked");
  assert.equal(FE.mapWords([8, 5], null), "dark"); assert.equal(FE.mapWords([2, 8], [8, 2]), "starts dark and real, ends bright and fantasy"); assert.equal(FE.mapWords([2, 8], [2, 8]), "bright and fantasy all the way");
  assert.equal(FE.spotWords([8, 8], "heart"), "romantic and funny");
  const fl = new Map([["movie:1", { map: { dot: [2, 5], start: [8, 5] } }], ["movie:2", { map: { dot: [2, 5], start: [2, 5] } }], ["movie:3", { map: { dot: [8, 5], start: [8, 5] } }]].map(([k, f]) => [k, withV3(f)]));
  const rows = [1, 2, 3].map((i) => ({ id: "movie:" + i, title: "T" + i, genres: [], media_type: "movie" }));
  const g = new F.Funnel(rows, { feel: fl });
  g.placeMap("feel", [2, 5], [8, 5]);
  assert.deepEqual(g.alive(), ["movie:1", "movie:2"], "the start puts the darker-starting one first; it never pushes one back");
  assert.equal(g.signals(), 1); assert.ok(g.answers()[0].includes("starts dark, ends bright"));
  const back = g.back(); assert.ok(back.map && !back.spots.size && !back.starts.size);
  const h = new F.Funnel(rows, { feel: fl }); h.placeMap("feel", null); assert.equal(h.signals(), 0); assert.equal(h.alive().length, 3, "skipped: nothing moves");
  // a second map only about something new, once its scores are in and the films sit far apart on it
  const sp = new Map(Array.from({ length: 10 }, (_, i) => ["movie:" + i, { map: { dot: [5, 5] }, space: { v: 3, trail: { dot: [5, 5, 5, 5, i % 2 ? 9 : 1, 5, 5, 5], start: [5, 5, 5, 5, 5, 5, 5, 5] } } }]));
  const ids = [...sp.keys()];
  assert.equal(FE.nextMap(ids, sp, ["feel"], ""), "heart"); assert.equal(FE.nextMap(ids, sp, ["feel"], "a funny love story"), null); assert.equal(FE.nextMap(ids, new Map(), ["feel"], ""), null);
}
console.log("opening map ok");
