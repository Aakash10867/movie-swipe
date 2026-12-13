// One pool of Gemini API keys for every edge function.
// Secrets: GEMINI_API_KEY, plus optional GEMINI_API_KEY_2 … GEMINI_API_KEY_5 (same names usher-token uses).
// Keys only add quota if each comes from a different Google Cloud project: limits are per project, per model.
//
// gfetch() is a drop-in for fetch() on Gemini URLs. It strips any ?key= from the URL, sends the key as a header,
// starts each call on the next key in turn (spreads load), and on 429 retries the same request on the other keys.
// A key that hit 429 for a model is skipped for that model for a minute (an hour if the message says the daily
// limit). Only when every key is out does the caller see the 429, so its own model fallback still works.

export const GEMINI_KEYS: string[] = [...new Set(
  ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEY_4", "GEMINI_API_KEY_5"]
    .map((k) => (Deno.env.get(k) || "").trim()).filter(Boolean),
)];

let next = 0;
const resting = new Map<string, number>(); // `${keyIndex}|${model}` -> time it can be tried again

function slot(url: URL, body: unknown): string {
  const m = url.pathname.match(/models\/([^:/]+)/);
  if (m) return m[1];
  if (typeof body === "string") { const b = body.match(/"model"\s*:\s*"([^"]+)"/); if (b) return b[1]; }
  return url.pathname.split("/").pop() || "any";
}

export async function gfetch(input: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input);
  if (!url.hostname.endsWith("generativelanguage.googleapis.com") || !GEMINI_KEYS.length) return fetch(input, init);
  url.searchParams.delete("key");
  const model = slot(url, init.body);
  const n = GEMINI_KEYS.length, start = next++ % n;
  const order = Array.from({ length: n }, (_, k) => (start + k) % n);
  // keys still resting go last rather than being dropped, in case they have recovered early
  const now = Date.now();
  order.sort((a, b) => Number((resting.get(`${a}|${model}`) ?? 0) > now) - Number((resting.get(`${b}|${model}`) ?? 0) > now));

  let last: Response | null = null;
  for (const i of order) {
    const headers = new Headers(init.headers);
    headers.set("x-goog-api-key", GEMINI_KEYS[i]);
    const r = await fetch(url.toString(), { ...init, headers });
    if (r.status !== 429) { resting.delete(`${i}|${model}`); return r; }
    const text = await r.text();
    resting.set(`${i}|${model}`, Date.now() + (/day|daily|PerDay/i.test(text) ? 3600_000 : 60_000));
    console.log(`gemini key ${i + 1}/${n} hit 429 on ${model}${n > 1 ? ", trying next key" : ""}`);
    last = new Response(text, { status: 429, statusText: r.statusText, headers: r.headers });
  }
  return last!;
}
