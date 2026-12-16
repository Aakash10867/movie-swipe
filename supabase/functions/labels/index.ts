// Movie Swipe "labels" function: which of a room's own categories each title belongs to (a title can be in many).
// How (the usual two-stage pattern): a cheap fingerprint match narrows the catalogue, then one batched Gemini check decides.
// No learning from swipes: a label says "this fits the category", a fact about the title, not "we want it tonight".
//   label_category { room_id, mood_id }        new category (or one made before labels existed): scan the whole catalogue,
//                                               re-check its old refill labels, and set the similarity band for later titles
//   label_new      { room_id, force_cat? }      deck rows not yet checked: match them against the room's categories.
//                                               force_cat = the category a refill was for (its picks are always checked against it)
// Secrets: GEMINI_API_KEY (+ optional GEMINI_API_KEY_2..5), optional GEMINI_MODEL.
import { createClient } from "npm:@supabase/supabase-js@2";
import { gfetch, GEMINI_KEYS, firstGood } from "../_shared/gemini.ts";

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

// ---------- Gemini: cheap "gets the job done" models first (yes/no checks are easy work); skip one that hit its limit ----------
const ORDER = [/^gemini-3\.1-flash-lite/, /^gemini-3\.5-flash-lite/, /^gemini-2\.5-flash-lite/, /^gemini-3-flash/, /^gemini-3\.6-flash/, /^gemma-4-31b/];
const STATIC_IDS = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-3-flash", "gemini-3.6-flash", "gemma-4-31b-it"];
let modelIds: string[] | null = null;
const cooldown = new Map<string, number>();
async function models(): Promise<string[]> {
  if (!modelIds) {
    try {
      const ids: string[] = [];
      let page = "";
      do {
        const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}${page ? "&pageToken=" + page : ""}`);
        const d = await r.json();
        for (const m of d.models ?? []) if ((m.supportedGenerationMethods ?? []).includes("generateContent")) ids.push(String(m.name).replace("models/", ""));
        page = d.nextPageToken ?? "";
      } while (page);
      modelIds = ids.length ? ids : STATIC_IDS;
    } catch { modelIds = STATIC_IDS; }
  }
  const out: string[] = [];
  for (const re of ORDER) {
    const hit = modelIds.filter((i) => re.test(i) && !/tts|image|live|audio|embedding/i.test(i) && !(re.source.includes("flash") && !re.source.includes("lite") && i.includes("lite")))
      .sort((a, b) => Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)) || a.length - b.length)[0];
    if (hit) out.push(hit);
  }
  const custom = Deno.env.get("GEMINI_MODEL");
  return [...new Set([...out, custom].filter(Boolean) as string[])];
}
function parseJson(text: string) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const m = text.match(/[\[{][\s\S]*[\]}]/);
  if (m) return JSON.parse(m[0]);
  throw new Error("bad json");
}
async function gemini(prompt: string, temp = 0.1): Promise<any> {
  const list = (await models()).filter((m) => (cooldown.get(m) ?? 0) <= Date.now());
  try {
    return (await firstGood(list, async (m, signal) => {
      const gemma = m.startsWith("gemma");
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
        method: "POST", signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt + (gemma ? "\nReply with the JSON only." : "") }] }],
          generationConfig: gemma ? { temperature: temp } : { responseMimeType: "application/json", temperature: temp },
        }),
      });
      if (!r.ok) {
        const body = (await r.text()).slice(0, 200);
        if (r.status === 429) cooldown.set(m, Date.now() + (/day|daily|PerDay/i.test(body) ? 3600_000 : 60_000));
        if (r.status === 404) cooldown.set(m, Date.now() + 24 * 3600_000);
        if (r.status === 503) cooldown.set(m, Date.now() + 15 * 60_000);
        throw new Error(`${r.status}`);
      }
      const d = await r.json();
      const text = d.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
      return parseJson(text);
    })).out;
  } catch (e) { throw new Error("Gemini failed: " + (e as Error).message); }
}

// ---------- embeddings: same model and settings as the deck/extras functions, so vectors are comparable ----------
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
  } catch { /* fallback below */ }
  const pref = [/embedding-2/, /embedding-1|embedding-001/, /embedding/];
  for (const re of pref) { const hit = ids.filter((i) => re.test(i) && !/exp|preview/.test(i))[0] ?? ids.find((i) => re.test(i)); if (hit) return (embedModel = hit); }
  return (embedModel = "gemini-embedding-001");
}
const unit = (v: number[]) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
async function embedOne(text: string): Promise<number[] | null> {
  const model = await pickEmbedModel();
  const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${GEMINI}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requests: [{ model: `models/${model}`, content: { parts: [{ text }] }, taskType: "SEMANTIC_SIMILARITY", outputDimensionality: 768 }] }),
  });
  if (!r.ok) { console.error("embed", model, r.status, (await r.text()).slice(0, 200)); return null; }
  const v = (await r.json()).embeddings?.[0]?.values;
  return v?.length ? unit(v) : null;
}
const parseVec = (e: any): number[] | null => { if (!e) return null; if (Array.isArray(e)) return e.map(Number); try { return JSON.parse(e); } catch { return null; } };
const cosine = (a: number[] | null, b: number[] | null) => {
  if (!a || !b || a.length !== b.length) return null;
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? d / Math.sqrt(na * nb) : null;
};
const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

// ---------- the check: one Gemini call per ~20 (category, title) pairs, all at once (smaller asks answer sooner). null = that batch failed (never read as "no") ----------
type Cat = { id: string; label: string; meaning?: string | null };
type FitItem = { cat: Cat; t: any };
async function checkFit(items: FitItem[]): Promise<(boolean | null)[]> {
  const out: (boolean | null)[] = items.map(() => null);
  const starts: number[] = [];
  for (let i = 0; i < items.length; i += 20) starts.push(i);
  await Promise.all(starts.map(async (i) => {
    const chunk = items.slice(i, i + 20);
    const cats = [...new Map(chunk.map((x) => [x.cat.id, x.cat])).values()].map((c) => `- "${c.label}"${c.meaning ? `: ${c.meaning}` : ""}`).join("\n");
    const lines = chunk.map((x, j) => `${j}. [${x.cat.label}] ${x.t.title} (${x.t.year ?? "?"}, ${x.t.media_type === "tv" ? "series" : "film"}) — genres: ${(x.t.genres ?? []).join(", ") || "?"}; themes: ${(x.t.keywords ?? []).slice(0, 10).join(", ") || "?"}; age rating: ${x.t.cert ?? "?"}; ${String(x.t.overview ?? "").slice(0, 160)}`);
    const prompt = `A couple made their own categories for picking what to watch together:
${cats}

For each numbered title below, decide whether it genuinely belongs in the category in [brackets]: would someone who tapped that category be happy to get it? Judge the title as a whole (its main genre, tone and content), not a passing element. Be strict: loosely related or only partly fitting means no.

${lines.join("\n")}

Return JSON: {"yes": [the numbers of the titles that fit]}`;
    try {
      const g = await gemini(prompt);
      const yes = new Set((Array.isArray(g) ? g : g.yes ?? []).map((n: any) => Number(n)));
      chunk.forEach((_, j) => (out[i + j] = yes.has(j)));
    } catch (e) { console.error("checkFit", e); }
  }));
  return out;
}

const TMDB_GENRES = ["Action", "Adventure", "Animation", "Comedy", "Crime", "Documentary", "Drama", "Family", "Fantasy", "History", "Horror", "Music",
  "Mystery", "Romance", "Science Fiction", "Thriller", "War", "Western", "Action & Adventure", "Kids", "Reality", "Sci-Fi & Fantasy", "Soap", "Talk", "War & Politics"];
const LCOLS = "id,title,year,genres,keywords,cert,overview,media_type,embedding";

// ---------- a category: meaning → fingerprint → nearest titles in the whole catalogue (films and series) → Gemini check ----------
async function labelCategory(admin: any, mood: { id: string; room_id: string; label: string }) {
  let meaning = mood.label, genres: string[] = [];
  try {
    const g = await gemini(`A couple created a category in their app for picking films and series, in their own words: "${mood.label}".
In one sentence (max 30 words), describe what belongs in it: genre, tone, content. Also list which of these TMDB genres its titles would usually carry (1-4): ${TMDB_GENRES.join(", ")}.
Return JSON: {"meaning": string, "genres": [string]}`, 0.2);
    if (g?.meaning) meaning = String(g.meaning).slice(0, 300);
    genres = (Array.isArray(g?.genres) ? g.genres : []).map(String).filter((x: string) => TMDB_GENRES.includes(x)).slice(0, 4);
  } catch (e) { console.error("meaning", e); }
  // shortlist by fingerprint; if fingerprints aren't available right now (quota), by TMDB genre instead (best-known first)
  const vec = await embedOne(`${mood.label}. ${meaning}`);
  const q = vec ? JSON.stringify(vec) : null;
  if (!vec && !genres.length) throw new Error("couldn't read the category");
  const cands = (await Promise.all((["movie", "tv"] as const).map(async (m) => {
    if (q) {
      const { data, error } = await admin.rpc("label_candidates", { q, media: m, n: 60 });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, media_type: m }));
    }
    const { data } = await admin.from("titles").select(LCOLS).eq("media_type", m).not("poster_path", "is", null)
      .overlaps("genres", genres).order("votes", { ascending: false, nullsFirst: false }).limit(100);
    return (data ?? []).map((t: any) => ({ ...t, sim: null, embedding: undefined }));
  }))).flat();
  // the category's old labels (from refills before this existed) get the same check
  const candIds = new Set(cands.map((c: any) => c.id));
  const { data: old } = await admin.from("category_titles").select("title_id").eq("category_id", mood.id);
  const oldIds = (old ?? []).map((o: any) => o.title_id as string).filter((id: string) => !candIds.has(id));
  const oldT: any[] = [];
  for (let i = 0; i < oldIds.length; i += 150) {
    const { data } = await admin.from("titles").select(LCOLS).in("id", oldIds.slice(i, i + 150));
    for (const t of data ?? []) oldT.push({ ...t, sim: vec ? cosine(vec, parseVec(t.embedding)) : null, embedding: undefined });
  }
  const all = [...cands, ...oldT];
  const cat = { id: mood.id, label: mood.label, meaning };
  const verdict = await checkFit(all.map((t) => ({ cat, t })));
  const yes = all.filter((_, i) => verdict[i] === true), no = all.filter((_, i) => verdict[i] === false);
  if (yes.length) await admin.from("category_titles").upsert(yes.map((t) => ({ category_id: mood.id, room_id: mood.room_id, title_id: t.id, confidence: t.sim ?? null, via: "check" })), { onConflict: "category_id,title_id" });
  const drop = no.map((t) => t.id);
  for (let i = 0; i < drop.length; i += 150) await admin.from("category_titles").delete().eq("category_id", mood.id).in("title_id", drop.slice(i, i + 150));
  // band for titles that arrive later: ≥ cut_hi → labelled straight away; cut_lo..cut_hi → Gemini checks; below → skipped
  const ys = yes.map((t) => t.sim).filter((x: any) => typeof x === "number") as number[];
  const ns = no.map((t) => t.sim).filter((x: any) => typeof x === "number") as number[];
  const cut_lo = ys.length ? Math.min(...ys) - 0.02 : (cands.map((c: any) => c.sim as number).filter((x) => x != null).sort((a, b) => b - a)[9] ?? 0.7);
  const cut_hi = ys.length >= 4 ? Math.max(quantile(ys, 0.75), ns.length ? Math.max(...ns) + 0.01 : 0) : 2;
  const failed = verdict.filter((v) => v === null).length;
  // without a fingerprint the scan is redone later (labelled_at stays empty) so the category also gets the closer, fingerprint-based look
  await admin.from("room_moods").update({ meaning, genres, ...(q ? { embedding: q, cut_lo, cut_hi } : {}),
    labelled_at: failed > all.length / 2 || !q ? null : new Date().toISOString() }).eq("id", mood.id);
  return { meaning, checked: all.length, yes: yes.length, removed: drop.length, failed, cut_lo, cut_hi };
}

// ---------- new arrivals: deck rows not yet checked, matched against the room's categories ----------
async function labelNew(admin: any, roomId: string, forceCat: string | null) {
  const { data: rows } = await admin.from("room_deck").select(`title_id, titles!inner(${LCOLS})`).eq("room_id", roomId)
    .is("label_checked_at", null).limit(120);
  if (!rows?.length) return { checked: 0, labelled: 0 };
  const ids = rows.map((r: any) => r.title_id as string);
  const [{ data: cats }, { data: have }] = await Promise.all([
    admin.from("room_moods").select("id,label,meaning,genres,embedding,cut_lo,cut_hi").eq("room_id", roomId),
    admin.from("category_titles").select("category_id,title_id").eq("room_id", roomId).in("title_id", ids),
  ]);
  const usable = (cats ?? []).filter((c: any) => c.embedding || c.genres?.length || c.id === forceCat);
  const has = new Set((have ?? []).map((h: any) => h.category_id + "|" + h.title_id));
  const auto: any[] = [], gray: FitItem[] = [], graySim: (number | null)[] = [];
  for (const c of usable) {
    const cv = parseVec(c.embedding);
    for (const r of rows) {
      const t = r.titles;
      if (has.has(c.id + "|" + t.id)) continue;
      const sim = cosine(cv, parseVec(t.embedding));
      // no fingerprint on one side (e.g. quota): share a TMDB genre with the category → let Gemini decide
      const genreHit = sim == null && (c.genres ?? []).some((g: string) => (t.genres ?? []).includes(g));
      if (sim != null && c.cut_hi != null && sim >= c.cut_hi) auto.push({ category_id: c.id, room_id: roomId, title_id: t.id, confidence: sim, via: "auto" });
      else if (c.id === forceCat || genreHit || (sim != null && c.cut_lo != null && sim >= c.cut_lo)) { gray.push({ cat: c, t: { ...t, embedding: undefined } }); graySim.push(sim); }
    }
  }
  const verdict = gray.length ? await checkFit(gray) : [];
  const add = [...auto, ...gray.flatMap((g, i) => verdict[i] === true ? [{ category_id: g.cat.id, room_id: roomId, title_id: g.t.id, confidence: graySim[i], via: "check" }] : [])];
  if (add.length) await admin.from("category_titles").upsert(add, { onConflict: "category_id,title_id", ignoreDuplicates: true });
  // a row whose check failed stays unchecked, so it's tried again next time
  const failedIds = new Set(gray.filter((_, i) => verdict[i] === null).map((g) => g.t.id));
  const done = ids.filter((id: string) => !failedIds.has(id));
  if (done.length) await admin.from("room_deck").update({ label_checked_at: new Date().toISOString() }).eq("room_id", roomId).in("title_id", done);
  return { checked: done.length, labelled: add.length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = createClient(URL_, SERVICE);
    const body = await req.json();
    const roomId = body.room_id as string;
    if (req.headers.get("x-cron")) { // server-side calls (same secret as the deck function's cron)
      const { data: sec } = await admin.from("server_keys").select("value").eq("name", "cron").maybeSingle();
      if (!sec?.value?.secret || req.headers.get("x-cron") !== sec.value.secret) return json({ error: "forbidden" }, 403);
    } else {
      const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
      const { data: { user } } = await userClient.auth.getUser();
      if (!user) return json({ error: "not signed in" }, 401);
      const { data: isMem } = await userClient.rpc("is_member", { r: roomId });
      if (!isMem) return json({ error: "not a member" }, 403);
    }

    if (body.action === "label_category") {
      const { data: mood } = await admin.from("room_moods").select("id,room_id,label").eq("id", body.mood_id).eq("room_id", roomId).maybeSingle();
      if (!mood) return json({ error: "no such category" }, 404);
      return json(await labelCategory(admin, mood));
    }
    if (body.action === "label_new") return json(await labelNew(admin, roomId, body.force_cat ?? null));
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
