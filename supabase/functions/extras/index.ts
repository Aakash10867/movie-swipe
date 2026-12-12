// Movie Swipe "extras" function: push notifications (web-push / VAPID) and "More like this" embeddings.
//   vapid  → { publicKey }                      the key the browser needs to subscribe
//   notify { room_id, type, title, body, url }  push to the other members of a room
//   embed  { room_id }                          give fingerprints (Gemini embeddings) to the room's titles that lack one
// The VAPID key pair is generated here the first time and kept in public.server_keys (RLS, service role only).
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const GEMINI = Deno.env.get("GEMINI_API_KEY") ?? "";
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

// ---------- embeddings ----------
let embedModel: string | null = null;
async function pickEmbedModel() {
  if (embedModel) return embedModel;
  const ids: string[] = [];
  try {
    let page = "";
    do {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}${page ? "&pageToken=" + page : ""}`);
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
  `${t.title} (${t.year ?? ""}, ${t.media_type === "tv" ? "series" : "film"}). Genres: ${(t.genres ?? []).join(", ")}. ${t.overview ?? ""}`.slice(0, 2000);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json();
    if (body.action === "vapid") return json({ publicKey: (await getVapid()).publicKey });

    const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    const roomId = body.room_id as string;
    const { data: isMem } = await userClient.rpc("is_member", { r: roomId });
    if (!isMem) return json({ error: "not a member" }, 403);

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
      const { data: subs } = await admin.from("push_subs").select("endpoint, keys").in("user_id", ids);
      const payload = JSON.stringify({ title: String(body.title ?? "Movie Swipe").slice(0, 80), body: String(body.body ?? "").slice(0, 200), url: body.url ?? "./", tag: `${type}-${roomId}` });
      let sent = 0;
      await Promise.all((subs ?? []).map(async (s: any) => {
        try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 3600 }); sent++; }
        catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await admin.from("push_subs").delete().eq("endpoint", s.endpoint); else console.error("push", e?.statusCode, e?.body); }
      }));
      return json({ sent });
    }

    if (body.action === "embed") {
      const { data: rows } = await admin.from("room_deck").select("titles!inner(id,title,year,media_type,genres,overview,embedding)").eq("room_id", roomId).is("titles.embedding", null).limit(100);
      const need = (rows ?? []).map((r: any) => r.titles);
      if (!need.length) return json({ embedded: 0 });
      const model = await pickEmbedModel();
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requests: need.map((t: any) => ({ model: `models/${model}`, content: { parts: [{ text: fingerprintText(t) }] }, taskType: "SEMANTIC_SIMILARITY", outputDimensionality: 768 })) }),
      });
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

    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
