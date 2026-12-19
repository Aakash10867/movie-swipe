// node --experimental-strip-types tests/feel-second.test.mjs — the second AI's answer mixed one part to Gemini's two
import * as S from "../supabase/functions/feel/second.ts";
import assert from "node:assert/strict";

const keys = ["funny", "edge", "heart", "mind", "romance", "world"];
const ans = (v) => Object.fromEntries(["start", "peak", "end", "overall"].map((m) => [m, Object.fromEntries(keys.map((k) => [k, v]))]));
// a full answer reads back as numbers; a missing or out-of-range value refuses the whole title
assert.deepEqual(S.readAnswer(ans(4), keys).end, [4, 4, 4, 4, 4, 4]);
const bad = ans(4); bad.peak.mind = 12; assert.equal(S.readAnswer(bad, keys), null);
const gap = ans(4); delete gap.end.world; assert.equal(S.readAnswer(gap, keys), null);

// one part second model, two parts Gemini
const gem = { start: [3, 3, 3, 3, 3, 3], peak: [6, 6, 6, 6, 6, 6], end: [2, 2, 2, 2, 2, 2], overall: [4, 4, 4, 4, 4, 4] };
const chk = { start: [3, 3, 3, 3, 3, 3], peak: [9, 9, 9, 9, 9, 9], end: [8, 8, 8, 8, 8, 8], overall: [4, 4, 4, 4, 4, 4] };
const b = S.blendSpots(gem, chk);
assert.deepEqual(b.start, gem.start);       // agreement changes nothing
assert.equal(b.peak[0], 7);                  // 2/3 * 6 + 1/3 * 9
assert.equal(b.end[0], 4);                   // a light ending the second model calls heavy moves a third of the way
assert.ok(b.end.every((v) => v >= 1 && v <= 9));

// first map: the refit's shift (map - place) is kept, so the side-by-side learning survives the mix
const place = { start: [5, 3], peak: [7, 7], end: [4, 4], dot: [5.5, 5] };
const map = { start: [5.5, 3], peak: [7.5, 7], end: [4.5, 4], dot: [6, 5] };   // refit moved it 0.5 darker
const mp = { start: [5, 3], peak: [7, 7], end: [7, 4], overall: [6, 5] };
const m = S.blendMap(place, place, map, mp);
assert.equal(m.place.end[0], 5);                                    // 2/3 * 4 + 1/3 * 7
assert.equal(m.map.end[0], 5.5);                                     // + the 0.5 shift
assert.deepEqual(m.place.start, place.start);
// mixing twice from Gemini's own placement gives the same result (never mixed twice)
const again = S.blendMap(place, m.place, m.map, mp);
assert.deepEqual(again.map, m.map);
console.log("feel second: ok");
