// Movie Swipe "feel" function: how a title feels to sit through (Dec 18 plan, "How it feels").
// Each title is scored by two separate Gemini passes (3.1 Flash-Lite and 3.5 Flash-Lite) against a fixed ladder of
// reference films. A feeling shows only if both passes put it at "clearly" (2) or stronger, at the lower of the two
// levels; the map spots (start, strongest moment, ending, overall) are the average of both. Saved once in titles.feel,
// shared by every user and room.
//   now   { title_id }   a tap on Feel for a title with nothing saved: both models at once for that one title
//   soon  { ids }        a card sat on top of the deck for 2 s: these join the fast lane, scored within a minute
//   tick  (cron, x-cron) every minute: the fast lane (any time) and the first fill (1-7 AM IST, 2 calls a minute)
// Queue: public.feel_queue (waiting -> one -> done, aside after 3 failures). Calls: public.feel_calls (cap + auto pause).
// Settings: server_keys('feel') = { backfill: bool, paused_until }. The first fill stays off until the 20-title check.
import { createClient } from "npm:@supabase/supabase-js@2";
import { gfetch, GEMINI_KEYS, firstGood } from "../_shared/gemini.ts";
import { AXES, CHECKS, LADDER, WORDS, type Check } from "./vocab.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const GEMINI = GEMINI_KEYS[0] ?? "";

// pass A and pass B. Each pass is stored under its key; B uses the second model, or a stand-in when that one is down
// (gemini-3.5-flash-lite answered 503 for hours on Dec 16 and again Dec 18), so a title never waits on one model.
const PASSES: Record<string, string[]> = { A: ["gemini-3.1-flash-lite"], B: ["gemini-3.5-flash-lite", "gemma-4-31b-it", "gemini-3.1-flash-lite"] };
const MODELS = Object.keys(PASSES);
const FEEL_V = 1;
const BATCH = 5;                // titles per call (plus one check film)
const DAILY_CAP = 950;          // a quarter of the free allowance, in calls per 24 h (taps still go through)
const BACKOFF_MIN = [5, 20, 60];

// ---------- the prompt ----------
const ladderText = Object.entries(LADDER).map(([w, [a, b, c]]) => `${w}: 1 ${a}; 2 ${b}; 3 ${c}`).join("\n");
type T = { id: string; title: string; year: number | null; media_type: string; genres: string[] | null; runtime: number | null; cert: string | null; keywords: string[] | null; overview: string | null; seasons?: number | null };
function line(n: number, t: T | Check) {
  if ("any" in t) return `${n}. ${t.title} (${t.year}), ${t.kind}`;
  const kind = t.media_type === "tv" ? "series (score Season 1 only)" : "film";
  return [`${n}. ${t.title}${t.year ? ` (${t.year})` : ""}, ${kind}`,
    t.genres?.length ? `genres: ${t.genres.join(", ")}` : "", t.runtime ? `${t.runtime} min${t.media_type === "tv" ? " episodes" : ""}` : "",
    t.cert ? `rated ${t.cert}` : "", t.keywords?.length ? `keywords: ${t.keywords.slice(0, 12).join(", ")}` : "",
    t.overview ? `about: ${t.overview.slice(0, 450)}` : ""].filter(Boolean).join(" | ");
}
function prompt(items: (T | Check)[]) {
  return `You rate how films and series FEEL to sit through, for a movie-night app. Be accurate: people pick what to watch from this.

Feelings, a fixed list. Rate each title on every one of them using these levels: 0 not really, 1 a touch, 2 clearly, 3 very.
Each level is pinned to reference films. Place a title by comparing it with these (is it more or less than the reference?), never by guessing a number:
${ladderText}

Two map scales, 1 to 9, also pinned:
heavy (1 light, 9 heavy): ${AXES.heavy}
intense (1 calm, 9 intense): ${AXES.intense}
Give four spots on the map: "start" (how the opening feels), "peak" (the strongest stretch), "end" (how the ending leaves you) and "overall".
For a series, rate Season 1 only, from the first episode to how the season leaves you.

Rules:
- Rate what it is like to watch, not the plot. Never name events, twists, deaths or how it ends.
- Only list feelings rated 1 or more; leave the rest out. Use only words from the list, spelled exactly.
- "known": "well" if you know the title itself well, "blurb" if you are going only on the description below.

Titles:
${items.map((t, i) => line(i + 1, t)).join("\n")}

Answer with JSON only:
{"titles":[{"n":1,"known":"well","start":{"heavy":3,"intense":4},"peak":{"heavy":6,"intense":7},"end":{"heavy":5,"intense":5},"overall":{"heavy":4,"intense":5},"feel":{"Funny":2,"Tender":1}}]}`;
}

// ---------- one Gemini call ----------
class Paced extends Error {} // the pacer said no room (or the model is resting): not a failure, try again later
function parseJson(text: string): any[] {
  const t = text.replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  const pick = (o: any) => Array.isArray(o) ? o : Array.isArray(o?.titles) ? o.titles : Array.isArray(o?.results) ? o.results : o && typeof o === "object" && "n" in o ? [o] : null;
  try { const r = pick(JSON.parse(t)); if (r) return r; } catch { /* fall through */ }
  for (const re of [/\{[\s\S]*\}/, /\[[\s\S]*\]/]) { const m = t.match(re); if (m) { try { const r = pick(JSON.parse(m[0])); if (r) return r; } catch { /* next */ } } }
  throw new Error(`bad json: ${t.slice(0, 160).replace(/\s+/g, " ")}`);
}
const noThink = new Set<string>(); // models that refused a thinking level
// one pass over these items: its models in order (a model that is down or full is skipped at once by the pacer)
async function call(pass: string, items: (T | Check)[], kind: string): Promise<any[]> {
  const text = prompt(items), models = PASSES[pass] ?? [pass];
  let paced = 0;
  try {
    const { model, out } = await firstGood(models, async (m, signal) => {
      const gemma = /^gemma/.test(m), think = /^gemini-3/.test(m) && !noThink.has(m);
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
        method: "POST", signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { temperature: 0.1, ...(gemma ? {} : { responseMimeType: "application/json" }), ...(think ? { thinkingConfig: { thinkingLevel: "low" } } : {}) } }),
      });
      if (!r.ok) {
        const body = (await r.text()).slice(0, 300);
        if (r.status === 400 && /thinking/i.test(body) && think) { noThink.add(m); throw new Error("thinking level refused"); }
        if (/paced:/.test(body)) { paced++; throw new Paced(body); }
        throw new Error(`${r.status} ${body}`);
      }
      const d = await r.json();
      return parseJson((d.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join(""));
    }, { hedgeMs: 6000, maxMs: 45000 });
    await log(model, true, kind, items.length);
    return out;
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (paced >= models.length) throw new Paced(msg); // every model was full or resting: try later, not a failure
    await log(models.join("/"), false, kind, items.length, msg.slice(0, 300));
    throw e;
  }
}
const log = (model: string, ok: boolean, kind: string, n: number, why?: string) =>
  admin.from("feel_calls").insert({ model, ok, kind, n, why: why ?? null }).then(() => {}, () => {});

// ---------- cleaning and combining answers ----------
const clamp9 = (x: unknown) => { const v = Number(x); return Number.isFinite(v) ? Math.min(9, Math.max(1, v)) : null; };
type Spot = [number, number]; // [heavy, intense]
type Pass = { known: "well" | "blurb"; start: Spot; peak: Spot; end: Spot; overall: Spot; feel: Record<string, number> };
function clean(a: any): Pass | null {
  if (!a || typeof a !== "object") return null;
  const spot = (s: any): Spot | null => { const h = clamp9(s?.heavy), i = clamp9(s?.intense); return h == null || i == null ? null : [h, i]; };
  const start = spot(a.start), peak = spot(a.peak), end = spot(a.end), overall = spot(a.overall) ?? (start && peak && end ? [(start[0] + peak[0] + end[0]) / 3, (start[1] + peak[1] + end[1]) / 3] as Spot : null);
  if (!start || !peak || !end || !overall) return null;
  const feel: Record<string, number> = {};
  for (const [w, v] of Object.entries(a.feel ?? {})) {
    const word = WORDS.find((x) => x.toLowerCase() === String(w).toLowerCase().trim()); // off-list words are dropped
    const lv = Math.round(Number(v)); if (word && lv >= 1) feel[word] = Math.min(3, lv);
  }
  return { known: a.known === "blurb" ? "blurb" : "well", start, peak, end, overall, feel };
}
const r1 = (x: number) => Math.round(x * 10) / 10;
const avg = (a: Spot, b: Spot): Spot => [r1((a[0] + b[0]) / 2), r1((a[1] + b[1]) / 2)];
// bright dot = 40% strongest moment, 40% ending, 20% overall (Kahneman's peak-end rule)
const dotOf = (p: Spot, e: Spot, o: Spot): Spot => [r1(0.4 * p[0] + 0.4 * e[0] + 0.2 * o[0]), r1(0.4 * p[1] + 0.4 * e[1] + 0.2 * o[1])];
function combine(a: Pass | null, b: Pass | null) {
  const passes = [a, b].filter(Boolean) as Pass[];
  if (!passes.length) return null;
  // only both passes going on the blurb makes it a guess; one unsure pass is outvoted by one that knows the title
  const low = passes.length < 2 ? passes.some((p) => p.known === "blurb") : passes.every((p) => p.known === "blurb");
  const partial = passes.length < 2;
  // two passes: both at 2+, lower level; low confidence or a single pass: only what is rated 3 (by both)
  const need = low || partial ? 3 : 2;
  const tiles: [string, number, number][] = [];
  for (const w of WORDS) {
    const lv = passes.map((p) => p.feel[w] ?? 0);
    if (lv.every((x) => x >= need)) tiles.push([w, Math.min(...lv), lv.reduce((s, x) => s + x, 0)]);
  }
  tiles.sort((x, y) => y[1] - x[1] || y[2] - x[2]);
  const sp = (k: "start" | "peak" | "end" | "overall") => passes.length > 1 ? avg(passes[0][k], passes[1][k]) : passes[0][k].map(r1) as Spot;
  const start = sp("start"), peak = sp("peak"), end = sp("end"), overall = sp("overall");
  return { map: { start, peak, end, dot: dotOf(peak, end, overall) }, tiles: tiles.slice(0, 6).map(([w, l]) => [w, l]), conf: low ? "blurb" : "well", ...(partial ? { partial: true } : {}) };
}
// the hidden check film: off means the batch is redone once
function checkOk(c: Check, p: Pass | null) {
  if (!p) return false;
  if (!c.any.some((w) => (p.feel[w] ?? 0) >= 2)) return false;
  if (c.heavy && (p.end[0] < c.heavy[0] - 1 || p.end[0] > c.heavy[1] + 1)) return false;
  if (c.intense && (p.end[1] < c.intense[0] - 1 || p.end[1] > c.intense[1] + 1)) return false;
  return true;
}

// ---------- the queue ----------
const TCOLS = "id,title,year,media_type,genres,runtime,cert,keywords,overview,seasons,feel";
const nextNight = () => { // the next 1 AM IST (19:30 UTC)
  const d = new Date(); d.setUTCHours(19, 30, 0, 0); if (d.getTime() <= Date.now()) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString();
};
const istHour = () => new Date(Date.now() + 5.5 * 3600_000).getUTCHours();
async function settings() { const { data } = await admin.from("server_keys").select("value").eq("name", "feel").maybeSingle(); return (data?.value ?? {}) as any; }
async function setSettings(v: any) { await admin.from("server_keys").update({ value: v }).eq("name", "feel"); }
async function callsSince(ms: number, kinds?: string[]) {
  let q = admin.from("feel_calls").select("ok").gte("at", new Date(Date.now() - ms).toISOString());
  if (kinds) q = q.in("kind", kinds);
  const { data } = await q; return data ?? [];
}

async function countSince(ms: number) {
  const { count } = await admin.from("feel_calls").select("id", { count: "exact", head: true }).gte("at", new Date(Date.now() - ms).toISOString());
  return count ?? 0;
}
async function save(id: string, feel: any) {
  await admin.from("titles").update({ feel: { v: FEEL_V, ...feel }, feel_at: new Date().toISOString(), feel_v: FEEL_V }).eq("id", id);
}

// One batch: each title gets the passes it still lacks; both models run at once. Returns how many titles finished.
async function runBatch(rows: any[], kind: string, withCheck = true): Promise<number> {
  const ids = rows.map((r) => r.title_id);
  const { data: ts } = await admin.from("titles").select(TCOLS).in("id", ids);
  const byId = new Map((ts ?? []).map((t: any) => [t.id, t]));
  const passes = new Map<string, Record<string, any>>(rows.map((r) => [r.title_id, { ...(r.passes ?? {}) }]));
  const failed = new Set<string>(); let paced = false;
  await Promise.all(MODELS.map(async (model) => {
    const need = rows.filter((r) => byId.has(r.title_id) && !passes.get(r.title_id)![model]).map((r) => byId.get(r.title_id) as T);
    if (!need.length) return;
    for (let attempt = 0; attempt < 2; attempt++) {
      const check = withCheck ? CHECKS[Math.floor(Math.random() * CHECKS.length)] : null;
      const items: (T | Check)[] = [...need];
      const at = check ? Math.floor(Math.random() * (items.length + 1)) : -1;
      if (check) items.splice(at, 0, check);
      let out: any[];
      try { out = await call(model, items, kind); }
      catch (e) { if (e instanceof Paced) { paced = true; return; } if (attempt === 1) need.forEach((t) => failed.add(t.id)); continue; }
      const byN = new Map(out.map((a) => [Number(a?.n), a]));
      if (check && !checkOk(check, clean(byN.get(at + 1)))) { console.log(`feel: check film ${check.title} came back off on ${model}`); if (attempt === 1) need.forEach((t) => failed.add(t.id)); continue; }
      items.forEach((t, i) => {
        if (i === at) return;
        const p = clean(byN.get(i + 1));
        if (p) passes.get((t as T).id)![model] = p; else if (attempt === 1) failed.add((t as T).id);
      });
      return;
    }
  }));
  let done = 0;
  const now = Date.now();
  for (const r of rows) {
    const id = r.title_id, got = passes.get(id)!, a = got[MODELS[0]] ?? null, b = got[MODELS[1]] ?? null;
    if (!byId.has(id)) { await admin.from("feel_queue").delete().eq("title_id", id); continue; }
    if (a && b) {
      await save(id, combine(a, b));
      await admin.from("feel_queue").update({ state: "done", passes: got, busy_until: null, updated_at: new Date().toISOString() }).eq("title_id", id);
      done++; continue;
    }
    const upd: any = { passes: got, busy_until: null, updated_at: new Date().toISOString() };
    if (a || b) upd.state = "one";
    if (failed.has(id)) {
      const fails = (r.fails ?? 0) + 1;
      upd.fails = fails;
      if (fails >= 3) { upd.state = "aside"; upd.next_at = nextNight(); }
      else upd.next_at = new Date(now + BACKOFF_MIN[fails - 1] * 60_000).toISOString();
    } else if (paced) upd.next_at = new Date(now + 60_000).toISOString();
    await admin.from("feel_queue").update(upd).eq("title_id", id);
  }
  return done;
}

// auto pause: more than 1 call in 10 failing within 15 minutes stops background work for 30 minutes
async function breaker(cfg: any) {
  if (cfg.paused_until && Date.parse(cfg.paused_until) > Date.now()) return true;
  const recent = await callsSince(15 * 60_000, ["fast", "night", "aside"]);
  const bad = recent.filter((c: any) => !c.ok).length;
  if (recent.length >= 10 && bad / recent.length > 0.1) {
    await setSettings({ ...cfg, paused_until: new Date(Date.now() + 30 * 60_000).toISOString() });
    console.log(`feel: paused 30 min (${bad} of ${recent.length} calls failed)`);
    return true;
  }
  return false;
}

async function tick() {
  const cfg = await settings();
  if (await breaker(cfg)) return { paused: true };
  const today = await countSince(24 * 3600_000);
  if (today >= DAILY_CAP) return { capped: today };
  const out: Record<string, number> = {};
  const fast = (await admin.rpc("feel_claim", { p_lane: "fast", p_n: BATCH })).data ?? [];
  if (fast.length) out.fast = await runBatch(fast, "fast");
  const h = istHour();
  if (cfg.backfill && h >= 1 && h < 7) {
    const aside = (await admin.rpc("feel_claim", { p_lane: "slow", p_n: 1, p_aside: true })).data ?? [];
    if (aside.length) out.aside = await runBatch(aside, "aside");
    else {
      const slow = (await admin.rpc("feel_claim", { p_lane: "slow", p_n: BATCH })).data ?? [];
      if (slow.length) out.night = await runBatch(slow, "night");
    }
  }
  // tidy the call log
  if (Math.random() < 0.02) await admin.from("feel_calls").delete().lt("at", new Date(Date.now() - 3 * 86400_000).toISOString());
  return out;
}

// a tap on Feel: one call per title even if two people tap it at once
async function now(id: string) {
  const read = async () => (await admin.from("titles").select("feel").eq("id", id).maybeSingle()).data?.feel ?? null;
  const have = await read();
  if (have && !have.partial) return have;
  await admin.from("feel_queue").upsert({ title_id: id }, { onConflict: "title_id", ignoreDuplicates: true });
  const { data: mine } = await admin.from("feel_queue").update({ busy_until: new Date(Date.now() + 45_000).toISOString() })
    .eq("title_id", id).or(`busy_until.is.null,busy_until.lt."${new Date().toISOString()}"`).select("*");
  if (!mine?.length) { // someone else is scoring it: wait for their answer
    for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 900)); const f = await read(); if (f && !f.partial) return f; }
    return (await read()) ?? null;
  }
  const row = mine[0];
  const { data: t } = await admin.from("titles").select(TCOLS).eq("id", id).maybeSingle();
  if (!t) return null;
  const got: Record<string, any> = { ...(row.passes ?? {}) };
  await Promise.all(MODELS.filter((m) => !got[m]).map(async (m) => {
    try { const out = await call(m, [t as T], "tap"); const p = clean(out.find((a) => Number(a?.n) === 1) ?? out[0]); if (p) got[m] = p; } catch { /* the other pass may still answer */ }
  }));
  const a = got[MODELS[0]] ?? null, b = got[MODELS[1]] ?? null;
  const feel = combine(a, b);
  if (!feel) { await admin.from("feel_queue").update({ busy_until: null }).eq("title_id", id); return null; }
  await save(id, feel);
  // one pass only: the second fills in that night
  await admin.from("feel_queue").update(a && b ? { state: "done", passes: got, busy_until: null } : { state: "one", lane: "slow", passes: got, busy_until: null, next_at: nextNight() }).eq("title_id", id);
  return { v: FEEL_V, ...feel };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json();
    if (body.action === "tick" || body.action === "admin") {
      const { data: sec } = await admin.from("server_keys").select("value").eq("name", "cron").maybeSingle();
      if (!sec?.value?.secret || req.headers.get("x-cron") !== sec.value.secret) return json({ error: "forbidden" }, 403);
      if (body.action === "tick") return json(await tick());
      // admin: score these titles now as one batch (the 20-title check)
      const ids = (body.ids ?? []).slice(0, BATCH).map(String);
      await admin.from("feel_queue").upsert(ids.map((title_id: string) => ({ title_id })), { onConflict: "title_id", ignoreDuplicates: true });
      const { data: rows } = await admin.from("feel_queue").select("*").in("title_id", ids);
      return json({ done: await runBatch(rows ?? [], "fast") });
    }
    const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    if (body.action === "now") {
      const feel = await now(String(body.title_id ?? ""));
      return json(feel ? { feel } : { error: "no answer" }, feel ? 200 : 503);
    }
    if (body.action === "soon") {
      const ids = (body.ids ?? []).slice(0, 12).map(String);
      await admin.rpc("feel_soon", { ids });
      // start on them straight away rather than waiting for the minute timer
      const work = (async () => {
        const cfg = await settings(); if (await breaker(cfg)) return;
        if (await countSince(24 * 3600_000) >= DAILY_CAP) return;
        const rows = (await admin.rpc("feel_claim", { p_lane: "fast", p_n: BATCH })).data ?? [];
        if (rows.length) await runBatch(rows, "fast");
      })().catch((e) => console.error("feel soon", e));
      // @ts-ignore EdgeRuntime is there on Supabase
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
      return json({ ok: true });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
