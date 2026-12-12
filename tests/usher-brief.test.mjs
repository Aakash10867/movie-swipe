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
console.log("usher brief: all good");
