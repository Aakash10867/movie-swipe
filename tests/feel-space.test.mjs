// node --experimental-strip-types tests/feel-space.test.mjs — the feel space v3: eight plain directions, each number
// meaning exactly its name, with a trail for every map straight from the model's answer
import * as SP from "../supabase/functions/feel/space.ts";
import assert from "node:assert/strict";

assert.equal(SP.SPACE_V, 3);
assert.deepEqual([...SP.DIRS], ["dark", "fantasy", "pace", "complex", "funny", "romance", "tears", "scary"]);
assert.deepEqual(Object.keys(SP.ASK), [...SP.DIRS]);
assert.deepEqual(Object.keys(SP.ASK_EXTRA), [...SP.EXTRA]);
for (const k of [...SP.DIRS, ...SP.EXTRA]) assert.match(SP.ASK[k] ?? SP.ASK_EXTRA[k], /Pins: 1 /, k + " is pinned to films");
assert.match(SP.ASK.fantasy, /superpowers/, "superhero films are high on fantasy");

const o = (d) => Object.fromEntries(SP.DIRS.map((k, j) => [k, d[j]]));
const x = {
  start: o([3, 9, 6, 3, 6, 2, 1, 2]), peak: o([5, 9, 9, 4, 4, 2, 2, 3]), end: o([2, 9, 6, 3, 7, 2, 2, 1]),
  overall: { ...o([3.5, 9, 7.5, 3.5, 5.5, 2, 2, 2]), violent: 7, tense: 6, sad: 2, action: 9, true: 1 },
};
const s = SP.spaceOf(x);
assert.equal(s.v, 3);
assert.deepEqual(s.spots.overall, [3.5, 9, 7.5, 3.5, 5.5, 2, 2, 2]);
assert.deepEqual(s.extra, { violent: 7, tense: 6, sad: 2, action: 9, true: 1 });
// dot = 40% peak, 40% end, 20% overall; a direction that doesn't change stays put
assert.equal(s.trail.dot[2], Math.round((0.4 * 9 + 0.4 * 6 + 0.2 * 7.5) * 10) / 10);
assert.equal(s.trail.start[1], s.trail.peak[1]); assert.equal(s.trail.dot[1], 9);
// clamped to 1-9; a missing main scale means no space; missing extras are left out
assert.equal(SP.spaceOf({ ...x, peak: { ...x.peak, dark: 12 } }).spots.peak[0], 9);
assert.equal(SP.spaceOf({ ...x, end: { ...x.end, scary: null } }), null);
assert.deepEqual(SP.spaceOf({ ...x, overall: o([3.5, 9, 7.5, 3.5, 5.5, 2, 2, 2]) }).extra, {});
// the Groq check's mixed answer keeps the extras it was given
assert.deepEqual(SP.spaceOf({ ...x, overall: o([3, 9, 7, 3, 5, 2, 2, 2]), extra: { violent: 7 } }).extra, { violent: 7 });
// values
assert.equal(SP.valueOf(s, "fantasy"), 9); assert.equal(SP.valueOf(s, "violent"), 7); assert.equal(SP.valueOf(s, "nope"), null);
assert.equal(SP.valueOf({ v: 2, spots: s.spots }, "fantasy"), null, "the old space is not read");
assert.ok(Math.abs(SP.corr([1, 2, 3], [2, 4, 6]) - 1) < 1e-9);
console.log("feel space v3 ok");
