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
import { throwDir, throwTime, progress, speed2 } from "../gesture.js";
assert.equal(throwDir(150, 10), "right");                 // slow drag past the line
assert.equal(throwDir(60, 5), null);                       // slow, short: springs back
assert.equal(throwDir(60, 5, 900, 0), "right");            // short but a quick flick
assert.equal(throwDir(-50, 4, -1200, 0), "left");
assert.equal(throwDir(0, -45, 0, -800), "up");
assert.equal(throwDir(60, 5, -900, 0), null);              // flicked the other way
assert.equal(throwDir(20, 0, 2000, 0), null);              // a twitch, not a flick
assert.equal(throwDir(140, 0, -1000, 0), null);            // dragged far, thrown back to the middle
assert.equal(throwDir(140, 0, -300, 0), "right");          // a little wobble back still counts
assert.equal(throwTime(3000), 0.2);
assert.equal(throwTime(100), 0.32);
assert.equal(throwTime(20000), 0.16);
assert.equal(progress(50, 0), 0.5); assert.equal(progress(0, -300), 1);
assert.deepEqual(speed2([{ x: 0, y: 0, t: 0 }, { x: 50, y: -10, t: 50 }]), { vx: 1000, vy: -200 });
console.log("throws: all good");
