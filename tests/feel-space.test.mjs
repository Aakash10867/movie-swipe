// node --experimental-strip-types tests/feel-space.test.mjs — the feel space formula: Mood and Pace kept as they are,
// the other six made independent of them and of each other, each staying close to its plain scale
import * as SP from "../supabase/functions/feel/space.ts";
import assert from "node:assert/strict";

// synthetic catalogue: 8 plain values on 1-9 that move together like real films (laughs against mood, edge with mood)
let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const clamp = (v) => Math.min(9, Math.max(1, v));
const make = (n) => Array.from({ length: n }, () => {
  const mood = gauss(), pace = gauss(), own = Array.from({ length: 6 }, gauss);
  const laughs = -0.7 * mood + 0.5 * own[0], edge = 0.7 * mood + 0.4 * pace + 0.5 * own[1], heart = -0.4 * pace + own[2];
  const mind = 0.6 * mood + 0.7 * own[3], romance = -0.3 * pace + own[4], world = 0.35 * pace + own[5];
  return [mood, pace, laughs, edge, heart, mind, romance, world].map((v) => clamp(5 + 1.6 * v));
});
const fitRows = make(400), testRows = make(400);
const w = SP.fitSpace(fitRows);
const col = (rows, j) => rows.map((r) => r[j]);
// every pair but Mood with Pace, which is the map's own pair and stays as the map shows it
const maxPair = (Z) => { let m = 0; for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) if (a + b > 1) m = Math.max(m, Math.abs(SP.corr(col(Z, a), col(Z, b)))); return m; };

const plainMax = maxPair(testRows);
const zFit = fitRows.map((r) => SP.applySpace(w, r)), zTest = testRows.map((r) => SP.applySpace(w, r));
assert.ok(plainMax > 0.5, "the plain values move together: " + plainMax.toFixed(2));
assert.ok(maxPair(zFit) < 0.02, "independent where fitted: " + maxPair(zFit).toFixed(3));
assert.ok(maxPair(zTest) < 0.2, "and on titles it never saw: " + maxPair(zTest).toFixed(2));
// Mood and Pace stay exactly the map's own (just in standard units)
assert.ok(SP.corr(col(zTest, 0), col(testRows, 0)) > 0.999 && SP.corr(col(zTest, 1), col(testRows, 1)) > 0.999);
// each of the six stays close to its plain scale
for (let j = 2; j < 8; j++) assert.ok(SP.corr(col(zTest, j), col(testRows, j)) > 0.4, SP.DIRS[j] + " keeps its meaning");
// eigen check
const { values } = SP.eigSym([[2, 1], [1, 2]]); assert.deepEqual(values.map((v) => Math.round(v)).sort(), [1, 3]);
// a saved feel's plain values
assert.deepEqual(SP.plainOf({ map: { dot: [3, 7] }, funny: 8, space: { raw: { edge: 8, heart: 3, mind: 3, romance: 6, world: 6 } } }), [3, 7, 8, 8, 3, 3, 6, 6]);
assert.equal(SP.plainOf({ map: { dot: [3, 7] }, funny: 8 }), null, "no new scales yet: nothing");
assert.equal(SP.NEW.length, 5);
console.log("feel space ok: plain max |r|", plainMax.toFixed(2), "-> new titles", maxPair(zTest).toFixed(2));
