// node tests/usher-brief.test.mjs — Usher's memory: notes, limits, stable shortlist, question counting
import * as B from "../usher/brief.js";
import assert from "node:assert/strict";
const c = (n, extra = {}) => ({ id: "movie:" + n, media_type: "movie", title: "T" + n, year: 2015, genres: ["Drama"], original_language: "en", ...extra });
const b = B.newBrief();
B.applyPatch(b, { note: "something slow-burn and twisty, like Prisoners" });
B.applyPatch(b, { note: "nothing too gory", never_genres: ["Horror"] });
assert.equal(B.notesForPicker(b).length, 2);
assert.match(B.limitsText(b), /no Horror/);
let out = B.choose(b, [c(1), c(2), c(3, { genres: ["Horror"] }), c(4), c(5, { wildcard: true })], new Set(["movie:2"]));
assert.deepEqual(out.map((x) => x.id), ["movie:1", "movie:4", "movie:5"]);   // horror and watched filtered, wildcard last
assert.ok(out.at(-1).wildcard);
// refine: kept titles stay first, new ones fill in, nothing already shown comes back
out = B.choose(b, [c(1, { keep: true }), c(4), c(6), c(7), c(8, { wildcard: true })]);
assert.deepEqual(out.map((x) => x.id), ["movie:1", "movie:6", "movie:7", "movie:8"]);
B.applyPatch(b, { reject_ids: ["movie:1"] }); assert.ok(!b.shortlist.includes("movie:1"));
B.applyPatch(b, { fresh_start: true }); assert.equal(b.notes.length, 0); assert.equal(b.shortlist.length, 0); assert.match(B.limitsText(b), /Horror/);
const qs = B.startQuestions(3); B.asked(qs, "Q1?", ["a", "b"]); B.answered(qs); B.answered(qs);   // double answer counts once
assert.equal(B.questionsLeft(qs), 2);
// (Dec 16 2026) the core ask: what they came for survives any number of answers and Keep going, and goes first to the picker
const k = B.newBrief();
B.applyPatch(k, { note: "an absurd comedy about a group of idiots", core: true });
for (let i = 0; i < 20; i++) B.applyPatch(k, { note: `Question ${i}? → answer ${i}` });
B.applyPatch(k, { note: "Not quite right about A, B, C: Not the story I want" });
const pn = B.notesForPicker(k);
assert.match(pn[0], /^CORE ASK .*absurd comedy about a group of idiots/);
assert.ok(pn.length <= 13 && pn.at(-1).startsWith("NOW: Not quite right"));
assert.equal(pn.filter((x) => x.includes("absurd comedy")).length, 1);   // not twice
assert.match(B.describe(k), /what they came for: an absurd comedy/);
assert.ok(B.clashesWithAsk(k, "Comedy") && !B.clashesWithAsk(k, "Horror"));
B.applyPatch(k, { note: "and nothing older than 2015", core: true });   // more of the wish, said while the wall filled
assert.match(B.askText(k), /idiots and nothing older/);
B.applyPatch(k, { fresh_start: true, note: "a slow romance", core: true });   // only a new start replaces it
assert.equal(B.askText(k), "a slow romance");
assert.equal(B.notesForPicker(B.newBrief()).length, 0);
console.log("usher brief: all good");

// (Dec 21 2026) what they ask for is firm: genre, pace, big laughs, and no rom-coms when they asked for a comedy
{
  const b = B.newBrief(); B.applyPatch(b, B.readAsk("high energy, fast paced comedy, I want to laugh my ass out"));
  assert.match(B.limitsText(b), /only Comedy; fast-paced; big laughs; not romance-led/);
  const f = (dot, funny, base = {}) => ({ map: { dot }, funny, base });
  assert.ok(B.passesHard(b, { genres: ["Comedy"] }, f([3.2, 6.4], 9)));                       // The Hangover
  assert.ok(B.passesHard(b, { genres: ["Comedy", "Romance", "Family"] }, f([1.9, 7], 9)));     // Andaz Apna Apna: tagged Romance, not romance-led
  assert.ok(!B.passesHard(b, { genres: ["Comedy", "Romance"] }, f([2.1, 4.4], 7, { Romantic: 2 })));   // 50 First Dates
  assert.ok(!B.passesHard(b, { genres: ["Comedy"] }, f([1, 8.2], 6)));                        // not big laughs
  assert.ok(!B.passesHard(b, { genres: ["Thriller"] }, f([5, 8], 2)));                        // not a comedy
  assert.ok(B.passesHard(b, { genres: ["Comedy"] }) && B.unsure(b, { genres: ["Comedy"] }));   // no feel yet: let in, behind
  B.applyPatch(b, { allow_genres: ["Romance"] }); assert.doesNotMatch(B.limitsText(b), /romance-led/);
  B.applyPatch(b, { pace: null, laughs: false, need_genres: [] }); assert.equal(B.limitsText(b), "");
  assert.deepEqual(B.readAsk("no comedy please"), {});
  assert.deepEqual(B.readAsk("a romantic comedy").need_genres, ["Comedy", "Romance"]);
}
