// One pool of Gemini API keys for every edge function.
// Secrets: GEMINI_API_KEY, plus optional GEMINI_API_KEY_2 … GEMINI_API_KEY_5 (same names usher-token uses).
// Keys only add quota if each comes from a different Google Cloud project: limits are per project, per model.
//
// gfetch() is a drop-in for fetch() on Gemini URLs. It strips any ?key= from the URL and sends the key as a header.
//
// Pacing (Dec 16): every function shares one counter in the database (gemini_usage, via the gemini_reserve RPC) of
// how much each key has used per model this minute and today (Google's day, Pacific time). Before a call, the
// counter picks a key that still has room under that model's requests-per-minute, tokens-per-minute and
// requests-per-day limits (kept a little under Google's numbers). A batch of embeddings counts one request per text
// per minute and one call per day.
// When no key has room, gfetch answers 429 itself at once (no wasted call), so the caller's own fallback runs:
// a refill stores its cards without fingerprints, a text call moves on to the next model.
// If Google still answers 429, the full reason is logged and that key is marked full for the minute (or the day).
// Models not in LIMITS, or a database hiccup, fall back to the old round-robin with retry on 429.

export const GEMINI_KEYS: string[] = [...new Set(
  ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEY_4", "GEMINI_API_KEY_5"]
    .map((k) => (Deno.env.get(k) || "").trim()).filter(Boolean),
)];

// free-tier limits per key, from Google AI Studio (Dec 16): rpm, tpm, rpd
const LIMITS: [RegExp, number, number, number][] = [
  [/embedding/, 100, 30_000, 1000],
  [/tts/, 3, 10_000, 10],
  [/^gemini-4-hydrogen|^gemini-3\.8-flash|^gemini-3\.6-flash|^gemini-3-flash/, 5, 250_000, 20],
  [/^gemini-3\.5-flash-lite|^gemini-3\.1-flash-lite/, 15, 250_000, 500],
  [/^gemini-2\.5-flash-lite/, 10, 250_000, 20],
  [/^gemma-4/, 30, 16_000, 14_400],
];
const MARGIN = 0.9; // stay under each limit; Google's own counter and ours never line up exactly
function limitsFor(model: string) {
  if (/live|native-audio/.test(model)) return null;
  const hit = LIMITS.find(([re]) => re.test(model));
  // small limits are used as they are (a margin would cost a whole request)
  return hit ? { rpm: hit[1] <= 10 ? hit[1] : Math.floor(hit[1] * MARGIN), tpm: Math.floor(hit[2] * MARGIN), rpd: hit[3] <= 20 ? hit[3] : Math.floor(hit[3] * 0.95) } : null;
}

let next = 0;
const resting = new Map<string, number>(); // `${keyIndex}|${model}` -> time it can be tried again (fallback path only)

function slot(url: URL, body: unknown): string {
  const m = url.pathname.match(/models\/([^:/]+)/);
  if (m) return m[1];
  if (typeof body === "string") { const b = body.match(/"model"\s*:\s*"([^"]+)"/); if (b) return b[1]; }
  return url.pathname.split("/").pop() || "any";
}

// how many requests and tokens this call counts for (tokens ≈ characters / 4)
// (a batch counts one request per text per minute, but one call toward the daily limit)
function cost(url: URL, body: unknown): { reqs: number; toks: number; dreqs: number } {
  const s = typeof body === "string" ? body : "";
  if (/:batchEmbedContents$/.test(url.pathname)) {
    try {
      const reqs = JSON.parse(s).requests ?? [];
      const chars = reqs.reduce((a: number, r: any) => a + (r?.content?.parts ?? []).reduce((b: number, p: any) => b + String(p?.text ?? "").length, 0), 0);
      return { reqs: Math.max(1, reqs.length), toks: Math.ceil(chars / 4), dreqs: 1 };
    } catch { /* fall through */ }
  }
  return { reqs: 1, toks: Math.ceil(s.length / 4), dreqs: 1 };
}

const SB = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, ""), SR = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
let pacerDownUntil = 0;
async function rpc(name: string, args: Record<string, unknown>): Promise<any> {
  if (!SB || !SR || Date.now() < pacerDownUntil) throw new Error("pacer off");
  try {
    const r = await fetch(`${SB}/rest/v1/rpc/${name}`, {
      method: "POST", headers: { "Content-Type": "application/json", apikey: SR, Authorization: `Bearer ${SR}` }, body: JSON.stringify(args),
      signal: AbortSignal.timeout(3000),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`${name} ${r.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null; // a function that returns nothing (gemini_full) answers with an empty body
  } catch (e) { pacerDownUntil = Date.now() + 30_000; console.error("gemini pacer", String(e)); throw e; }
}

// Google's 429 body says which quota ran out (QuotaFailure violations). Returns a readable reason and whether it's the daily one.
function why429(text: string): { reason: string; daily: boolean } {
  try {
    const e = JSON.parse(text).error ?? {};
    const v = (e.details ?? []).flatMap((d: any) => d.violations ?? []);
    const retry = (e.details ?? []).find((d: any) => d.retryDelay)?.retryDelay;
    const ids = v.map((x: any) => [x.quotaId, x.quotaMetric?.split("/").pop(), x.quotaValue && `limit ${x.quotaValue}`].filter(Boolean).join(" ")).join("; ");
    const reason = `${ids || String(e.message ?? "").slice(0, 300)}${retry ? ` (retry in ${retry})` : ""}`;
    return { reason, daily: /PerDay/i.test(ids) || (!ids && /day|daily/i.test(String(e.message ?? ""))) };
  } catch { return { reason: text.slice(0, 300), daily: /PerDay|daily/i.test(text) }; }
}

// (Dec 16 2026) gemini-3.5-flash-lite answered 503 on every call for a day, so each AI step paid for a failed call before the
// next model. A model that answers 503 (overloaded) or 404 (retired) is marked down for every function and key for a while,
// and calls to it are answered here at once without going to Google.
// (Dec 21 2026) 15 minutes was too long: one spike of "high demand" took a model away from every function for a quarter
// hour, and Usher said it was busy all that time. Overload spikes usually pass in seconds, so a model now rests 10 seconds (one 503 used to block a model for everyone even when the next call would land).
const DOWN_FOR = { 503: 10, 404: 24 * 3600 } as Record<number, number>;
const down = (model: string) => new Response(JSON.stringify({ error: { code: 503, status: "UNAVAILABLE", message: `paced: ${model} is down right now` } }),
  { status: 503, headers: { "Content-Type": "application/json" } });

const full = (model: string, why: string) => new Response(JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: `paced: every key is full for ${model} (${why})` } }),
  { status: 429, headers: { "Content-Type": "application/json" } });

export async function gfetch(input: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input);
  if (!url.hostname.endsWith("generativelanguage.googleapis.com") || !GEMINI_KEYS.length) return fetch(input, init);
  url.searchParams.delete("key");
  const model = slot(url, init.body);
  const n = GEMINI_KEYS.length, start = next++ % n;
  const lim = /:(generateContent|streamGenerateContent|batchEmbedContents|embedContent)$/.test(url.pathname) ? limitsFor(model) : null;
  const send = (i: number) => { const headers = new Headers(init.headers); headers.set("x-goog-api-key", GEMINI_KEYS[i]); return fetch(url.toString(), { ...init, headers }); };

  if (lim) {
    const { reqs, toks, dreqs } = cost(url, init.body);
    try {
      for (let tries = 0; tries < n; tries++) {
        const i = await rpc("gemini_reserve", { p_model: model, p_nkeys: n, p_start: start, p_reqs: reqs, p_toks: toks, p_rpm: lim.rpm, p_tpm: lim.tpm, p_rpd: lim.rpd, p_dreqs: dreqs });
        if (i === -2) return down(model);
        if (typeof i !== "number" || i < 0) return full(model, `${reqs} request${reqs > 1 ? "s" : ""}, ~${toks} tokens`);
        const r = await send(i);
        if (DOWN_FOR[r.status] && !/embed/i.test(model)) {
          const text = await r.text();
          console.log(`gemini ${model} answered ${r.status}, skipping it for a while: ${text.slice(0, 200)}`);
          await rpc("gemini_down_mark", { p_model: model, p_seconds: DOWN_FOR[r.status], p_why: `${r.status} ${text.slice(0, 200)}` }).catch(() => {});
          return new Response(text, { status: r.status, statusText: r.statusText, headers: r.headers });
        }
        if (r.status !== 429) return r;
        const text = await r.text(), w = why429(text);
        console.log(`gemini key ${i + 1}/${n} hit 429 on ${model}: ${w.reason}`);
        await rpc("gemini_full", { p_idx: i, p_model: model, p_daily: w.daily }).catch(() => {});
        if (tries === n - 1) return new Response(text, { status: 429, statusText: r.statusText, headers: r.headers });
      }
    } catch { /* pacer unavailable: old rotation below */ }
  }

  const order = Array.from({ length: n }, (_, k) => (start + k) % n);
  // keys still resting go last rather than being dropped, in case they have recovered early
  const now = Date.now();
  order.sort((a, b) => Number((resting.get(`${a}|${model}`) ?? 0) > now) - Number((resting.get(`${b}|${model}`) ?? 0) > now));
  let last: Response | null = null;
  for (const i of order) {
    const r = await send(i);
    if (r.status !== 429) { resting.delete(`${i}|${model}`); return r; }
    const text = await r.text(), w = why429(text);
    resting.set(`${i}|${model}`, Date.now() + (w.daily ? 3600_000 : 60_000));
    console.log(`gemini key ${i + 1}/${n} hit 429 on ${model}: ${w.reason}${n > 1 ? ", trying next key" : ""}`);
    last = new Response(text, { status: 429, statusText: r.statusText, headers: r.headers });
  }
  return last!;
}

// (Dec 16 2026) Ask the models in order and use the first good answer. If the one being asked is slow (no answer after
// hedgeMs), the same model is asked once more on another key and whichever answers first wins; the other is cancelled.
// A failure moves straight on to the next model. At most two calls run at once, and each call stops after maxMs.
export function firstGood<T>(models: string[], attempt: (model: string, signal: AbortSignal) => Promise<T>,
  opt: { hedgeMs?: number; maxMs?: number } = {}): Promise<{ model: string; out: T }> {
  const hedgeMs = opt.hedgeMs ?? 4000, maxMs = opt.maxMs ?? 25000;
  const queue = [...models], errors: string[] = [], ctrls = new Set<AbortController>(), hedged = new Set<string>();
  let running = 0, done = false, timer: number | undefined;
  return new Promise((resolve, reject) => {
    const finish = () => { done = true; clearTimeout(timer); for (const c of ctrls) c.abort(); };
    const start = (m: string) => {
      const ac = new AbortController(); ctrls.add(ac); running++;
      clearTimeout(timer);
      timer = setTimeout(() => { if (!done && running === 1 && !hedged.has(m)) { hedged.add(m); start(m); } }, hedgeMs);
      attempt(m, AbortSignal.any([ac.signal, AbortSignal.timeout(maxMs)])).then((out) => {
        running--; ctrls.delete(ac);
        if (done) return;
        finish(); resolve({ model: m, out });
      }, (e) => {
        running--; ctrls.delete(ac);
        if (done) return;
        errors.push(`${m}: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
        if (running > 0) return; // the other copy may still answer
        const next = queue.shift();
        if (next) start(next); else { finish(); reject(new Error(errors.join(" | ") || "no model to ask")); }
      });
    };
    const first = queue.shift();
    if (!first) reject(new Error("no model to ask")); else start(first);
  });
}
