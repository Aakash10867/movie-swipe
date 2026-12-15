// Gemini TTS recordings end with a C2PA metadata block that must not be played as sound (Dec 16 2026)
import assert from "node:assert";
import { cleanClip } from "../usher/talk.js";
const pcm = new Uint8Array(4000).map((_, i) => (i * 37) & 0xff);
const tail = new TextEncoder().encode("C2PA\x1c\x1e\x00\x00\x00\x00\x1e\x1cjumb....c2pa.claim.v2 Created by Google Generative AI");
const data = new Uint8Array(pcm.length + tail.length); data.set(pcm); data.set(tail, pcm.length);
const h = new DataView(new ArrayBuffer(44)); const s = (o, t) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
s(0, "RIFF"); h.setUint32(4, 36 + data.length, true); s(8, "WAVE"); s(12, "fmt "); h.setUint32(16, 16, true); h.setUint16(20, 1, true);
h.setUint16(22, 1, true); h.setUint32(24, 24000, true); h.setUint32(28, 48000, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); s(36, "data"); h.setUint32(40, data.length, true);
const wav = new Uint8Array(44 + data.length); wav.set(new Uint8Array(h.buffer)); wav.set(data, 44);
const out = new DataView(cleanClip(wav.buffer));
assert.strictEqual(out.byteLength, 44 + pcm.length);
assert.strictEqual(out.getUint32(40, true), pcm.length);
assert.strictEqual(out.getUint32(4, true), 36 + pcm.length);
assert.strictEqual(out.getInt16(out.byteLength - 2, true), 0);   // faded out
const clean = new Uint8Array(44 + pcm.length); clean.set(wav.subarray(0, 44)); new DataView(clean.buffer).setUint32(40, pcm.length, true); clean.set(pcm, 44);
assert.strictEqual(cleanClip(clean.buffer), clean.buffer);   // nothing to cut: untouched
console.log("usher-clip ok");
