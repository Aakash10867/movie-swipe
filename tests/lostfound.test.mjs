import assert from "node:assert/strict";
import { createRecall } from "../usher/lostfound.js";

const r = createRecall({ media: "movie" });
r.remember("a guy is sent on a rocket to another star to save earth, meets an alien");
r.remember("a guy is sent on a rocket to another star to save earth, meets an alien");   // same line twice is kept once
assert.equal(r.memory.length, 1);

const Q1 = { question: "When did it come out?", options: ["Last few years", "Before 2015"], tags: { "movie:1": 0, "movie:2": 1, "movie:3": 0 } };
const Q2 = { question: "Animated or live action?", options: ["Animated", "Live action"], tags: { "movie:1": 1, "movie:2": 1, "movie:3": 1 } };
r.load({ cands: [
  { id: "movie:1", title: "Project Hail Mary", year: 2026, match: 60 },
  { id: "movie:2", title: "Interstellar", year: 2014, match: 55 },
  { id: "movie:3", title: "Arrival", year: 2016, match: 30 },
], questions: [Q2, Q1] });
assert.equal(r.all().length, 3);
assert.equal(r.lead(), null, "nobody clearly leads yet");
const q = r.next();
assert.equal(q.question, Q1.question, "the question that splits them comes first (Q2 splits nothing)");
assert.deepEqual(q.counts, [2, 1]);

r.answer(q, -1);   // not sure: nothing moves
assert.equal(r.cand("movie:2").score, 55);
assert.equal(r.next(), null, "an asked question isn't asked again, and Q2 splits nothing");
assert.ok(r.needSearch());

r.load({ cands: [{ id: "movie:1", title: "Project Hail Mary", year: 2026, match: 62 }, { id: "movie:2", title: "Interstellar", year: 2014, match: 50 }], questions: [Q1] });
assert.equal(r.next(), null, "the server's repeat of an asked question is dropped");
r.load({ cands: [{ id: "movie:1", match: 66 }, { id: "movie:2", match: 50 }], questions: [{ ...Q1, question: "Roughly when?" }] });
const q2 = r.next();
r.answer(q2, 0);
assert.ok(r.cand("movie:2").score < 20, "a mismatch moves it back");
const lead = r.lead();
assert.equal(lead?.id, "movie:1", "Project Hail Mary now clearly leads");

r.ruleOut("movie:1", "");
r.setOff("movie:1", "Story's different");
assert.equal(r.cand("movie:1"), null);
r.load({ cands: [{ id: "movie:1", title: "Project Hail Mary", match: 90 }], questions: [] });
assert.equal(r.cand("movie:1"), null, "a ruled-out title never comes back");
const b = r.body(["Gravity"]);
assert.deepEqual(b.ruled_out, [{ title: "Project Hail Mary", year: 2026, off: "Story's different" }]);
assert.equal(b.media, "movie");
assert.equal(b.answers.length, 2);
assert.deepEqual(b.seen, ["Gravity"]);
console.log("lostfound: all good");

// Dec 16: undo a Not it
{
  const { createRecall } = await import("../usher/lostfound.js");
  const r = createRecall();
  r.remember("hero with three personalities");
  r.load({ cands: [{ id: "movie:1", title: "Anniyan", year: 2005, match: 80 }, { id: "movie:2", title: "Vikram", year: 1986, match: 20 }], questions: [] });
  r.ruleOut("movie:1", "");
  if (r.cand("movie:1")) throw new Error("not ruled out");
  r.unRule("movie:1");
  if (!r.cand("movie:1") || r.lastRuled()) throw new Error("unRule failed");
  if (r.body().ruled_out.length) throw new Error("still ruled");
  console.log("lostfound undo: all good");
}
