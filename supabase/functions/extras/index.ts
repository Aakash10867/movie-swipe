// Movie Swipe "extras" function: push notifications (web-push / VAPID) and "More like this" embeddings.
//   vapid  → { publicKey }                      the key the browser needs to subscribe
//   notify { room_id, type, title, body, url }  push to the other members of a room
//   embed  { room_id }                          give fingerprints (Gemini embeddings) to the room's titles that lack one
//   decide { room_id, ids, mood }               "Just decide for us": Gemini Decisions API (gemini-decision-1) picks one title
//   queue_match { room_id, title_id }         a match to tell the others about, grouped (see flush_matches)
//   unqueue_match { room_id, title_id }       take it back out (the swipe was undone)
//   flush_matches (cron, x-cron secret)        every 5 min: one push per swiper once they have stopped for 10 min
//   roundup (cron, x-cron secret)               8:30 pm IST: "N new things you're both up for" to people who opted in
//   stickers { room_id, q }                     GIPHY sticker search for room icons (trending when q is empty); {off:true} without GIPHY_KEY
// The VAPID key pair is generated here the first time and kept in public.server_keys (RLS, service role only).
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { gfetch, GEMINI_KEYS } from "../_shared/gemini.ts";
import { seenLine } from "../_shared/seen.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const GEMINI = GEMINI_KEYS[0] ?? ""; // any configured key; gfetch picks the actual one per call
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

// ---------- push ----------
let vapid: { publicKey: string; privateKey: string } | null = null;
async function getVapid() {
  if (vapid) return vapid;
  const { data } = await admin.from("server_keys").select("value").eq("name", "vapid").maybeSingle();
  if (data?.value?.publicKey) vapid = data.value;
  else {
    const k = webpush.generateVAPIDKeys();
    // insert-or-keep: if two requests race, the first stored pair wins and both use it
    await admin.from("server_keys").upsert({ name: "vapid", value: k }, { onConflict: "name", ignoreDuplicates: true });
    const { data: again } = await admin.from("server_keys").select("value").eq("name", "vapid").single();
    vapid = again.value;
  }
  webpush.setVapidDetails("https://aakash10867.github.io/movie-swipe/", vapid!.publicKey, vapid!.privateKey);
  return vapid!;
}
// types that are always sent; the rest only to people who switched them on (profiles.notify)
const ALWAYS = new Set(["movienight", "tonight"]);
// time-sensitive kinds go out as high priority: Android otherwise batches normal web pushes while the phone dozes (minutes of delay)
const URGENT = new Set(["movienight", "tonight", "match"]);
async function pushTo(userIds: string[], payload: string, urgent: boolean) {
  if (!userIds.length) return 0;
  const { data: subs } = await admin.from("push_subs").select("endpoint, keys").in("user_id", userIds);
  let sent = 0;
  await Promise.all((subs ?? []).map(async (s: any) => {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: urgent ? 900 : 3600 * 6, urgency: urgent ? "high" : "normal" }); sent++; }
    catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await admin.from("push_subs").delete().eq("endpoint", s.endpoint); else console.error("push", e?.statusCode, e?.body); }
  }));
  return sent;
}

// ---------- embeddings ----------
let embedModel: string | null = null;
async function pickEmbedModel() {
  if (embedModel) return embedModel;
  const ids: string[] = [];
  try {
    let page = "";
    do {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}${page ? "&pageToken=" + page : ""}`);
      const d = await r.json();
      for (const m of d.models ?? []) if ((m.supportedGenerationMethods ?? []).includes("embedContent")) ids.push(String(m.name).replace("models/", ""));
      page = d.nextPageToken ?? "";
    } while (page);
  } catch { /* use the fallback below */ }
  const pref = [/embedding-2/, /embedding-1|embedding-001/, /embedding/];
  for (const re of pref) { const hit = ids.filter((i) => re.test(i) && !/exp|preview/.test(i))[0] ?? ids.find((i) => re.test(i)); if (hit) return (embedModel = hit); }
  return (embedModel = "gemini-embedding-001");
}
const fingerprintText = (t: any) =>
  `${t.title} (${t.year ?? ""}, ${t.media_type === "tv" ? "series" : "film"}). Genres: ${(t.genres ?? []).join(", ")}.${t.directors?.length ? ` By ${t.directors.slice(0, 2).join(", ")}.` : ""}${t.keywords?.length ? ` Themes: ${t.keywords.slice(0, 12).join(", ")}.` : ""} ${t.overview ?? ""}`.slice(0, 2000);

// ---------- evening round-up ----------
// Same verdict as the app: all voted, nobody ✕/👎, not everyone has watched it. Counted when the last vote came in the past 24 h.
async function roundup() {
  await getVapid();
  const since = Date.now() - 24 * 3600e3;
  const { data: rooms } = await admin.from("rooms").select("id");
  let sent = 0;
  for (const r of rooms ?? []) {
    const { data: mem } = await admin.from("room_members").select("user_id").eq("room_id", r.id);
    const uids = (mem ?? []).map((m: any) => m.user_id);
    if (uids.length < 2) continue;
    const { data: profs } = await admin.from("profiles").select("id, notify").in("id", uids);
    const want = (profs ?? []).filter((p: any) => p.notify?.roundup).map((p: any) => p.id);
    if (!want.length) continue;
    const { data: sw } = await admin.from("swipes").select("user_id,title_id,status,liked,updated_at").in("user_id", uids).gte("updated_at", new Date(since - 365 * 864e5).toISOString());
    const by = new Map<string, any[]>();
    for (const s of sw ?? []) (by.get(s.title_id) ?? by.set(s.title_id, []).get(s.title_id)!).push(s);
    const fresh: string[] = [];
    for (const [tid, a] of by) {
      if (a.length < uids.length) continue;
      if (a.some((s) => s.status === "no" || s.liked === false)) continue;
      if (a.every((s) => s.status === "watched")) continue;
      if (Math.max(...a.map((s) => Date.parse(s.updated_at))) < since) continue;
      fresh.push(tid);
    }
    if (!fresh.length) continue;
    const { data: ts } = await admin.from("titles").select("title").in("id", fresh.slice(0, 2));
    const names = (ts ?? []).map((t: any) => t.title).join(", ");
    const who = uids.length === 2 ? "you're both" : "you're all";
    const payload = JSON.stringify({ title: `🍿 ${fresh.length} new thing${fresh.length > 1 ? "s" : ""} ${who} up for`, body: `${names}${fresh.length > 2 ? " and more" : ""} — tap to see your matches`, url: "./?tab=matches", tag: `roundup-${r.id}` });
    sent += await pushTo(want, payload, false);
  }
  return { sent };
}

// ---------- grouped match pushes ----------
// Matches made in one sitting go out as one push ("Preety matched 4 with you"), once that person has stopped swiping for 10 minutes.
async function flushMatches() {
  const { data: rows } = await admin.from("match_queue").select("room_id,from_user,title_id,created_at");
  if (!rows?.length) return { sent: 0, flushed: 0 };
  await getVapid();
  const groups = new Map<string, any[]>();
  for (const r of rows) { const k = `${r.room_id}|${r.from_user}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(r); }
  const quiet = Date.now() - 10 * 60e3;
  let sent = 0, flushed = 0;
  for (const [k, list] of groups) {
    const [roomId, from] = k.split("|");
    if (Math.max(...list.map((r) => Date.parse(r.created_at))) > quiet) continue;
    const { data: last } = await admin.from("swipes").select("updated_at").eq("user_id", from).order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (last && Date.parse(last.updated_at) > quiet) continue; // still swiping
    const { data: mem } = await admin.from("room_members").select("user_id").eq("room_id", roomId).neq("user_id", from);
    const ids = (mem ?? []).map((m: any) => m.user_id);
    const { data: profs } = await admin.from("profiles").select("id, name, notify").in("id", [...ids, from]);
    const to = (profs ?? []).filter((p: any) => ids.includes(p.id) && p.notify?.match).map((p: any) => p.id);
    const who = String((profs ?? []).find((p: any) => p.id === from)?.name ?? "Someone").split(" ")[0];
    const { data: ts } = await admin.from("titles").select("title").in("id", list.slice(0, 2).map((r) => r.title_id));
    const names = (ts ?? []).map((t: any) => t.title).join(", "), n = list.length;
    const payload = JSON.stringify({
      title: n === 1 ? `💞 New match with ${who}` : `💞 ${who} matched ${n} with you`,
      body: `${names}${n > 2 ? " and more" : ""}. Tap to see your matches`, url: "./?tab=matches", tag: `match-${roomId}`, urgent: true,
    });
    if (to.length) sent += await pushTo(to, payload, true);
    await admin.from("match_queue").delete().eq("room_id", roomId).eq("from_user", from).in("title_id", list.map((r) => r.title_id));
    flushed++;
  }
  return { sent, flushed };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json();
    if (body.action === "vapid") return json({ publicKey: (await getVapid()).publicKey });
    if (body.action === "roundup" || body.action === "flush_matches") {
      const { data: sec } = await admin.from("server_keys").select("value").eq("name", "cron").maybeSingle();
      if (!sec?.value?.secret || req.headers.get("x-cron") !== sec.value.secret) return json({ error: "forbidden" }, 403);
      return json(body.action === "roundup" ? await roundup() : await flushMatches());
    }

    const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    const roomId = body.room_id as string;
    const { data: isMem } = await userClient.rpc("is_member", { r: roomId });
    if (!isMem) return json({ error: "not a member" }, 403);

    // ---- room icon stickers: GIPHY (Tenor's API closed in June 2026). The key stays here, not in the page. ----
    if (body.action === "stickers") {
      const key = Deno.env.get("GIPHY_KEY");
      if (!key) return json({ off: true, items: [] });
      const q = String(body.q ?? "").trim().slice(0, 50);
      const u = q
        ? `https://api.giphy.com/v1/stickers/search?api_key=${key}&q=${encodeURIComponent(q)}&limit=24&rating=pg-13`
        : `https://api.giphy.com/v1/stickers/trending?api_key=${key}&limit=24&rating=pg-13`;
      const r = await fetch(u);
      if (!r.ok) return json({ error: `giphy ${r.status}` }, 502);
      const d = await r.json();
      const items = (d.data ?? []).map((g: any) => {
        const im = g.images ?? {};
        return { id: g.id, url: im.fixed_width?.webp || im.fixed_width?.url, still: im.fixed_width_still?.url || im.fixed_width?.url };
      }).filter((x: any) => x.url);
      return json({ items });
    }

    if (body.action === "notify") {
      const type = String(body.type);
      await getVapid();
      const { data: mem } = await admin.from("room_members").select("user_id").eq("room_id", roomId).neq("user_id", user.id);
      let ids = (mem ?? []).map((m: any) => m.user_id);
      if (!ALWAYS.has(type)) {
        const { data: profs } = await admin.from("profiles").select("id, notify").in("id", ids);
        ids = (profs ?? []).filter((p: any) => p.notify?.[type]).map((p: any) => p.id);
      }
      if (!ids.length) return json({ sent: 0 });
      const payload = JSON.stringify({ title: String(body.title ?? "Movie Swipe").slice(0, 80), body: String(body.body ?? "").slice(0, 200), url: body.url ?? "./", tag: `${type}-${roomId}`, urgent: URGENT.has(type) });
      return json({ sent: await pushTo(ids, payload, URGENT.has(type)) });
    }

    if (body.action === "queue_match") {
      const tid = String(body.title_id ?? "");
      if (!/^(movie|tv):\d+$/.test(tid)) return json({ error: "bad title" }, 400);
      await admin.from("match_queue").upsert({ room_id: roomId, from_user: user.id, title_id: tid }, { onConflict: "room_id,from_user,title_id", ignoreDuplicates: true });
      return json({ queued: true });
    }
    // an undone swipe takes its match back out before the grouped push goes
    if (body.action === "unqueue_match") {
      const tid = String(body.title_id ?? "");
      if (!/^(movie|tv):\d+$/.test(tid)) return json({ error: "bad title" }, 400);
      await admin.from("match_queue").delete().eq("room_id", roomId).eq("from_user", user.id).eq("title_id", tid);
      return json({ unqueued: true });
    }

    if (body.action === "embed") {
      const { data: rows } = await admin.from("room_deck").select("titles!inner(id,title,year,media_type,genres,overview,directors,keywords,embedding)").eq("room_id", roomId).is("titles.embedding", null).limit(20); // 20 at a time: paced across the keys
      const need = (rows ?? []).map((r: any) => r.titles);
      if (!need.length) return json({ embedded: 0 });
      const model = await pickEmbedModel();
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requests: need.map((t: any) => ({ model: `models/${model}`, content: { parts: [{ text: fingerprintText(t) }] }, taskType: "SEMANTIC_SIMILARITY", outputDimensionality: 768 })) }),
      });
      if (r.status === 429) return json({ embedded: 0, busy: true, model }); // every key is full this minute: try later
      if (!r.ok) { const e = (await r.text()).slice(0, 300); console.error("embed", model, r.status, e); return json({ error: `embedding ${r.status}`, model }, 502); }
      const d = await r.json();
      let n = 0;
      await Promise.all((d.embeddings ?? []).map(async (e: any, i: number) => {
        const v: number[] = e.values ?? [];
        if (v.length !== 768) return;
        const norm = Math.hypot(...v) || 1; // unit length, so cosine distance is meaningful at any output size
        const { error } = await admin.from("titles").update({ embedding: JSON.stringify(v.map((x) => x / norm)) }).eq("id", need[i].id);
        if (!error) n++;
      }));
      return json({ embedded: n, model });
    }

    // ---- "Just decide for us": one closed-set choice question to the Decisions API ----
    if (body.action === "decide") {
      const ids: string[] = (body.ids ?? []).filter((x: unknown) => typeof x === "string").slice(0, 60);
      if (ids.length < 2) return json({ choice: ids[0] ?? null, confidence: 1, probabilities: {} });
      const { data: mem } = await admin.from("room_members").select("user_id").eq("room_id", roomId);
      const uids = (mem ?? []).map((m: any) => m.user_id);
      const [{ data: titles }, { data: swipes }, { data: profs }, { data: room }] = await Promise.all([
        admin.from("titles").select("id,title,year,media_type,genres,rating,runtime,overview").in("id", ids),
        admin.from("swipes").select("user_id,title_id,status,liked,unrated").in("user_id", uids).in("title_id", ids),
        admin.from("profiles").select("id,name,note").in("id", uids),
        admin.from("rooms").select("taste_notes, learned_summary").eq("id", roomId).single(),
      ]);
      const first = (id: string) => ((profs ?? []).find((p: any) => p.id === id)?.name ?? "someone").split(" ")[0];
      const key = (id: string) => (id.startsWith("tv:") ? "t" : "m") + id.split(":")[1];
      const criteria: Record<string, string> = {};
      for (const t of titles ?? []) {
        const votes = (swipes ?? []).filter((s: any) => s.title_id === t.id).map((s: any) => `${first(s.user_id)} ${s.status === "watched" ? seenLine(s) : s.status}`).join(", ");
        criteria[key(t.id)] = `${t.title} (${t.year ?? ""}; ${(t.genres ?? []).slice(0, 3).join("/")}; rated ${t.rating ?? "?"}/10${t.runtime ? `; ${t.runtime} min` : ""}). Votes: ${votes || "none"}. ${String(t.overview ?? "").slice(0, 160)}`;
      }
      const input = [
        `A group is choosing ONE title to watch together tonight${body.mood ? ` (mood: ${String(body.mood).slice(0, 40)})` : ""}.`,
        room?.taste_notes ? `Their notes: ${room.taste_notes}` : "",
        room?.learned_summary ? `What we know about their taste: ${room.learned_summary}` : "",
        ...(profs ?? []).filter((p: any) => p.note).map((p: any) => `${first(p.id)} says: ${p.note}`),
        "Prefer titles everyone wants, that fit the mood, and that are well rated. Avoid anything someone is lukewarm about when there is a clearer favourite.",
      ].filter(Boolean).join("\n");
      const r = await gfetch("https://generativelanguage.googleapis.com/v1beta/decisions", {
        method: "POST", headers: { "x-goog-api-key": GEMINI, "Content-Type": "application/json" },
        body: JSON.stringify({ model: "gemini-decision-1", input, questions: { tonight: { type: "choice", instructions: "Which title should this group watch tonight?", criteria } } }),
      });
      if (!r.ok) { const e = (await r.text()).slice(0, 300); console.error("decide", r.status, e); return json({ error: `decisions ${r.status}` }, 502); }
      const d = await r.json();
      const a = d.answers?.tonight ?? {};
      const back = (k: string) => (k?.startsWith("t") ? "tv:" : "movie:") + String(k ?? "").slice(1);
      return json({ choice: a.choice ? back(a.choice) : null, confidence: a.confidence ?? null, probabilities: Object.fromEntries(Object.entries(a.probabilities ?? {}).map(([k, v]) => [back(k), v])) });
    }

    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
