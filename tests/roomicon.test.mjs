// node tests/roomicon.test.mjs — room icon defaults, fallbacks and the fading ▾ hint
import * as RI from "../roomicon.js";
import assert from "node:assert/strict";
assert.equal(RI.defaultEmoji("room-1"), RI.defaultEmoji("room-1"));            // stable per room
assert.ok(RI.DEFAULT_EMOJI.includes(RI.defaultEmoji("anything")));
assert.equal(RI.resolve({ id: "a", icon: { type: "emoji", v: "🦄" } }).v, "🦄");
assert.equal(RI.resolve({ id: "a", icon: { type: "photo", v: "javascript:alert(1)" } }).kind, "emoji"); // only https/blob images
assert.equal(RI.resolve({ id: "a", icon: { type: "sticker", v: "https://x/y.webp", still: "https://x/y.png" } }).sticker, true);
assert.equal(RI.resolve({ id: "a", icon: null }).v, RI.defaultEmoji("a"));
assert.equal(RI.notoChar("2764_fe0f"), "❤️");
assert.equal(RI.initial("  hostel gang"), "H");
assert.equal(RI.hintOpacity(3), 1); assert.equal(RI.hintOpacity(20), 0); assert.ok(RI.hintOpacity(17) > 0 && RI.hintOpacity(17) < 1);
assert.equal(RI.ago(new Date(Date.now() - 30e3).toISOString()), "just now");
assert.equal(RI.resolve({ id: "a", icon: { type: "cutout", v: "https://x/c.webp" } }).clear, true);
assert.equal(RI.resolve({ id: "a", icon: { type: "photo", v: "https://x/p.webp" } }).clear, false);
{ const w = 4, h = 3, d = new Uint8ClampedArray(w * h * 4); d[(1 * w + 2) * 4 + 3] = 255; d[(2 * w + 1) * 4 + 3] = 255;
  assert.deepEqual(RI.alphaBox(d, w, h), { x: 1, y: 1, w: 2, h: 2 }); assert.equal(RI.alphaBox(new Uint8ClampedArray(48), 4, 3), null); }
console.log("roomicon: all good");
