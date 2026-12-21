// askJson (Dec 21 2026, owner: "build mechanisms to handle when gemini stops answering too. Reasons of not answering are various")
// One call that asks for a JSON answer and keeps going when a model doesn't answer. Every failure is sorted by kind, and
// each kind gets its own handling:
//   overloaded (503/500/502/504, Google's "high demand")  model rests 30 s here, next model now
//   minute_limit (429 per minute, or our own pacer full)  model rests until the next minute, next model now
//   day_limit (429 per day)                               model rests until Google's day ends (Pacific midnight)
//   retired (404)                                         model rests a day
//   auth (401/403, a bad or blocked key)                  model rests an hour (gfetch already tries the other keys)
//   timeout / network                                     next model now (a slow model may be fine on the next call)
//   blocked (safety stop, no answer) / empty              next model now (another model may answer the same prompt)
//   bad_json (cut short or not JSON)                      same model once more with a stricter ask, then next model
//   bad_request (400)                                     next model now
// Gemini models go first (gfetch spreads them over every key); when all of them fail, Groq models answer instead
// (GROQ_API_KEY, separate free quota). When everything fails inside the time budget it throws, with every try listed,
// and the caller says so plainly.
import { gfetch, GEMINI_KEYS } from "./gemini.ts";

export type Kind = "overloaded" | "minute_limit" | "day_limit" | "retired" | "auth" | "timeout" | "network" | "blocked" | "empty" | "bad_json" | "bad_request" | "other";
export type Try = { model: string; kind: Kind | "ok" | "resting"; ms: number; note?: string };
// the last calls' tries, newest last (for tests and logs; at most 60 kept)
export const recent: Try[][] = [];
const keepTries = (t: Try[]) => { recent.push(t); if (recent.length > 60) recent.shift(); };
const rest = new Map<string, number>(); // model -> time it can be asked again (this instance)
const GROQ_KEY = (Deno.env.get("GROQ_API_KEY") || "").trim();

function pacificMidnight(): number {
  const now = new Date();
  const p = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const next = new Date(p); next.setHours(24, 0, 30, 0);
  return now.getTime() + (next.getTime() - p.getTime());
}
const restFor: Partial<Record<Kind, () => number>> = {
  overloaded: () => Date.now() + 30_000,
  minute_limit: () => (Math.floor(Date.now() / 60_000) + 1) * 60_000 + 1_000,
  day_limit: pacificMidnight,
  retired: () => Date.now() + 24 * 3600_000,
  auth: () => Date.now() + 3600_000,
};
function kindOfStatus(status: number, body: string): Kind {
  if (status === 429) return /PerDay|per day|daily|for the day/i.test(body) ? "day_limit" : "minute_limit";
  if (status === 503 || status === 500 || status === 502 || status === 504) return "overloaded";
  if (status === 404) return "retired";
  if (status === 401 || status === 403) return "auth";
  if (status === 400 || status === 413 || status === 422) return /json_validate|failed_generation/i.test(body) ? "bad_json" : "bad_request";
  return "other";
}
export function parseJson(text: string) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const m = text.match(/[\[{][\s\S]*[\]}]/);
  if (m) return JSON.parse(m[0]);
  throw new Error("bad json");
}
class Fail extends Error { constructor(public kind: Kind, msg: string) { super(msg); } }

async function gemini(model: string, prompt: string, temperature: number, signal: AbortSignal): Promise<any> {
  const gemma = model.startsWith("gemma");
  let r: Response;
  try {
    r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_KEYS[0] ?? ""}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal,
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt + (gemma ? "\nReply with the JSON only." : "") }] }],
        generationConfig: { temperature, ...(gemma ? {} : { responseMimeType: "application/json" }) } }),
    });
  } catch (e) { throw new Fail(/timed? ?out|abort/i.test(String((e as Error)?.name) + String(e)) ? "timeout" : "network", String(e).slice(0, 120)); }
  if (!r.ok) { const body = await r.text(); throw new Fail(kindOfStatus(r.status, body), `${r.status} ${body.slice(0, 120)}`); }
  const d = await r.json();
  const c = d.candidates?.[0];
  if (d.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCKLIST|RECITATION|SPII/.test(c?.finishReason ?? "")) throw new Fail("blocked", d.promptFeedback?.blockReason ?? c?.finishReason);
  const text = c?.content?.parts?.map((p: any) => p.thought ? "" : (p.text ?? "")).join("") ?? "";
  if (!text.trim()) throw new Fail("empty", c?.finishReason ?? "no text");
  try { return parseJson(text); } catch { throw new Fail("bad_json", `${c?.finishReason ?? ""} ${text.slice(0, 80)}`); }
}
async function groq(model: string, prompt: string, temperature: number, signal: AbortSignal, strict: boolean): Promise<any> {
  if (!GROQ_KEY) throw new Fail("auth", "no Groq key");
  let r: Response;
  try {
    r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", signal, headers: { "Content-Type": "application/json", Authorization: `Bearer ${GROQ_KEY}` },
      // json mode makes Groq refuse a reply that isn't valid JSON; the second try goes without it and is parsed here
      body: JSON.stringify({ model, temperature, max_completion_tokens: 4000, messages: [{ role: "user", content: prompt + "\nReply with the JSON only." }],
        ...(strict ? {} : { response_format: { type: "json_object" } }), ...(/gpt-oss/.test(model) ? { reasoning_effort: "low" } : {}), ...(/qwen/.test(model) ? { reasoning_effort: "none" } : {}) }),
    });
  } catch (e) { throw new Fail(/timed? ?out|abort/i.test(String((e as Error)?.name) + String(e)) ? "timeout" : "network", String(e).slice(0, 120)); }
  if (!r.ok) {
    const body = await r.text(), k = kindOfStatus(r.status, body);
    if (k === "minute_limit" || k === "day_limit") { const s = Number(r.headers.get("retry-after") || 0); if (s) rest.set(model, Date.now() + Math.min(s, 24 * 3600) * 1000); }
    throw new Fail(k, `${r.status} ${body.slice(0, 120)}`);
  }
  const d = await r.json();
  const text = String(d.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "");
  if (!text.trim()) throw new Fail("empty", d.choices?.[0]?.finish_reason ?? "no text");
  try { return parseJson(text); } catch { throw new Fail("bad_json", `${d.choices?.[0]?.finish_reason ?? ""} ${text.slice(0, 80)}`); }
}

// gpt-oss-120b first (tested Dec 21: read everyday asks like Gemini); Qwen last, since the nightly Feel check uses its quota
export const GROQ_BACKUP = ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"];

// simulate: kinds to pretend for models whose name starts with a key (tests only), e.g. { "gemini": "overloaded" }
export async function askJson(prompt: string, o: { gemini: string[]; groq?: string[]; timeout?: number; budget?: number; temperature?: number; simulate?: Record<string, Kind> } ):
  Promise<{ out: any; model: string; tries: Try[] }> {
  const timeout = o.timeout ?? 15000, until = Date.now() + (o.budget ?? 40000), temperature = o.temperature ?? 0.3;
  const chain = [...o.gemini.map((m) => ({ m, g: true })), ...(o.groq ?? GROQ_BACKUP).map((m) => ({ m, g: false }))];
  const tries: Try[] = [];
  // slow Gemini models must not eat the whole budget: part of it is kept for the backup (a third, at most 10 s)
  const keep = (o.groq ?? GROQ_BACKUP).length && GROQ_KEY ? Math.min(10000, ((o.budget ?? 40000)) / 3) : 0;
  for (const { m, g } of chain) {
    if ((rest.get(m) ?? 0) > Date.now()) { tries.push({ model: m, kind: "resting", ms: 0 }); continue; }
    if (g && until - Date.now() - keep < 2000) { tries.push({ model: m, kind: "timeout", ms: 0, note: "time kept for the backup" }); continue; }
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = (g ? until - keep : until) - Date.now();
      if (left < 2000) { tries.push({ model: m, kind: "timeout", ms: 0, note: "out of time" }); keepTries(tries); throw Object.assign(new Error("no model: " + tries.map((t) => `${t.model} ${t.kind}`).join(" | ")), { tries }); }
      const t0 = Date.now();
      try {
        const sim = Object.entries(o.simulate ?? {}).find(([p]) => m.startsWith(p) || (p === "groq" && !g))?.[1];
        if (sim) throw new Fail(sim, "simulated");
        const strict = attempt > 0;
        const p = strict ? prompt + "\nYour last answer was not valid JSON. Reply with valid JSON only, nothing else." : prompt;
        const out = g ? await gemini(m, p, temperature, AbortSignal.timeout(Math.min(timeout, left))) : await groq(m, p, temperature, AbortSignal.timeout(Math.min(timeout, left)), strict);
        tries.push({ model: m, kind: "ok", ms: Date.now() - t0 });
        keepTries(tries);
        return { out, model: m, tries };
      } catch (e) {
        const kind: Kind = e instanceof Fail ? e.kind : "other";
        tries.push({ model: m, kind, ms: Date.now() - t0, note: String((e as Error).message).slice(0, 100) });
        const r = restFor[kind]; if (r && !(e as Error).message.startsWith("simulated")) rest.set(m, Math.max(rest.get(m) ?? 0, r()));
        if (kind === "bad_json" && attempt === 0) continue; // once more, stricter
        break;
      }
    }
  }
  keepTries(tries);
  console.error("askJson no model:", tries.map((t) => `${t.model} ${t.kind}`).join(" | "));
  throw Object.assign(new Error("no model: " + tries.map((t) => `${t.model} ${t.kind}`).join(" | ")), { tries });
}
