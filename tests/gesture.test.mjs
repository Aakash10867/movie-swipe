// node tests/gesture.test.mjs — swipe direction and the three-way "seen it" split
import { dirOf, seenVerdict } from "../gesture.js";
import assert from "node:assert/strict";
assert.equal(dirOf(150, 10, 100), "right");
assert.equal(dirOf(-150, 10, 100), "left");
assert.equal(dirOf(5, 150, 100), "down");
assert.equal(dirOf(0, -150, 100), "up");
assert.equal(seenVerdict(0, -150), "meh");
assert.equal(seenVerdict(-40, -150), "meh");      // ~15° thumb drift still counts as meh
assert.equal(seenVerdict(80, -150), "liked");     // ~28° right
assert.equal(seenVerdict(-80, -150), "nope");     // ~28° left
assert.equal(seenVerdict(160, -150), null);       // past 45° → it's a WANT, not a rating
assert.equal(seenVerdict(0, 150), null);
assert.equal(seenVerdict(0, -20, 25), null);      // too short to count
console.log("gesture: all good");
