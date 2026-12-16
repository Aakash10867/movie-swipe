// node tests/first-good.test.mjs — Gemini: first good answer wins, a slow call gets a copy, a failure moves on
// (bundles supabase/functions/_shared/gemini.ts with esbuild if it's around; skips quietly otherwise)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const esb = ["/tmp/node_modules/.bin/esbuild", join(here, "../node_modules/.bin/esbuild")].find(existsSync);
if (!esb) { console.log("first-good: skipped (no esbuild)"); process.exit(0); }
const out = join(mkdtempSync(join(tmpdir(), "fg-")), "g.mjs");
execFileSync(esb, [join(here, "../supabase/functions/_shared/gemini.ts"), "--format=esm", `--outfile=${out}`, "--log-level=error"]);
globalThis.Deno = { env: { get: () => "" } };
const { firstGood } = await import(pathToFileURL(out).href);
const wait = (ms, signal, v, fail) => new Promise((res, rej) => { const t = setTimeout(() => fail ? rej(new Error(fail)) : res(v), ms); signal.addEventListener("abort", () => { clearTimeout(t); rej(new Error("aborted")); }); });
let calls = [];
let r = await firstGood(["a", "b"], (m, s) => { calls.push(m); return m === "a" ? wait(10, s, 0, "503") : wait(10, s, "B"); }, { hedgeMs: 1000 });
assert.deepEqual([r.model, r.out, calls], ["b", "B", ["a", "b"]]);
calls = []; let n = 0; const t0 = Date.now();
r = await firstGood(["a", "b"], (m, s) => { calls.push(m); n++; return n === 1 ? wait(2000, s, "slow") : wait(50, s, "fast"); }, { hedgeMs: 100 });
assert.equal(r.out, "fast"); assert.deepEqual(calls, ["a", "a"]); assert.ok(Date.now() - t0 < 500);
await assert.rejects(firstGood(["a", "b"], (m, s) => wait(5, s, 0, "x" + m), { hedgeMs: 1000 }), /a: xa \| b: xb/);
r = await firstGood(["a", "b"], (m, s) => m === "a" ? wait(5000, s, "never") : wait(10, s, "B"), { hedgeMs: 10000, maxMs: 100 });
assert.equal(r.out, "B");
await assert.rejects(firstGood([], () => 1), /no model/);
console.log("first-good: all good");
