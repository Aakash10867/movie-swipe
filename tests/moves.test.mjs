// node tests/moves.test.mjs — when a dragged sheet closes, the rubber band, and finger speed
import { sheetDismiss, rubber, speed } from "../moves.js";
import assert from "node:assert/strict";
assert.equal(sheetDismiss(0, 2000, 600), false);     // not pulled down at all
assert.equal(sheetDismiss(40, 900, 600), true);      // short quick flick
assert.equal(sheetDismiss(8, 900, 600), false);      // a twitch, not a flick
assert.equal(sheetDismiss(100, 0, 600), false);      // slow, less than a quarter
assert.equal(sheetDismiss(160, 0, 600), true);       // slow, past a quarter
assert.equal(sheetDismiss(120, 0, 400), true);       // short sheet: a quarter is 100 px
assert.equal(sheetDismiss(200, -400, 600), false);   // thrown back up
assert.equal(rubber(50), 50);
assert.ok(rubber(-100) < 0 && rubber(-100) >= -28);
assert.equal(Math.round(speed([{ y: 0, t: 0 }, { y: 50, t: 50 }, { y: 100, t: 100 }])), 1000);
assert.equal(Math.round(speed([{ y: 0, t: 0 }, { y: 10, t: 300 }, { y: 30, t: 350 }])), 400); // only the last ~100 ms count
assert.equal(speed([{ y: 5, t: 1 }]), 0);
console.log("moves: all good");
import { pullOf, PULL_AT } from "../moves.js";
assert.equal(pullOf(-20), 0);
assert.equal(pullOf(50), 30);
assert.ok(pullOf(140) > PULL_AT && pullOf(140) < 90);      // a firm pull passes the line
assert.ok(pullOf(400) < 120);                               // and it resists after that
console.log("pull: all good");
