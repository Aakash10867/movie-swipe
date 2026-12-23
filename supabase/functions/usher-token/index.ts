// Usher: the door to a live voice conversation (Movie Swipe). Copied from Nishpaksh's live-token function and kept as close
// to it as possible: same login check, same limits (in the database: usher_begin), same one-use Gemini token locked to the
// model, the instruction and the functions, same ping / end. What differs is what the model is told (brief.ts).
//
// Deployed with verify_jwt off: the app calls it with the publishable key, and the user's own access token is checked here.
// Secrets: GEMINI_API_KEY (and optionally GEMINI_API_KEY_2..5, spread over), LIVE_MODEL (default gemini-3.8-live).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { buildBrief, toolsFor } from "./brief.ts";
import { cleanStyle, thinkingConfig } from "./voice.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

const MODEL = Deno.env.get("LIVE_MODEL") || "gemini-3.8-live";
const THINKING = thinkingConfig(Deno.env.get("LIVE_THINKING_CONFIG"));
const KEYS = [...new Set(["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEY_4", "GEMINI_API_KEY_5"]
  .map((k) => (Deno.env.get(k) || "").trim()).filter(Boolean))];

const HOURLY = Number(Deno.env.get("LIVE_HOURLY")) || 3;          // conversations per person per clock hour (IST)
const DAILY = 20;                                                  // per person per IST day (backstop)
const CONCURRENT = Number(Deno.env.get("LIVE_CONCURRENT")) || 3;   // at the same moment, whole app
const SILENCE_MS = 700;                                            // (Dec 24 2026: 500 cut people off at a breath) the app gets this number with the token
const MAX_SECONDS = 480;                                           // the longest conversation: the token expires then
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/auth_tokens";
const CONTINUE = "\n\nThis talk CONTINUES one that was just cut off (same person, same wall on their screen). Do not greet them or introduce yourself, and do not start over. Stay quiet until the app's message says where things stand, then carry on from exactly there in one short line.";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "7200",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function me(req: Request) {
  const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok) return null;
  const { data } = await admin.auth.getUser(tok);
  return data?.user || null;
}

async function mint(key: string, instruction: string, voice: string, tools: unknown, lc: string | null): Promise<string> {
  const now = Date.now();
  const r = await fetch(GEMINI, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      uses: 1,
      newSessionExpireTime: new Date(now + 60_000).toISOString(),
      expireTime: new Date(now + (60 + MAX_SECONDS) * 1000).toISOString(),
      bidiGenerateContentSetup: {
        model: `models/${MODEL}`,
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }, ...(lc ? { languageCode: lc } : {}) },
          ...(THINKING ? { thinkingConfig: THINKING } : {}),
        },
        systemInstruction: { parts: [{ text: instruction }] },
        tools,
        inputAudioTranscription: {},          // the app checks "change" requests against what the person really said
        outputAudioTranscription: {},
        realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: SILENCE_MS, prefixPaddingMs: 100 } },
      },
    }),
  });
  if (!r.ok) throw new Error(`gemini ${r.status}: ${(await r.text()).slice(0, 700)}`);
  const j = await r.json();
  if (!j?.name) throw new Error("gemini sent no token");
  return String(j.name);
}

// everything Usher should know about this room, read with the service role after the membership check
async function roomData(roomId: string, meId: string) {
  const [{ data: room }, { data: mem }] = await Promise.all([
    admin.from("rooms").select("name, taste_notes, learned_summary").eq("id", roomId).single(),
    admin.from("room_members").select("user_id").eq("room_id", roomId),
  ]);
  const ids = (mem ?? []).map((m: any) => m.user_id);
  const [{ data: profs }, { data: prefRows }, { data: swipes }, { data: deck }] = await Promise.all([
    admin.from("profiles").select("id, name, note").in("id", ids),
    admin.from("user_prefs").select("user_id, key, answer").in("user_id", ids).not("answer", "is", null),
    admin.from("swipes").select("user_id, title_id, status, liked, unrated, updated_at").in("user_id", ids).order("updated_at", { ascending: false }).limit(600),
    admin.from("room_deck").select("title_id, added_at").eq("room_id", roomId).order("added_at", { ascending: false }).limit(200),
  ]);
  const prefs: Record<string, Record<string, any>> = {};
  for (const r of prefRows ?? []) (prefs[r.user_id] ||= {})[r.key] = r.answer;
  const members = ids.map((id: string) => { const p = (profs ?? []).find((x: any) => x.id === id); return { id, name: p?.name || "Someone", prefs: prefs[id] ?? {}, note: p?.note ?? null }; });
  const sw = swipes ?? [];
  const mySwiped = new Set(sw.filter((s: any) => s.user_id === meId).map((s: any) => s.title_id));
  const deckIds = (deck ?? []).map((d: any) => d.title_id).filter((id: string) => !mySwiped.has(id));
  // matches: everyone has voted, nobody against, someone wants it, not everyone watched (the app's "Perfect" and "Good")
  const byTitle = new Map<string, any[]>();
  for (const s of sw) (byTitle.get(s.title_id) || byTitle.set(s.title_id, []).get(s.title_id))!.push(s);
  const matches = ids.length < 2 ? [] : [...byTitle.entries()].filter(([, v]) => {
    const per = ids.map((id: string) => v.find((s: any) => s.user_id === id));
    return per.every(Boolean) && per.every((s: any) => s.status !== "no" && !(s.status === "watched" && s.liked === false))
      && per.some((s: any) => s.status === "want" || s.status === "maybe") && !per.every((s: any) => s.status === "watched");
  }).map(([id]) => id);
  const need = [...new Set([...sw.map((s: any) => s.title_id), ...deckIds.slice(0, 40)])];
  const titles = new Map<string, any>();
  for (let i = 0; i < need.length; i += 200) {
    const { data } = await admin.from("titles").select("id, title, year, media_type, genres, rating, runtime, providers").in("id", need.slice(i, i + 200));
    for (const t of data ?? []) titles.set(t.id, t);
  }
  return { room: room ?? { name: "Movie night", taste_notes: null, learned_summary: null }, members, swipes: sw, deck: deckIds, matches, titles };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ error: "POST only" }, 405);
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return reply({ error: "bad request" }, 400); }

  if (b.warm !== undefined) return reply({ ok: true });
  if (b.ping !== undefined || b.end !== undefined) {
    const id = Number(b.ping ?? b.end);
    try {
      const user = await me(req);
      if (user && Number.isInteger(id) && id > 0) await admin.rpc(b.ping !== undefined ? "usher_ping" : "usher_end", { p_id: id, p_reader: user.id });
    } catch { /* the row expires by its age anyway */ }
    return reply({ ok: true });
  }

  // (Dec 15 2026, owner: "it closes after the session is long") a talk near its 8-minute limit, or cut off by the voice
  // service, quietly gets a new token for the SAME session: no new count against the limits. Only the person's own session,
  // still open, seen in the last 90 s and started within the hour.
  if (b.renew !== undefined) {
    const id = Number(b.renew);
    if (!Number.isInteger(id) || id < 1) return reply({ error: "bad request" }, 400);
    if (!KEYS.length) return reply({ error: "not configured" }, 500);
    try {
      const user = await me(req);
      if (!user) return reply({ error: "login" }, 401);
      const { data: row } = await admin.from("usher_sessions").select("id, reader, room_id, mode, lang, started_at, ended_at, last_seen").eq("id", id).maybeSingle();
      const now = Date.now(), seen = Date.parse(row?.last_seen || row?.started_at || "");
      if (!row || row.reader !== user.id || row.ended_at || now - Date.parse(row.started_at) > 3600e3 || !(now - seen < 90e3)) return reply({ error: "gone" }, 404);
      const ctx = await roomData(row.room_id, user.id).catch(() => null);
      if (!ctx) return reply({ error: "unavailable", detail: "room data" }, 503);
      const style = cleanStyle(b.style), mode = row.mode === "night" ? "night" : row.mode === "find" ? "find" : "solo", lang = row.lang === "hi" ? "hi" : "en";
      const brief = buildBrief({ mode, lang, hinglish: b.hinglish === true, style, me: user.id, ...ctx });
      const instruction = brief.instruction + CONTINUE;
      const tools = toolsFor(mode);
      let token = "", last = "";
      for (let k = 0; k < KEYS.length && !token; k++) {
        try { token = await mint(KEYS[(id + k) % KEYS.length], instruction, style.voice, tools, null); }
        catch (e) { last = String((e as Error).message || e); console.error("usher renew mint failed:", last); }
      }
      if (!token) return reply({ error: "unavailable", detail: last }, 503);
      await admin.rpc("usher_ping", { p_id: id, p_reader: user.id });
      return reply({
        token, model: MODEL, lang, headline: brief.headline, instruction, voice: style.voice, tools,
        thinking: THINKING, noise_gate: true, silence_ms: SILENCE_MS, language_code: null, sentence_ids: [],
        max_seconds: MAX_SECONDS, hourly: HOURLY, session: id, renewed: true,
      });
    } catch (e) { return reply({ error: String((e as Error).message || e) }, 500); }
  }

  const roomId = String(b.room_id || "");
  const mode = b.mode === "night" ? "night" : b.mode === "find" ? "find" : "solo";
  const lang = b.lang === "hi" ? "hi" : "en";
  const hinglish = b.hinglish === true;
  if (!/^[0-9a-f-]{36}$/i.test(roomId)) return reply({ error: "bad request" }, 400);
  if (!KEYS.length) return reply({ error: "not configured" }, 500);
  try {
    const user = await me(req);
    if (!user) return reply({ error: "login" }, 401);
    const style = cleanStyle(b.style);
    // the limits check and the room's data at the same time (a faster start; the data is thrown away if the check says no)
    const [{ data, error }, ctx] = await Promise.all([
      admin.rpc("usher_begin", { p_reader: user.id, p_room: roomId, p_mode: mode, p_lang: lang, p_hourly: HOURLY, p_daily: DAILY, p_concurrent: CONCURRENT, p_seconds: MAX_SECONDS }),
      roomData(roomId, user.id).catch(() => null),
    ]);
    if (error) return reply({ error: error.message }, 500);
    const st = String(data?.status || "");
    if (st === "limit") return reply({ error: "limit", hourly: HOURLY, scope: data.scope, resets_at: data.resets_at, retry_minutes: data.retry_minutes }, 429);
    if (st === "busy") return reply({ error: "busy" }, 503);
    if (st === "gone") return reply({ error: "gone" }, 404);
    if (st !== "ok") return reply({ error: st || "bad request" }, 400);

    if (!ctx) { await admin.rpc("usher_cancel", { p_id: data.id }); return reply({ error: "unavailable", detail: "room data" }, 503); }
    const brief = buildBrief({ mode, lang, hinglish, style, me: user.id, ...ctx });
    if (b.resume === true) brief.instruction += CONTINUE;   // "Continue with Usher" after a talk ended: no new hello
    const tools = toolsFor(mode);
    const lc = null;   // never pin a language code: Usher follows whatever language the person speaks (Dec 13 2026)
    let token = "", last = "";
    for (let k = 0; k < KEYS.length && !token; k++) {
      try { token = await mint(KEYS[(Number(data.n) + k) % KEYS.length], brief.instruction, style.voice, tools, lc); }
      catch (e) { last = String((e as Error).message || e); console.error("usher mint failed:", last); }
    }
    if (!token) { await admin.rpc("usher_cancel", { p_id: data.id }); return reply({ error: "unavailable", detail: last }, 503); }
    return reply({
      token, model: MODEL, lang, headline: brief.headline, instruction: brief.instruction, voice: style.voice, tools,
      thinking: THINKING, noise_gate: true, silence_ms: SILENCE_MS, language_code: lc, sentence_ids: [],
      max_seconds: MAX_SECONDS, hourly: HOURLY, session: data.id,
    });
  } catch (e) {
    return reply({ error: String((e as Error).message || e) }, 500);
  }
});
