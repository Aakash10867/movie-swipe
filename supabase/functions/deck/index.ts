// Movie Swipe "deck" function: AI recommendations + TMDB lookups.
// Secrets: TMDB_TOKEN (read access token or v3 key), GEMINI_API_KEY (+ optional GEMINI_API_KEY_2..5), optional GEMINI_MODEL.
import { createClient } from "npm:@supabase/supabase-js@2";
import * as Mix from "./mix.js";
import { castOf, certOf, isMature, keywordsOf, partsOf, seasonsOf, type Part } from "./meta.ts";
import { betaSample, dot, embed, fingerprintText, kmeans, mmrPick, parseVec, sampleIslands, scoreAll, unit } from "./rank.ts";
import { gfetch, GEMINI_KEYS, firstGood } from "../_shared/gemini.ts";
import { seenLine } from "../_shared/seen.ts";
// work that may finish after the response (fingerprints): kept alive by Supabase's runtime
// deno-lint-ignore no-explicit-any
const background = (p: Promise<unknown>) => { const rt = (globalThis as any).EdgeRuntime; if (rt?.waitUntil) rt.waitUntil(p); };

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const TMDB = Deno.env.get("TMDB_TOKEN") ?? "";
const GEMINI = GEMINI_KEYS[0] ?? ""; // any configured key; gfetch picks the actual one per call

async function tmdb(path: string, params: Record<string, string | number | undefined> = {}) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
  const headers: Record<string, string> = { accept: "application/json" };
  if (TMDB.length > 40) headers.Authorization = `Bearer ${TMDB}`;
  else u.searchParams.set("api_key", TMDB);
  const r = await fetch(u, { headers });
  if (!r.ok) throw new Error(`TMDB ${r.status} ${path}`);
  return r.json();
}

type Title = {
  id: string; tmdb_id: number; media_type: "movie" | "tv"; title: string; year: number | null;
  overview: string; poster_path: string | null; backdrop_path: string | null; rating: number | null;
  genres: string[]; runtime: number | null; providers: unknown; updated_at: string; original_language: string | null; votes: number | null;
  seasons?: number | null; show_status?: string | null; next_air?: string | null; season_air?: string | null;
  cast_names?: string[]; directors?: string[]; collection_id?: number | null; collection_name?: string | null; collection_part?: number | null;
  cert?: string | null; mature?: boolean; keywords?: string[]; meta_at?: string;
};

const LANG_NAMES: Record<string, string> = { en: "English", hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", ko: "Korean", ja: "Japanese", es: "Spanish" };
function describePrefs(name: string, prefs: Record<string, any>, note?: string | null) {
  const parts: string[] = [];
  if (prefs.never?.length) parts.push(`never wants: ${prefs.never.join(", ")}`);
  if (prefs.langs?.length && !prefs.langs.includes("any")) parts.push(`languages OK: ${prefs.langs.map((l: string) => LANG_NAMES[l] ?? l).join(", ")}`);
  if (prefs.genres?.length) parts.push(`loves: ${prefs.genres.join(", ")}`);
  if (prefs.length?.[0] && prefs.length[0] !== "any") parts.push(`prefers films ${prefs.length[0] === "90" ? "under 1.5h" : "under 2h"}`);
  if (prefs.era?.length && !prefs.era.includes("mix")) parts.push(`era: ${prefs.era.join(", ")}`);
  if (prefs.series?.[0] && prefs.series[0] !== "either") parts.push(`series: ${prefs.series[0]}`);
  const chip = (v: string) => Object.entries(prefs).filter(([k, a]) => k.startsWith("topic:") && (Array.isArray(a) ? a[0] : a) === v).map(([k]) => k.slice(6));
  if (chip("more").length) parts.push(`wants a bit more of: ${chip("more").join(", ")}`);
  if (chip("less").length) parts.push(`wants a bit less of: ${chip("less").join(", ")}`);
  if (note) parts.push(`own note: "${note}"`);
  return parts.length ? `- ${name}: ${parts.join("; ")}` : "";
}

// franchise parts, cached per warm instance
const collCache = new Map<number, Promise<Part[]>>();
const collectionParts = (id: number) => {
  if (!collCache.has(id)) collCache.set(id, tmdb(`/collection/${id}`).then(partsOf).catch(() => { collCache.delete(id); return [] as Part[]; }));
  return collCache.get(id)!;
};

async function details(media: "movie" | "tv", id: number): Promise<Title> {
  const extra = media === "movie" ? "watch/providers,credits,keywords,release_dates" : "watch/providers,aggregate_credits,keywords,content_ratings";
  const d = await tmdb(`/${media}/${id}`, { append_to_response: extra });
  const date = media === "movie" ? d.release_date : d.first_air_date;
  const pin = d["watch/providers"]?.results?.IN ?? null;
  const providers = pin
    ? {
      link: pin.link,
      stream: (pin.flatrate ?? []).map((p: any) => p.provider_name),
      rent: (pin.rent ?? []).map((p: any) => p.provider_name),
    }
    : null;
  const keywords = keywordsOf(d), cert = certOf(d, media);
  const coll = media === "movie" ? d.belongs_to_collection : null;
  let collection_part: number | null = null;
  if (coll?.id) { const i = (await collectionParts(coll.id)).findIndex((p) => p.id === id); collection_part = i >= 0 ? i + 1 : null; }
  return {
    id: `${media}:${id}`, tmdb_id: id, media_type: media,
    title: media === "movie" ? d.title : d.name,
    year: date ? Number(date.slice(0, 4)) : null,
    overview: d.overview ?? "", poster_path: d.poster_path, backdrop_path: d.backdrop_path,
    rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
    genres: (d.genres ?? []).map((g: any) => g.name),
    runtime: media === "movie" ? d.runtime ?? null : d.episode_run_time?.[0] ?? null,
    providers, updated_at: new Date().toISOString(), original_language: d.original_language ?? null, votes: d.vote_count ?? null,
    ...(media === "tv" ? seasonsOf(d) : { seasons: null, show_status: null, season_air: null, next_air: null }),
    ...castOf(d, media), keywords, cert, mature: isMature(cert, keywords),
    collection_id: coll?.id ?? null, collection_name: coll?.name ?? null, collection_part,
    meta_at: new Date().toISOString(),
  };
}

async function findTitle(media: "movie" | "tv", name: string, year?: number) {
  const params: Record<string, string | number | undefined> = { query: name, include_adult: "false" };
  if (year) params[media === "movie" ? "year" : "first_air_date_year"] = year;
  let r = await tmdb(`/search/${media}`, params);
  if (!r.results?.length && year) r = await tmdb(`/search/${media}`, { query: name });
  const hit = r.results?.[0];
  return hit ? details(media, hit.id) : null;
}

// ---------- Gemini model hierarchy (free tier): most powerful first ----------
// A model that hits its limit is skipped (1 min, or 1 h once its daily quota is used up) and the next one is tried.
// Exact API ids are discovered from Google's model list at runtime.
const POWER_ORDER = [/^gemini-4-hydrogen/, /^gemini-3\.8-flash/, /^gemini-3\.6-flash/, /^gemini-3-flash/,
  /^gemini-3\.1-flash-lite/, /^gemini-3\.5-flash-lite/, /^gemini-2\.5-flash-lite/, /^gemma-4-31b/, /^gemma-4-26b/];
// The "what we've learned" summary is easy work: it starts at the cheapest model so the strong ones stay free for picking cards.
// Refills run all day, so they lean on Flash Lite (500 a day per key) and keep the strong models (20 a day) as backup.
const PICK_ORDER = [...POWER_ORDER.slice(4, 6), ...POWER_ORDER.slice(0, 4), ...POWER_ORDER.slice(6)];
const SUMMARY_ORDER = [...POWER_ORDER.slice(4), ...POWER_ORDER.slice(0, 4).reverse()];
const STATIC_IDS = ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemma-4-31b-it", "gemma-4-26b-it"];
const NOT_TEXT = /tts|image|live|audio|transcribe|embedding|robotics|computer|translate|native/i;
let modelIds: string[] | null = null;
const cooldown = new Map<string, number>(); // model -> time it can be tried again
async function availableModels(): Promise<string[]> {
  if (modelIds) return modelIds;
  try {
    const ids: string[] = [];
    let page = "";
    do {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}${page ? "&pageToken=" + page : ""}`);
      const d = await r.json();
      for (const m of d.models ?? []) if ((m.supportedGenerationMethods ?? []).includes("generateContent")) ids.push(String(m.name).replace("models/", ""));
      page = d.nextPageToken ?? "";
    } while (page);
    modelIds = ids.filter((i) => !NOT_TEXT.test(i));
  } catch { modelIds = STATIC_IDS; }
  if (!modelIds.length) modelIds = STATIC_IDS;
  return modelIds;
}
function pickIds(all: string[], order: RegExp[]) {
  const out: string[] = [];
  for (const re of order) {
    const hits = all.filter((i) => re.test(i) && !out.includes(i))
      .filter((i) => !(re.source.includes("flash") && !re.source.includes("lite") && i.includes("lite"))) // "flash" shouldn't grab "flash-lite"
      .sort((a, b) => Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)) || a.length - b.length);
    if (hits[0]) out.push(hits[0]);
  }
  return out;
}
function parseJson(text: string) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const m = text.match(/[\[{][\s\S]*[\]}]/); // models without JSON mode may wrap it in prose/markdown
  if (m) return JSON.parse(m[0]);
  throw new Error("bad json");
}
async function gemini(prompt: string, task: "picks" | "summary" = "picks"): Promise<any> {
  const custom = Deno.env.get("GEMINI_MODEL");
  const order = pickIds(await availableModels(), task === "picks" ? PICK_ORDER : SUMMARY_ORDER);
  const models = [...new Set([custom, ...order].filter(Boolean) as string[])].filter((m) => (cooldown.get(m) ?? 0) <= Date.now());
  try {
    const { model, out } = await firstGood(models, async (m, signal) => {
      const gemma = m.startsWith("gemma");
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
        method: "POST", signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt + (gemma ? "\nReply with the JSON only." : "") }] }],
          generationConfig: gemma ? { temperature: 0.9 } : { responseMimeType: "application/json", temperature: 0.9 },
        }),
      });
      if (!r.ok) {
        const body = (await r.text()).slice(0, 200);
        if (r.status === 429) cooldown.set(m, Date.now() + (/day|daily|PerDay/i.test(body) ? 3600_000 : 60_000));
        if (r.status === 404) cooldown.set(m, Date.now() + 24 * 3600_000);
        if (r.status === 503) cooldown.set(m, Date.now() + 15 * 60_000);
        console.log(`gemini ${m} failed (${task}): ${r.status} ${body}`);
        throw new Error(`${r.status} ${body}`);
      }
      const d = await r.json();
      const text = d.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
      try { return parseJson(text); } catch { console.log(`gemini ${m} gave bad json (${task})`); throw new Error("bad json"); }
    });
    console.log(`gemini ok: ${model} (${task})`);
    return out;
  } catch (e) { throw new Error("Gemini failed: " + (e as Error).message); }
}

// (Dec 16 2026) the database hands back at most 1,000 rows per ask; a room's deck and swipes pass that, and the newest rows
// (a changed row moves to the end of the table) were the ones cut off. Lists that can pass 1,000 rows are read in pages.
async function allRows(make: () => any, page = 1000): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await make().range(from, from + page - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < page) return out;
  }
}

async function roomContext(admin: any, roomId: string) {
  const { data: room } = await admin.from("rooms").select("taste_notes, learned_summary").eq("id", roomId).single();
  const { data: mrows } = await admin.from("room_members").select("user_id").eq("room_id", roomId);
  const ids = (mrows ?? []).map((m: any) => m.user_id);
  const { data: profs } = await admin.from("profiles").select("id,name,note").in("id", ids);
  const { data: prefRows } = await admin.from("user_prefs").select("user_id,key,answer").in("user_id", ids).not("answer", "is", null);
  const prefs: Record<string, Record<string, any>> = {};
  for (const r of prefRows ?? []) (prefs[r.user_id] ||= {})[r.key] = r.answer;
  const nameOf = (uid: string) => (profs ?? []).find((p: any) => p.id === uid)?.name ?? "someone";
  const prefText = ids.map((id: string) => describePrefs(nameOf(id), prefs[id] ?? {}, (profs ?? []).find((p: any) => p.id === id)?.note)).filter(Boolean).join("\n");
  const { data: swipes } = await admin.from("swipes")
    .select("user_id,title_id,status,liked,unrated,titles(title,year,media_type,genres,original_language,runtime,votes,rating)").in("user_id", ids)
    .order("updated_at", { ascending: false }).limit(400);
  return { room, ids, prefs, nameOf, prefText, swipes: swipes ?? [] };
}

// ---------- shared: what the room's taste looks like in embedding space, and how each way of gathering is doing ----------
type Pick = {
  tmdb_id: number; media_type: "movie" | "tv"; title: string; year: number | null; overview: string; genres: string[];
  original_language: string | null; votes: number; rating: number; slot: string; arm: "core" | "nearby"; reason: string | null;
  full?: Title; existing?: boolean; vec: number[] | null; key: string; base: number; score?: number;
};
const fromList = (x: any, media: "movie" | "tv", nameById: Map<number, string>, slot: string, arm: "core" | "nearby", reason: string | null = null): Pick => ({
  tmdb_id: x.id, media_type: media, title: x.title ?? x.name ?? "", year: Number((x.release_date ?? x.first_air_date ?? "").slice(0, 4)) || null,
  overview: x.overview ?? "", genres: (x.genre_ids ?? []).map((i: number) => nameById.get(i)).filter(Boolean) as string[],
  original_language: x.original_language ?? null, votes: x.vote_count ?? 0, rating: x.vote_average ?? 0, slot, arm, reason,
  vec: null, key: `${media}:${x.id}`, base: 0,
});
const fromTitle = (t: Title, slot: string, arm: "core" | "nearby", reason: string | null, base = 0): Pick => ({
  tmdb_id: t.tmdb_id, media_type: t.media_type, title: t.title, year: t.year, overview: t.overview, genres: t.genres ?? [],
  original_language: t.original_language, votes: t.votes ?? 0, rating: Number(t.rating ?? 0), slot, arm, reason, full: t, vec: null, key: t.id, base,
});
const fameKey = (t: { votes?: number | null; rating?: number | null; original_language?: string | null }) =>
  `${Mix.fameOf(t.votes ?? 0, t.rating ?? 0) ?? "small"}:${t.original_language === "hi" ? "hi" : "x"}`;

// never let the taste step break a refill: on any error, cards are still gathered, just ranked without it
async function safeTaste(admin: any, roomId: string, ids: string[], media: "movie" | "tv", catId: string | null, swipes: any[]) {
  try { return await tasteContext(admin, roomId, ids, media, catId, swipes); } catch (e) {
    console.error("taste", e);
    return { islands: [], loved: [], catLoved: [], catLovedIds: [] as string[], nos: [], recent: [], nearbyShare: 0.25, arms: null, seenRate: (_: any) => 0 };
  }
}
async function tasteContext(admin: any, roomId: string, ids: string[], media: "movie" | "tv", catId: string | null, swipes: any[]) {
  const [{ data: pos }, { data: nos }, { data: recent }, { data: deck }] = await Promise.all([
    admin.from("swipes").select("user_id,title_id,status,liked,titles!inner(media_type,embedding)").in("user_id", ids)
      .eq("titles.media_type", media).in("status", ["want", "maybe", "watched"]).not("titles.embedding", "is", null)
      .order("updated_at", { ascending: false }).limit(300),
    admin.from("swipes").select("title_id,titles!inner(media_type,embedding)").in("user_id", ids).eq("status", "no")
      .eq("titles.media_type", media).not("titles.embedding", "is", null).order("updated_at", { ascending: false }).limit(120),
    admin.from("room_deck").select("titles!inner(media_type,embedding)").eq("room_id", roomId).eq("titles.media_type", media)
      .not("titles.embedding", "is", null).order("added_at", { ascending: false }).limit(40),
    allRows(() => admin.from("room_deck").select("title_id,source,mood_tag").eq("room_id", roomId).order("title_id")).then((data) => ({ data })),
  ]);
  // "Seen, liked it" pulls like Want; "Seen, meh" (and not rated yet) is neutral; "Seen, didn't like it" pushes away twice as hard as a left swipe
  const loved = (pos ?? []).filter((s: any) => s.status !== "watched" || s.liked === true)
    .map((s: any) => ({ uid: s.user_id as string, id: s.title_id as string, v: parseVec(s.titles.embedding) })).filter((x: any) => x.v) as { uid: string; id: string; v: number[] }[];
  const noVecs = (nos ?? []).map((s: any) => parseVec(s.titles.embedding)).filter(Boolean) as number[][];
  for (const s of pos ?? []) if (s.status === "watched" && s.liked === false) { const v = parseVec(s.titles.embedding); if (v) noVecs.push(v, v); }
  // answers to the once-a-day taste question ("Aakash has been loving titles like X. Good for a movie night?"), key taste:<title id>
  const { data: tq } = await admin.from("user_prefs").select("user_id,key,answer").in("user_id", ids).like("key", "taste:%").not("answer", "is", null);
  if (tq?.length) {
    const { data: tv } = await admin.from("titles").select("id,embedding").in("id", tq.map((r: any) => r.key.slice(6)));
    const vecOf = new Map<string, number[] | null>((tv ?? []).map((t: any) => [t.id, parseVec(t.embedding)]));
    for (const r of tq) {
      const v = vecOf.get(r.key.slice(6)), a = Array.isArray(r.answer) ? r.answer[0] : r.answer;
      if (!v) continue;
      if (a === "no") noVecs.push(v, v);
      else for (let i = 0; i < (a === "yes" ? 3 : 1); i++) loved.push({ uid: r.user_id, id: r.key.slice(6), v });
    }
  }
  const islands = ids.flatMap((uid) => { const mine = loved.filter((l) => l.uid === uid); return mine.length >= 3 ? kmeans(mine, uid) : []; });
  const deckRow = new Map((deck ?? []).map((d: any) => [d.title_id, d]));
  const inCat = (tid: string) => { const d: any = deckRow.get(tid); return d && (catId ? d.mood_tag === catId : !d.mood_tag); };
  const catLovedRows = catId ? loved.filter((l) => inCat(l.id)) : [];
  // Thompson sampling: was "nearby" or the usual way doing better lately in this category? (hit = want/maybe/loved by anyone, miss = no)
  const arms = { core: { h: 0, m: 0 }, nearby: { h: 0, m: 0 } };
  for (const s of swipes) {
    const d: any = deckRow.get(s.title_id);
    if (!d || !inCat(s.title_id) || ["calibration", "manual"].includes(d.source)) continue;
    const a = d.source === "nearby" ? arms.nearby : arms.core;
    if (Mix.isPositive(s)) a.h++; else if (s.status === "no") a.m++;
  }
  const tn = betaSample(arms.nearby.h, arms.nearby.m), tc = betaSample(arms.core.h, arms.core.m);
  const nearbyShare = Math.max(0.25, Math.min(0.7, tn / (tn + tc)));
  // likely-seen: for each person, how often they've already watched titles of this fame + language; the higher of the two counts
  const rate = new Map<string, number>();
  for (const uid of ids) {
    const per = new Map<string, { w: number; n: number }>();
    for (const s of swipes) if (s.user_id === uid && s.titles) { const k = fameKey(s.titles); const e = per.get(k) ?? { w: 0, n: 0 }; e.n++; if (s.status === "watched") e.w++; per.set(k, e); }
    for (const [k, e] of per) if (e.n >= 5) rate.set(k, Math.max(rate.get(k) ?? 0, e.w / e.n));
  }
  return {
    islands, loved, catLoved: catLovedRows.map((l) => l.v), catLovedIds: catLovedRows.map((l) => l.id),
    nos: noVecs,
    recent: (recent ?? []).map((d: any) => parseVec(d.titles.embedding)).filter(Boolean) as number[][],
    nearbyShare, arms, seenRate: (t: any) => rate.get(fameKey(t)) ?? 0,
  };
}

// nearby: titles TMDB viewers pair with ones the room loved, and the closest titles already in the catalogue (pgvector)
async function gatherNearby(admin: any, roomId: string, media: "movie" | "tv", seeds: { id: string; title?: string }[], centroids: number[][],
  nameById: Map<number, string>, keep: (x: { genres: string[]; original_language: string | null; key: string; title: string }) => boolean) {
  const recs = await Promise.all(seeds.map(async (s) => {
    try {
      const d = await tmdb(`/${media}/${Number(String(s.id).split(":")[1])}/recommendations`);
      return (d.results ?? []).filter((x: any) => x.poster_path && (x.vote_count ?? 0) >= 50)
        .map((x: any) => fromList(x, media, nameById, "fit", "nearby", s.title ? `Close to ${s.title}` : null));
    } catch { return []; }
  }));
  const vecs = await Promise.all(centroids.map(async (c) => {
    const { data } = await admin.rpc("nearby_titles", { q: JSON.stringify(c), room: roomId, media, n: 15 });
    return (data ?? []).filter((r: any) => r.sim >= 0.72).map((r: any) => ({
      tmdb_id: r.tmdb_id, media_type: media, title: r.title, year: r.year, overview: r.overview ?? "", genres: r.genres ?? [],
      original_language: r.original_language, votes: r.votes ?? 0, rating: Number(r.rating ?? 0), slot: "fit", arm: "nearby" as const,
      reason: "Close to what you've liked", existing: true, vec: unit(r.embedding.map(Number)), key: r.id, base: 0,
    }));
  }));
  return [...recs.flat(), ...vecs.flat()].filter((x) => keep(x));
}

// Give candidates a vector: first any fingerprint already stored for that title (free), then embed at most
// EMBED_CAP more (the rest are ranked without one). Embedding is paced across the keys; when every key is full
// the call returns at once and the refill goes on without vectors, so cards never wait on fingerprints.
const EMBED_CAP = 40;
async function withVectors(cands: Pick[], admin?: any) {
  let need = cands.filter((c) => !c.vec);
  if (admin && need.length) {
    const keys = [...new Set(need.map((c) => c.key))];
    for (let i = 0; i < keys.length; i += 150) {
      const { data } = await admin.from("titles").select("id,embedding").in("id", keys.slice(i, i + 150)).not("embedding", "is", null);
      const got = new Map<string, number[] | null>((data ?? []).map((r: any) => [r.id, parseVec(r.embedding)]));
      for (const c of need) { const v = got.get(c.key); if (v?.length === 768) c.vec = v; }
    }
    need = need.filter((c) => !c.vec);
  }
  need = need.map((c) => [Math.random(), c] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, EMBED_CAP);
  const vs = await embed(need.map((c) => fingerprintText(c)));
  need.forEach((c, i) => (c.vec = vs[i]));
  return cands;
}

// Franchise order: never deal Part 2 before Part 1. If the room hasn't all watched an earlier part, swap in the
// earliest one nobody's finished; drop the card if that part is already in the deck or someone passed on it.
async function franchiseFix(admin: any, roomId: string, t: Title): Promise<{ t: Title; reason: string | null } | null> {
  if (!t.collection_id || !t.collection_part || t.collection_part < 2) return { t, reason: null };
  const parts = await collectionParts(t.collection_id);
  if (!parts.length) return { t, reason: null };
  const keys = parts.map((p) => `movie:${p.id}`);
  const { data: mem } = await admin.from("room_members").select("user_id").eq("room_id", roomId);
  const ids = (mem ?? []).map((m: any) => m.user_id);
  const [{ data: sw }, { data: dk }] = await Promise.all([
    admin.from("swipes").select("user_id,title_id,status").in("user_id", ids).in("title_id", keys),
    admin.from("room_deck").select("title_id").eq("room_id", roomId).in("title_id", keys),
  ]);
  const allWatched = (k: string) => ids.every((u: string) => (sw ?? []).some((x: any) => x.user_id === u && x.title_id === k && x.status === "watched"));
  const first = parts.find((p) => !allWatched(`movie:${p.id}`));
  if (!first || first.id === t.tmdb_id) return { t, reason: null };
  const fk = `movie:${first.id}`;
  if ((sw ?? []).some((x: any) => x.title_id === fk) || (dk ?? []).some((x: any) => x.title_id === fk)) return null;
  try {
    const f = await details("movie", first.id);
    const n = parts.findIndex((p) => p.id === first.id);
    return { t: f, reason: n === 0 ? `Where ${t.collection_name ?? "the series"} begins` : `Part ${n + 1} of ${t.collection_name ?? "the series"}` };
  } catch { return null; }
}

// fetch full details for the chosen ones, store title + fingerprint, add to the room's deck
async function storePicks(admin: any, roomId: string, picks: Pick[], moodTag: string | null) {
  let full = (await Promise.all(picks.map(async (p) => {
    if (p.existing) return { p, t: null as Title | null, reason: p.reason };
    try {
      const fx = await franchiseFix(admin, roomId, p.full ?? await details(p.media_type, p.tmdb_id));
      if (!fx) return null;
      return { p, t: fx.t, reason: fx.reason ?? p.reason, swapped: fx.t.id !== p.key };
    } catch { return null; }
  }))).filter((x) => x && (x.p.existing || x.t?.poster_path)) as { p: Pick; t: Title | null; reason: string | null; swapped?: boolean }[];
  full = [...new Map(full.map((f) => [f.t?.id ?? f.p.key, f])).values()];
  const fresh = full.filter((f) => f.t);
  // store the cards first with the list-only vector used for ranking, then re-embed from the full details
  // (director + themes) in the background, so a refill never waits on fingerprints
  if (fresh.length) await admin.from("titles").upsert(fresh.map((f) => {
    const v = f.swapped ? null : f.p.vec;
    return { ...f.t!, ...(v ? { embedding: JSON.stringify(v) } : {}) };
  }));
  if (fresh.length) background((async () => {
    for (let i = 0; i < fresh.length; i += 20) {
      const part = fresh.slice(i, i + 20);
      const vecs = await embed(part.map((f) => fingerprintText(f.t)));
      await Promise.all(part.map((f, j) => vecs[j] ? admin.from("titles").update({ embedding: JSON.stringify(vecs[j]) }).eq("id", f.t!.id) : null));
    }
  })().catch((e) => console.error("embed later", e)));
  if (full.length) {
    await admin.from("room_deck").upsert(full.map((f) => ({
      room_id: roomId, title_id: f.t?.id ?? f.p.key, mood_tag: moodTag,
      source: f.p.arm === "nearby" ? "nearby" : f.p.slot === "fit" ? "balanced" : f.p.slot,
      reason: f.reason,
    })), { onConflict: "room_id,title_id", ignoreDuplicates: true });
  }
  return full.length;
}

// Follow-ups to what the room finished and liked:
//  - films: the next part of a franchise nobody has swiped yet ("Next after X")
//  - series: a show someone liked whose newest season started after they rated it → its card comes back ("Season N is out")
async function followUps(admin: any, roomId: string, ids: string[], media: "movie" | "tv", seen: Set<string>): Promise<Pick[]> {
  try {
    const { data: liked } = await admin.from("swipes").select("user_id,title_id,updated_at,titles!inner(id,title,media_type,collection_id,collection_name,seasons,season_air,show_status)")
      .in("user_id", ids).eq("status", "watched").eq("liked", true).eq("titles.media_type", media).order("updated_at", { ascending: false }).limit(200);
    if (media === "tv") {
      const cutoff = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
      const back = (liked ?? []).filter((s: any) => s.titles.season_air && s.titles.season_air >= cutoff && s.titles.season_air > String(s.updated_at).slice(0, 10) && (s.titles.seasons ?? 1) > 1);
      const uniq = [...new Map(back.map((s: any) => [s.title_id, s])).values()] as any[];
      if (!uniq.length) return [];
      const { data: rows } = await admin.from("room_deck").select("title_id,source,added_at").eq("room_id", roomId).in("title_id", uniq.map((s) => s.title_id));
      // already brought back for this season? (added on/after the season started)
      const due = uniq.filter((s) => !(rows ?? []).some((r: any) => r.title_id === s.title_id && r.source === "season" && String(r.added_at).slice(0, 10) >= s.titles.season_air));
      if (due.length) await admin.from("room_deck").upsert(due.slice(0, 3).map((s) => ({
        room_id: roomId, title_id: s.title_id, source: "season", reason: `Season ${s.titles.seasons} is out`, added_at: new Date().toISOString(),
      })), { onConflict: "room_id,title_id" });
      return [];
    }
    const colls = [...new Map((liked ?? []).filter((s: any) => s.titles.collection_id).map((s: any) => [s.titles.collection_id, s.titles])).values()] as any[];
    const out: Pick[] = [];
    for (const c of colls.slice(0, 6)) {
      const parts = await collectionParts(c.collection_id);
      const watched = new Set((liked ?? []).filter((s: any) => s.titles.collection_id === c.collection_id).map((s: any) => s.title_id));
      const lastIdx = Math.max(...parts.map((p, i) => (watched.has(`movie:${p.id}`) ? i : -1)));
      const next = parts[lastIdx + 1];
      if (!next || seen.has(`movie:${next.id}`)) continue;
      try { out.push(fromTitle(await details("movie", next.id), "sequel", "core", `Next after ${parts[lastIdx].title}`)); } catch { /* skip */ }
      if (out.length >= 2) break;
    }
    return out;
  } catch (e) { console.error("followUps", e); return []; }
}

// ---------- balanced refill without AI: TMDB Discover + calibrated re-ranking (see mix.js) ----------
const genreCache: Record<string, Map<string, number>> = {};
async function genreIds(media: "movie" | "tv") {
  if (genreCache[media]) return genreCache[media];
  const d = await tmdb(`/genre/${media}/list`);
  return (genreCache[media] = new Map((d.genres ?? []).map((g: any) => [g.name, g.id])));
}
const themeIdCache = new Map<string, number | null>();

// ---------- a room's own category → TMDB genres + keywords, when its name is clear enough ----------
// "Heist", "Courtroom dramas", "Space thrillers" resolve; mood names ("Cozy rainy evening") or names TMDB has no keyword for
// don't, and keep the Gemini path. Every word that carries meaning must map to a genre or a well-used keyword.
type Cat = { id: string; label: string; genres: number[]; keywords: number[]; skip: { old?: boolean; foreign?: boolean } };
const FILLER = new Set(["a", "an", "the", "and", "of", "with", "for", "in", "on", "to", "my", "our", "some", "movie", "movies", "film", "films",
  "show", "shows", "series", "tv", "stuff", "type", "kind", "style", "genre", "picks", "pick", "list", "only", "ones", "good", "best", "great"]);
const MOODY = new Set(["cozy", "cosy", "chill", "chilled", "chilling", "rainy", "evening", "evenings", "night", "nights", "tonight", "vibes", "vibe",
  "mood", "feel", "feelgood", "feel-good", "comfort", "comforting", "lazy", "sunday", "weekend", "date", "cute", "sad", "happy", "warm", "late",
  "binge", "light", "fun", "easy", "relaxing", "wholesome", "dark", "intense", "smart", "mindless", "background", "cry", "laugh", "sleepy", "brain",
  // era and fame words aren't TMDB keywords: those categories stay on the AI path (which already lifts the bar for them)
  "old", "older", "classic", "classics", "retro", "vintage", "new", "recent", "latest", "underrated", "hidden", "gems", "popular", "cult"]);
const GENRE_WORDS: Record<string, string[]> = {
  thriller: ["Thriller"], thrillers: ["Thriller"], comedy: ["Comedy"], comedies: ["Comedy"], romance: ["Romance"], romantic: ["Romance"],
  romcom: ["Romance", "Comedy"], romcoms: ["Romance", "Comedy"], horror: ["Horror"], scifi: ["Science Fiction", "Sci-Fi & Fantasy"],
  "sci-fi": ["Science Fiction", "Sci-Fi & Fantasy"], fantasy: ["Fantasy", "Sci-Fi & Fantasy"], animation: ["Animation"], animated: ["Animation"],
  crime: ["Crime"], mystery: ["Mystery"], mysteries: ["Mystery"], drama: ["Drama"], dramas: ["Drama"], action: ["Action", "Action & Adventure"],
  adventure: ["Adventure", "Action & Adventure"], adventures: ["Adventure", "Action & Adventure"], war: ["War", "War & Politics"],
  documentary: ["Documentary"], documentaries: ["Documentary"], docs: ["Documentary"], family: ["Family"], musical: ["Music"], musicals: ["Music"],
  western: ["Western"], westerns: ["Western"], historical: ["History"], history: ["History"],
};
const catCache = new Map<string, { at: number; v: { genres: number[]; keywords: number[]; clear: boolean } }>();
async function resolveCategory(label: string, media: "movie" | "tv") {
  const ck = `${media}|${label.toLowerCase()}`, hit = catCache.get(ck);
  if (hit && hit.at > Date.now() - 6 * 3600_000) return hit.v;
  const gmap = await genreIds(media);
  const words = label.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).filter((w) => w && !FILLER.has(w));
  const none = { genres: [] as number[], keywords: [] as number[], clear: false };
  if (!words.length || words.some((w) => MOODY.has(w))) { catCache.set(ck, { at: Date.now(), v: none }); return none; }
  // a keyword only counts if it's an exact name match and TMDB has a fair number of titles under it
  const keyword = async (phrase: string): Promise<number | null> => {
    const forms = [...new Set([phrase, phrase.replace(/ies$/, "y"), phrase.replace(/s$/, "")])];
    try {
      const k = await tmdb(`/search/keyword`, { query: phrase });
      const m = (k.results ?? []).find((x: any) => forms.includes(String(x.name).toLowerCase()));
      if (!m) return null;
      const d = await tmdb(`/discover/${media}`, { with_keywords: m.id, "vote_count.gte": 20 });
      return (d.total_results ?? 0) >= 15 ? m.id : null;
    } catch { return null; }
  };
  const genres = new Set<number>(), keywords = new Set<number>();
  const whole = words.length > 1 ? await keyword(words.join(" ")) : null;
  if (whole) keywords.add(whole);
  else for (const w of words) {
    const g = (GENRE_WORDS[w] ?? []).map((n) => gmap.get(n)).filter(Boolean) as number[];
    if (g.length) { genres.add(g[0]); continue; }
    const k = await keyword(w);
    if (!k) { catCache.set(ck, { at: Date.now(), v: none }); return none; }
    keywords.add(k);
  }
  const v = { genres: [...genres], keywords: [...keywords], clear: genres.size + keywords.size > 0 };
  catCache.set(ck, { at: Date.now(), v });
  return v;
}

// `cat`: fill one of the room's own categories the same way (its genres/keywords replace the genre draw; themes, cinemas,
// sequels and topic chips are left out; taste comes from what the room loved inside the category)
async function balancedRefill(admin: any, roomId: string, media: "movie" | "tv", count: number, moodKey: string | undefined, cat: Cat | null = null) {
  const { ids, prefs, swipes } = await roomContext(admin, roomId);
  const [deckRows, swipedRows] = await Promise.all([
    allRows(() => admin.from("room_deck").select("title_id, reason, added_at, mood_tag, titles(year,media_type,genres,original_language,runtime,votes,rating)").eq("room_id", roomId).order("title_id")).catch(() => [] as any[]),
    allRows(() => admin.from("swipes").select("title_id").in("user_id", ids).order("user_id").order("title_id")).catch(() => [] as any[]),
  ]);
  const swiped = new Set([...(swipes ?? []), ...swipedRows].map((s: any) => s.title_id)); // every swipe, not only the 400 newest
  const seen = new Set<string>([...(deckRows ?? []).map((d: any) => d.title_id), ...swiped]);
  const queued = (deckRows ?? []).filter((d: any) => !swiped.has(d.title_id) && d.titles?.media_type === media && (!cat || d.mood_tag === cat.id)).map((d: any) => d.titles);
  const skipBar = cat?.skip ?? {};
  const catWhat: Record<string, string> = cat ? {
    ...(cat.genres.length ? { with_genres: cat.genres.join(",") } : {}),
    ...(cat.keywords.length ? { with_keywords: cat.keywords.join("|") } : {}),
  } : {};

  // target mix: each person's (learned from their positive swipes of this media type), averaged for the room
  // learning is a like-rate per bucket: each person's positives against everything they swiped
  const people = ids.map((uid: string) => {
    const mine = (swipes ?? []).filter((s: any) => s.user_id === uid && s.titles?.media_type === media);
    return Mix.personTarget(mine.filter((s: any) => Mix.isPositive(s)).map((s: any) => s.titles), prefs[uid] ?? {}, media, mine.map((s: any) => s.titles));
  });
  const target = Mix.roomTarget(people);
  const moodGenres = moodKey && Mix.MOOD_GENRES[moodKey] ? Mix.MOOD_GENRES[moodKey] : null;
  if (moodGenres) target.genre = Object.fromEntries(Object.entries(target.genre).map(([g, v]) => [g, moodGenres.includes(g) ? (v as number) + 0.05 : 0]));
  if (moodKey === "short" && media === "movie") target.length = { short: 0.5, mid: 0.5, long: 0 };
  const current = Mix.mixOf(queued);

  // hard rules: anyone's "never" genres are filtered out; languages limited to what everyone accepts
  const gmap = await genreIds(media);
  const nameById = new Map([...gmap].map(([n, i]) => [i, n]));
  const never = [...new Set(ids.flatMap((uid: string) => (prefs[uid]?.never ?? []).flatMap((k: string) => Mix.NEVER_GENRES[k] ?? [])))].map((n) => gmap.get(n)).filter(Boolean);
  const langSets = ids.map((uid: string) => prefs[uid]?.langs).filter((l: any) => l?.length && !l.includes("any"));
  // a region's languages that everyone accepts; a random one is asked for per query
  const langsIn = (region: string) => (Mix.REGION_LANGS[region] ?? ["en"]).filter((l: string) => langSets.every((s: string[]) => s.includes(l)));
  const pickLang = (region: string) => { const ls = langsIn(region); return ls.length ? ls[Math.floor(Math.random() * ls.length)] : "en"; };
  const recentOnly = ids.some((uid: string) => { const e = prefs[uid]?.era; return e?.length === 1 && e[0] === "recent"; });

  const dateKey = media === "movie" ? "primary_release_date" : "first_air_date";
  // Don't always ask TMDB for "most popular": each query draws a different ordering and digs to a random page,
  // so the pool isn't the same mainstream top-60 every time. Rating sort needs a vote floor to avoid obscure 10/10s.
  const SORTS = [
    { sort_by: "popularity.desc" }, { sort_by: "popularity.desc" },
    { sort_by: "vote_average.desc", "vote_count.gte": 300 },
    { sort_by: "vote_count.desc" },
    { sort_by: media === "movie" ? "primary_release_date.desc" : "first_air_date.desc", "vote_count.gte": 100 },
  ];
  const discover = async (q: Record<string, any>, slot: string) => {
    const sort: Record<string, any> = SORTS[Math.floor(Math.random() * SORTS.length)];
    const clean = moodKey === "clean" && media === "movie" ? { certification_country: "US", "certification.lte": "PG-13" } : {};
    const without = [...never, ...(q.without_genres ? [q.without_genres] : [])].join(",");
    const base: Record<string, any> = { include_adult: "false", "vote_count.gte": 50, ...clean, ...sort, ...q, without_genres: without };
    // the sort's own vote floor must not undercut the acclaim bar
    if (q["vote_count.gte"] && sort["vote_count.gte"]) base["vote_count.gte"] = Math.max(q["vote_count.gte"], sort["vote_count.gte"]);
    try {
      let d = await tmdb(`/discover/${media}`, { ...base, page: 1 + Math.floor(Math.random() * 8) });
      // asked past the last page? retry on a page that exists
      if (!d.results?.length && (d.total_pages ?? 0) > 0) d = await tmdb(`/discover/${media}`, { ...base, page: 1 + Math.floor(Math.random() * Math.min(d.total_pages, 8)) });
      return (d.results ?? []).filter((x: any) => x.poster_path && !seen.has(`${media}:${x.id}`)).map((x: any) => fromList(x, media, nameById, slot, "core"));
    } catch { return []; }
  };
  // TMDB filters for "acclaimed enough for how far away it is": old and foreign titles need a high rating and many votes
  const barQ = (decade: string | null, region: string): Record<string, number> => {
    const b = Mix.barFor(decade ? Mix.decadeBounds(decade) : null, region, skipBar);
    return b.rating ? { "vote_average.gte": b.rating, "vote_count.gte": b.votes } : {};
  };
  // one query per sampled combination; loosen filters (length → fame → decade → genre) until something comes back.
  // The acclaim bar is never loosened.
  async function query(slot: string, force: Record<string, any> = {}) {
    const decade = force.decade ?? Mix.sampleBucket(target.decade, current.decade);
    const fame = Mix.sampleBucket(target.fame, current.fame), region = force.region ?? Mix.sampleBucket(target.region, current.region);
    const genre = Mix.sampleBucket(target.genre, current.genre), len = media === "movie" ? Mix.sampleBucket(target.length, current.length) : null;
    // inside a mood, keep to its genres: animation/documentary only when the mood itself is about them
    const format = moodGenres ? (moodGenres.includes("Animation") && genre === "Animation" ? "animated" : "live") : Mix.sampleBucket(target.format, current.format);
    const langQ = pickLang(region);
    const bar = barQ(decade, region);
    const [from, to] = Mix.decadeRange(decade);
    // animation / documentary nights replace the genre; live-action leaves both out
    const what = cat ? catWhat : force.keyword ? { with_keywords: force.keyword } : format === "animated" ? { with_genres: 16 } : format === "doc" ? { with_genres: 99 }
      : { with_genres: gmap.get(genre), without_genres: [16, 99].filter((g) => g !== gmap.get(genre)).join(",") };
    const fameQ: Record<string, number> = Mix.fameRange(fame) ?? {};
    const fameOk = !bar["vote_count.gte"] || !fameQ["vote_count.lte"] || fameQ["vote_count.lte"] >= bar["vote_count.gte"];
    // inside a category the language is loosened before the category itself (a Korean heist may not exist; a heist does)
    const layers: Record<string, any>[] = cat ? [
      what, { with_original_language: langQ },
      { [`${dateKey}.gte`]: from, [`${dateKey}.lte`]: to },
      fameOk ? fameQ : {},
      len ? Mix.lengthRange(len) : {},
    ] : [
      { ...what, with_original_language: langQ },
      { [`${dateKey}.gte`]: from, [`${dateKey}.lte`]: to },
      fameOk ? fameQ : {},
      len ? Mix.lengthRange(len) : {},
    ];
    const langAt = cat ? 2 : 1, decadeAt = cat ? 3 : 2; // how many layers must be kept for language / decade to be in the query
    for (let keep = layers.length; keep >= 1; keep--) {
      const q = Object.assign({}, ...layers.slice(0, keep));
      // without the decade layer the bar can't know the era: fall back to the region's bar, and passesBar checks each title's own year
      const filt = keep >= decadeAt ? bar : keep >= langAt ? barQ(null, region) : {};
      const got = await discover({ ...q, ...filt }, slot);
      const ok = got.filter((c: Pick) => Mix.passesBar(c, skipBar));
      if (ok.length >= 3 || keep === 1) return ok;
    }
    return [];
  }

  const nFresh = Math.round(count * 0.15), nExplore = Math.round(count * 0.1), nFit = count - nFresh - nExplore;
  const neverNames = new Set(never.map((i: any) => nameById.get(i)));
  const langOk = (l: string | null) => !l || langSets.every((s: string[]) => s.includes(l));
  const keep = (x: { genres: string[]; original_language: string | null; key: string }) => !seen.has(x.key) && !x.genres.some((g) => neverNames.has(g)) && langOk(x.original_language);
  // the bar applies to everything gathered for ✨ Any except sequels and what's in cinemas
  const keepBar = (x: any) => keep(x) && Mix.passesBar(x, skipBar);
  const taste = await safeTaste(admin, roomId, ids, media, cat?.id ?? null, swipes ?? []);
  const nNearby = Math.round(nFit * taste.nearbyShare);
  // taste islands: two picked with an equal voice for each person; each gathers titles near itself
  const chosen = cat ? [] : sampleIslands(taste.islands, taste.recent, 2);
  const titleOf = new Map<string, string>((swipes ?? []).map((s: any) => [s.title_id, s.titles?.title]));
  let seeds = chosen.flatMap((isl) => [...isl.members].sort(() => Math.random() - 0.5).slice(0, 2)).map((id) => ({ id, title: titleOf.get(id) }));
  // inside a category: seeds and the "close to" direction come from what the room loved there
  let catCentroids: number[][] = [];
  if (cat) {
    seeds = [...new Set(taste.catLovedIds)].sort(() => Math.random() - 0.5).slice(0, 3).map((id) => ({ id, title: titleOf.get(id) }));
    if (taste.catLoved.length >= 2) { const sum = new Array(taste.catLoved[0].length).fill(0); for (const v of taste.catLoved) for (let i = 0; i < sum.length; i++) sum[i] += v[i]; catCentroids = [unit(sum)]; }
  } else if (!seeds.length) seeds = (swipes ?? []).filter((s: any) => s.titles?.media_type === media && (s.status === "want" || s.liked === true)).slice(0, 12)
    .sort(() => Math.random() - 0.5).slice(0, 2).map((s: any) => ({ id: s.title_id, title: s.titles?.title }));
  const since = new Date(Date.now() - 548 * 864e5).toISOString().slice(0, 10);
  // explore: mostly a theme the room hasn't been shown lately (heist, time loop, courtroom…), sometimes the region it has seen least
  const recentThemes = new Set((deckRows ?? []).filter((d: any) => /^Something different: /.test(d.reason ?? ""))
    .sort((a: any, b: any) => String(b.added_at).localeCompare(String(a.added_at))).slice(0, 12).map((d: any) => d.reason.slice(21)));
  const themeChoices = Mix.THEMES.filter((t: string) => !recentThemes.has(t));
  const themePool = themeChoices.length ? themeChoices : Mix.THEMES;
  const theme = themePool[Math.floor(Math.random() * themePool.length)];
  const rareRegion = Object.entries(target.region).filter(([r, p]) => (p as number) > 0 && langsIn(r).length)
    .sort((a, b) => ((current.region?.[a[0]] ?? 0) - (a[1] as number)) - ((current.region?.[b[0]] ?? 0) - (b[1] as number)))[0]?.[0] ?? "en";
  const themeId = async (name: string) => {
    if (themeIdCache.has(name)) return themeIdCache.get(name)!;
    try {
      const k = await tmdb(`/search/keyword`, { query: name });
      const hit = (k.results ?? []).find((x: any) => String(x.name).toLowerCase() === name) ?? k.results?.[0];
      themeIdCache.set(name, hit?.id ?? null); return hit?.id ?? null;
    } catch { return null; }
  };
  const explore = async (): Promise<Pick[]> => {
    if (!cat && Math.random() < 0.65) {
      const id = await themeId(theme);
      if (id) {
        const got = await query("theme", { keyword: id, region: Math.random() < 0.7 ? "en" : rareRegion });
        if (got.length) return got.map((c: Pick) => ({ ...c, reason: `Something different: ${theme}` }));
      }
    }
    return query("explore", { region: rareRegion });
  };
  const today = new Date().toISOString().slice(0, 10);
  const moodOk = (c: Pick) => !moodGenres || c.genres.some((g) => moodGenres.includes(g));
  // trending this week, if recent: one of the sources for the fresh slot
  const trending = async () => {
    try {
      const d = await tmdb(`/trending/${media}/week`);
      return (d.results ?? []).filter((x: any) => x.poster_path && (x.release_date ?? x.first_air_date ?? "") >= since)
        .map((x: any) => fromList(x, media, nameById, "new", "core"));
    } catch { return []; }
  };
  // films in Indian cinemas now or opening within a month
  const theatres = async () => {
    if (media !== "movie") return [];
    const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    const lists = await Promise.all(["now_playing", "upcoming"].map((l) => tmdb(`/movie/${l}`, { region: "IN" }).catch(() => ({ results: [] }))));
    return lists.flatMap((d: any) => d.results ?? []).filter((x: any) => x.poster_path && (x.release_date ?? "") <= soon && (x.release_date ?? "") >= since)
      .map((x: any) => fromList(x, media, nameById, "theatres", "core", (x.release_date ?? "") > today ? "Coming to cinemas soon" : "In cinemas now"));
  };
  // topic chips someone set to "more": now and then (about half of refills) one query for a random one of them —
  // a genre by id, anything else via TMDB's keyword search. Light on purpose: one card at most, never a filter.
  const moreTopics: string[] = [...new Set<string>(ids.flatMap((uid: string) => Object.entries(prefs[uid] ?? {})
    .filter(([k, a]) => k.startsWith("topic:") && (Array.isArray(a) ? a[0] : a) === "more").map(([k]) => k.slice(6))))];
  const topicQuery = async (): Promise<Pick[]> => {
    if (!moreTopics.length || Math.random() < 0.5) return [];
    const topic = moreTopics[Math.floor(Math.random() * moreTopics.length)];
    try {
      const g = [...gmap].find(([n]) => n.toLowerCase() === topic);
      let q: Record<string, any>;
      if (g) q = { with_genres: g[1] };
      else {
        const k = await tmdb(`/search/keyword`, { query: topic });
        const hit = (k.results ?? []).find((x: any) => String(x.name).toLowerCase() === topic) ?? k.results?.[0];
        if (!hit) return [];
        q = { with_keywords: hit.id };
      }
      return (await discover(q, "topic")).map((c: Pick) => ({ ...c, reason: `From: ${topic}` }));
    } catch { return []; }
  };
  // must-see (Netflix's "critically acclaimed" row): loved by many AND watched by many, one card per refill in ✨ Any and moods.
  // From 2000 on, unless someone said they like classics; inside a mood, only that mood's genres.
  const mustSee = async (): Promise<Pick[]> => {
    if (cat) return [];
    const classics = ids.some((uid: string) => (prefs[uid]?.era ?? []).some((e: string) => e === "classic" || e === "mix"));
    const q: Record<string, any> = media === "movie"
      ? { "vote_average.gte": 8, "vote_count.gte": 5000 } : { "vote_average.gte": 8.2, "vote_count.gte": 1500 };
    if (!classics) q[`${dateKey}.gte`] = "2000-01-01";
    if (moodGenres) q.with_genres = moodGenres.map((g) => gmap.get(g)).filter(Boolean).join("|");
    const got = await discover(q, "mustsee");
    return got.map((c: Pick) => ({ ...c, reason: "Must-see: loved by millions" }));
  };
  const [corePools, nearbyPool, freshPool, explorePool, trendPool, theatrePool, extraPicks, topicPool, mustPool] = await Promise.all([
    Promise.all(Array.from({ length: 4 }, () => query("fit"))),
    gatherNearby(admin, roomId, media, seeds, cat ? catCentroids : chosen.map((i) => i.centroid), nameById, keep),
    // fresh: released in the last 18 months — any region; foreign new releases need a good early rating
    nFresh ? (async () => {
      const region = Mix.sampleBucket(target.region, current.region), far = region !== "en" && region !== "hi";
      const q = { ...catWhat, [`${dateKey}.gte`]: since, "vote_count.gte": far ? 40 : 20, ...(far && !skipBar.foreign ? { "vote_average.gte": 7 } : {}) };
      const got = await discover({ ...q, with_original_language: pickLang(region) }, "new");
      // a category's new releases in that language may not exist: try again in any language
      return cat && got.length < 3 ? [...got, ...await discover(q, "new")] : got;
    })() : Promise.resolve([]),
    // explore (epsilon-greedy): a theme or region the room rarely sees — no longer the oldest decade
    nExplore ? explore() : Promise.resolve([]),
    nFresh && !cat ? trending() : Promise.resolve([]),
    cat || (moodKey && moodKey !== "any" && !moodGenres) ? Promise.resolve([]) : theatres(),
    !cat && (!moodKey || moodKey === "any") ? followUps(admin, roomId, ids, media, seen) : Promise.resolve([] as Pick[]),
    !cat && (!moodKey || moodKey === "any") ? topicQuery() : Promise.resolve([] as Pick[]),
    mustSee(),
  ]);

  const shuffle = <T,>(a: T[]) => a.map((x) => [Math.random(), x] as const).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
  const taken = new Set<string>();
  const uniqP = (arr: Pick[], cap: number) => shuffle(arr).filter((c) => keep(c) && !taken.has(c.key) && (taken.add(c.key), true)).slice(0, cap);
  const barP = (arr: Pick[]) => arr.filter((c) => keepBar(c));
  const coreC = uniqP(barP(corePools.flat() as Pick[]), 60), nearC = uniqP(barP(nearbyPool as Pick[]), 50);
  const freshC = uniqP(barP([...trendPool, ...freshPool] as Pick[]), 20), exploreC = uniqP(barP(explorePool as Pick[]), 15);
  const theatreC = uniqP((theatrePool as Pick[]).filter(moodOk), 10), topicC = uniqP(barP(topicPool as Pick[]), 10);
  const mustC = uniqP(barP(mustPool as Pick[]), 10);
  const everyone = [...coreC, ...nearC, ...freshC, ...exploreC, ...theatreC, ...topicC, ...mustC];
  try { await withVectors(everyone, admin); } catch (e) { console.error("embed", e); }
  // inside a category: also rank by closeness to what the category's name means (its fingerprint)
  let catVec: number[] | null = null;
  if (cat) { try { catVec = (await embed([`${cat.label} (${media === "tv" ? "series" : "films"})`]))[0]; } catch { /* rank without it */ } }
  // one ranker: close to the room's tastes, a light pull away from no's, likely-already-seen down, quality and the room's mix up a little
  scoreAll(everyone, {
    islands: taste.islands, catLoved: cat ? taste.catLoved : [], nos: taste.nos,
    extra: (c: Pick) => 2 * Mix.balanceBonus({ ...c, runtime: null }, target, current) - 1.2 * taste.seenRate(c)
      + Math.max(-0.4, Math.min(0.4, (c.rating - 6.5) / 2)) + 0.3 * Math.random() + (catVec && c.vec ? 2 * dot(c.vec, catVec) : 0),
  });
  const fit = mmrPick([...coreC, ...nearC], nFit, { core: nFit - nNearby, nearby: nNearby });
  const byScore = (a: Pick, b: Pick) => (b.score ?? 0) - (a.score ?? 0);
  // at most one cinema card per refill; sequels to films you finished ride along on top of the count
  const all = [...fit, ...freshC.sort(byScore).slice(0, nFresh), ...exploreC.sort(byScore).slice(0, nExplore),
    ...theatreC.sort(byScore).slice(0, 1), ...topicC.sort(byScore).slice(0, 1), ...mustC.sort(byScore).slice(0, 1), ...(extraPicks as Pick[]).filter((c) => keep(c) && !taken.has(c.key))];
  // top up if a slot came back short
  for (const c of [...coreC, ...nearC].sort(byScore)) { if (all.length >= count) break; if (!all.includes(c)) all.push(c); }
  const added = await storePicks(admin, roomId, all, cat?.id ?? null);
  return { added, pools: { mustsee: mustC.length, topic: topicC.length, theatres: theatreC.length, followups: (extraPicks as Pick[]).length, core: coreC.length, nearby: nearC.length, fresh: freshC.length, explore: exploreC.length },
    nearby: { share: Math.round(taste.nearbyShare * 100) / 100, picked: all.filter((c) => c.arm === "nearby").length, arms: taste.arms, islands: taste.islands.length },
    embedded: everyone.filter((c) => c.vec).length };
}
const label = (s: any) => s.status === "watched" ? seenLine(s) : s.status === "no" ? "not interested" : s.status === "want" ? "wants to watch" : "maybe";

// Keeps stored titles current: fills the new detail columns for older titles, and re-checks running series weekly
// (that's what spots a new season). Called by a daily cron with the x-cron secret; each call does up to `n` titles.
async function refreshTitles(admin: any, n: number) {
  const week = new Date(Date.now() - 7 * 864e5).toISOString();
  const [{ data: missing }, { data: running }] = await Promise.all([
    admin.from("titles").select("id,tmdb_id,media_type").is("meta_at", null).limit(n),
    admin.from("titles").select("id,tmdb_id,media_type").eq("media_type", "tv").in("show_status", ["Returning Series", "In Production"]).lt("meta_at", week).limit(n),
  ]);
  const todo = [...(missing ?? []), ...(running ?? [])].slice(0, n);
  const got: Title[] = [];
  for (let i = 0; i < todo.length; i += 8) {
    const batch = await Promise.all(todo.slice(i, i + 8).map((t: any) => details(t.media_type, t.tmdb_id).catch(() => null)));
    got.push(...(batch.filter(Boolean) as Title[]));
  }
  if (!got.length) return { refreshed: 0, left: 0 };
  const vecs = await embed(got.map((t) => fingerprintText(t))).catch(() => [] as (number[] | null)[]);
  await admin.from("titles").upsert(got.map((t, i) => ({ ...t, ...(vecs[i] ? { embedding: JSON.stringify(vecs[i]) } : {}) })));
  const { count } = await admin.from("titles").select("id", { count: "exact", head: true }).is("meta_at", null);
  return { refreshed: got.length, embedded: vecs.filter(Boolean).length, left: count ?? 0 };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.headers.get("x-cron")) {
      const admin = createClient(URL_, SERVICE);
      const { data: sec } = await admin.from("server_keys").select("value").eq("name", "cron").maybeSingle();
      if (!sec?.value?.secret || req.headers.get("x-cron") !== sec.value.secret) return json({ error: "forbidden" }, 403);
      const body = await req.json().catch(() => ({}));
      return json(await refreshTitles(admin, Math.min(Number(body.n ?? 60), 120)));
    }
    const auth = req.headers.get("Authorization") ?? "";
    const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    const admin = createClient(URL_, SERVICE);
    const body = await req.json();

    // ---- search TMDB (to add a title manually) ----
    if (body.action === "search") {
      const media = body.media_type === "tv" ? "tv" : "movie";
      const [r, ppl] = await Promise.all([
        tmdb(`/search/${media}`, { query: body.query, include_adult: "false" }),
        tmdb(`/search/person`, { query: body.query, include_adult: "false" }).catch(() => ({ results: [] })),
      ]);
      return json({
        people: (ppl.results ?? []).filter((x: any) => ["Acting", "Directing", "Writing"].includes(x.known_for_department) && (x.popularity ?? 0) > 1)
          .slice(0, 3).map((x: any) => ({ id: x.id, name: x.name, dept: x.known_for_department, profile_path: x.profile_path })),
        results: (r.results ?? []).slice(0, 10).map((x: any) => ({
          tmdb_id: x.id, media_type: media, title: x.title ?? x.name,
          year: (x.release_date ?? x.first_air_date ?? "").slice(0, 4), poster_path: x.poster_path,
        })),
      });
    }

    // ---- a person's films or series (as actor or director), best-known first ----
    if (body.action === "person") {
      const media = body.media_type === "tv" ? "tv" : "movie";
      const d = await tmdb(`/person/${Number(body.person_id)}/${media}_credits`);
      const rows = [...(d.cast ?? []).filter((x: any) => (x.episode_count ?? 99) >= 3 && !/himself|herself|self/i.test(x.character ?? "")), ...(d.crew ?? []).filter((x: any) => ["Director", "Creator"].includes(x.job))]
        .filter((x: any) => x.poster_path && (x.vote_count ?? 0) >= 20);
      const uniq = [...new Map(rows.map((x: any) => [x.id, x])).values()].sort((a: any, b: any) => (b.vote_count ?? 0) - (a.vote_count ?? 0)).slice(0, 30);
      return json({
        results: uniq.map((x: any) => ({ tmdb_id: x.id, media_type: media, title: x.title ?? x.name, year: (x.release_date ?? x.first_air_date ?? "").slice(0, 4), poster_path: x.poster_path })),
      });
    }

    // ---- best YouTube trailer for a title (official trailer > trailer > teaser; English/Hindi/original) ----
    if (body.action === "trailer") {
      const media = body.media_type === "tv" ? "tv" : "movie";
      const r = await tmdb(`/${media}/${Number(body.tmdb_id)}/videos`, { include_video_language: "en,hi,null" });
      const vids = (r.results ?? []).filter((v: any) => v.site === "YouTube" && v.key);
      const score = (v: any) => (v.type === "Trailer" ? 4 : v.type === "Teaser" ? 2 : 0) + (v.official ? 2 : 0) + (v.iso_639_1 === "en" ? 1 : 0);
      vids.sort((a: any, b: any) => score(b) - score(a) || String(b.published_at).localeCompare(String(a.published_at)));
      const v = vids.find((x: any) => score(x) >= 2) ?? null;
      return json({ trailer: v ? { key: v.key, name: v.name } : null });
    }

    // ---- cache one title (and optionally add to room deck) ----
    if (body.action === "add") {
      const t = await details(body.media_type === "tv" ? "tv" : "movie", Number(body.tmdb_id));
      await admin.from("titles").upsert(t);
      if (body.room_id) {
        const { data: ok } = await userClient.rpc("is_member", { r: body.room_id });
        if (ok) await admin.from("room_deck").upsert({ room_id: body.room_id, title_id: t.id, source: "manual", reason: "Added by you" });
      }
      return json({ title: t });
    }

    // ---- refill a room's deck with AI picks ----
    if (body.action === "refill") {
      const roomId = body.room_id as string;
      const media: "movie" | "tv" = body.media_type === "tv" ? "tv" : "movie";
      const count = Math.min(Number(body.count ?? 12), 20);
      const { data: isMem } = await userClient.rpc("is_member", { r: roomId });
      if (!isMem) return json({ error: "not a member" }, 403);

      if (!body.custom_mood?.id) return json(await balancedRefill(admin, roomId, media, count, body.mood as string | undefined));
      const { room, nameOf, prefText, swipes, ids, prefs } = await roomContext(admin, roomId);
      const deck = await allRows(() => admin.from("room_deck").select("title_id,titles(title,year,media_type,genres,original_language,runtime,votes,rating)").eq("room_id", roomId).order("title_id")).catch(() => [] as any[]);
      const history = (swipes ?? []).filter((s: any) => s.titles)
        .map((s: any) => `- ${s.titles.title} (${s.titles.year ?? "?"}, ${s.titles.media_type}) — ${nameOf(s.user_id)}: ${label(s)}`)
        .join("\n");
      const seen = new Set<string>([
        ...(deck ?? []).map((d: any) => d.titles?.title?.toLowerCase()),
        ...(swipes ?? []).map((s: any) => s.titles?.title?.toLowerCase()),
      ].filter(Boolean));

      const kind = media === "movie" ? "films" : "TV series";
      const moods: Record<string, string> = { light: "light & fun", comedy: "comedy", romance: "romance", thrill: "thrillers / suspense / crime", action: "action & adventure", emotional: "emotional / moving drama", mind: "mind-bending / sci-fi / twisty", horror: "horror (fun-scary, not gory)", animated: "animated", family: "family-friendly", short: "short films under 2 hours" };
      // a room's own category (typed by them), e.g. "Heist" or "Cozy rainy evening"
      let custom: { id: string; label: string } | null = null;
      if (body.custom_mood?.id) {
        const { data: cm } = await admin.from("room_moods").select("id,label").eq("id", body.custom_mood.id).eq("room_id", roomId).maybeSingle();
        custom = cm ?? null;
      }
      const mood = custom ? custom.label : moods[body.mood as string];
      // the variety rules apply inside a category too: the acclaim bar (minus what the category's name asks for) and the room's mix
      const skip = Mix.barSkipFor(custom?.label);
      const people = ids.map((uid: string) => {
        const mine = swipes.filter((s: any) => s.user_id === uid && s.titles?.media_type === media);
        return Mix.personTarget(mine.filter((s: any) => Mix.isPositive(s)).map((s: any) => s.titles), prefs[uid] ?? {}, media, mine.map((s: any) => s.titles));
      });
      const target = Mix.roomTarget(people);
      const queued = (deck ?? []).filter((d: any) => !swipes.some((s: any) => s.title_id === d.title_id)).map((d: any) => d.titles).filter((t: any) => t?.media_type === media);
      const current = Mix.mixOf(queued);

      // a clear category name ("Heist", "Space thrillers") is filled from TMDB with the same rules as ✨ Any — real new releases,
      // nothing made up, no free-limit gaps. Vague mood names, or too few TMDB results, carry on to the Gemini path below.
      let tmdbAdded = 0, resolved: any = null;
      if (custom) {
        resolved = await resolveCategory(custom.label, media).catch(() => null);
        if (resolved?.clear) {
          try {
            const r = await balancedRefill(admin, roomId, media, count, undefined, { id: custom.id, label: custom.label, genres: resolved.genres, keywords: resolved.keywords, skip });
            tmdbAdded = r.added;
            if (r.added >= Math.ceil(count / 2)) return json({ ...r, source: "tmdb", resolved });
          } catch (e) { console.error("category via tmdb", e); }
        }
      }

      // while the AI thinks: gather "nearby" titles from what the room loved in this category, and score how each way has been doing
      const seenIds = new Set<string>([...(deck ?? []).map((d: any) => d.title_id), ...swipes.map((s: any) => s.title_id)]);
      const nameById = new Map([...(await genreIds(media))].map(([n, i]) => [i, n]));
      const neverNames = new Set(ids.flatMap((uid: string) => (prefs[uid]?.never ?? []).flatMap((k: string) => Mix.NEVER_GENRES[k] ?? [])));
      const langSets = ids.map((uid: string) => prefs[uid]?.langs).filter((l: any) => l?.length && !l.includes("any"));
      const keep = (x: { genres: string[]; original_language: string | null; key: string; title: string }) => !seenIds.has(x.key) && !seen.has(x.title.toLowerCase())
        && !x.genres.some((g) => neverNames.has(g)) && (!x.original_language || langSets.every((s: string[]) => s.includes(x.original_language!)));
      const tasteP = custom ? safeTaste(admin, roomId, ids, media, custom.id, swipes) : Promise.resolve(null);
      const nearbyP = tasteP.then(async (taste) => {
        if (!taste?.catLovedIds.length) return [] as Pick[];
        const titleOf = new Map<string, string>(swipes.map((s: any) => [s.title_id, s.titles?.title]));
        const seeds = [...new Set(taste.catLovedIds)].sort(() => Math.random() - 0.5).slice(0, 3).map((id) => ({ id, title: titleOf.get(id) }));
        const sum = new Array(768).fill(0); for (const v of taste.catLoved) for (let i = 0; i < 768; i++) sum[i] += v[i];
        return gatherNearby(admin, roomId, media, seeds, taste.catLoved.length >= 2 ? [unit(sum)] : [], nameById, keep);
      }).catch((e) => { console.error("nearby", e); return [] as Pick[]; });
      const nFit = Math.round((count + 6) * 0.5), nDiff = Math.round((count + 6) * 0.35), nNew = count + 6 - nFit - nDiff;
      const prompt = `You recommend ${kind} for a small group in India (usually a couple) who pick what to watch together.
Room notes (written by them — follow them):
${room?.taste_notes || "(none)"}

Each person's stated preferences (take into account; mostly avoid what someone "never wants", but these are not absolute):
${prefText || "(none yet)"}

What we've learned about the room so far (soft hint):
${room?.learned_summary || "(nothing yet)"}

Their history so far (most recent first):
${history || "(nothing yet)"}

How to read the history: everything here is a light hint, not a rule. "Not interested" and "Seen, didn't like it" lean away from that kind of thing; "wants", "maybe" and "Seen, liked it" lean towards it; "Seen, meh" means it was just OK (neither towards nor away). People don't want the same kind of entertainment every day — keep plenty of variety and room for happy surprises.
${custom ? `Their own category for tonight, in their words: "${mood}". Make nearly all picks clearly fit this, interpreting it generously and creatively.\n` : mood ? `Tonight's mood: ${mood}. Make most picks fit this mood.\n` : ""}
<<PART>>
Mix well-known titles with lesser-known gems, and vary tone, setting and era. Anything from before 2000, or not in English/Hindi, should be highly acclaimed${skip.old || skip.foreign ? " (unless the category itself asks for it)" : ""}. Languages: follow their stated language preferences; if none are given, mostly English with some Hindi, and other languages only if widely available with English subtitles.
Do NOT suggest anything already in their history or this list: ${[...seen].slice(0, 300).join("; ")}.
Return JSON: [{"title": string, "year": number, "reason": string}] where reason is one short, friendly line (max 15 words) on why it fits them.`;

      // (Dec 16 2026) the three kinds are asked for in three calls at once: each writes a third of the list, so the wait is shorter
      const parts = [
        { n: nFit, k: "fit", text: "likely to suit all of them" },
        { n: nDiff, k: "different", text: "a happy surprise: a genre, country or mood they haven't been watching lately, well-rated and accessible; something they wouldn't have thought of" },
        { n: nNew, k: "new", text: `a recent release (from the last 18 months — it is now ${new Date().toISOString().slice(0, 7)}) that suits them` },
      ].filter((p) => p.n > 0);
      let picks: { title: string; year?: number; reason?: string; kind?: string }[] = [];
      const got = await Promise.all(parts.map(async (p) => {
        try {
          const g = await gemini(prompt.replace("<<PART>>", `Suggest ${p.n} ${kind}, each one ${p.text}.`));
          return (Array.isArray(g) ? g : g.items ?? g.recommendations ?? []).map((x: any) => ({ ...x, kind: p.k }));
        } catch (e) { console.error(e); return null; }
      }));
      const aiFailed = got.every((g) => g === null);
      const seenPick = new Set<string>();
      for (const g of got) for (const x of g ?? []) {
        const k = String(x?.title ?? "").toLowerCase().trim();
        if (k && !seenPick.has(k)) { seenPick.add(k); picks.push(x); }
      }

      const found = (await Promise.all(picks.map(async (p) => {
        try {
          const t = await findTitle(media, p.title, p.year);
          return t ? fromTitle(t, ["different", "new"].includes(p.kind ?? "") ? p.kind! : "ai", "core", p.reason ?? null, 0.3) : null; // AI knows the category: small bonus
        } catch { return null; }
      }))).filter((f) => f && f.full?.poster_path && !seen.has(f.title.toLowerCase()) && !seenIds.has(f.key)) as Pick[];

      // fallback / top-up from TMDB discover (romance) if AI gave too little
      if (found.length < 5 && !custom) {
        const genre = media === "movie" ? "10749,35" : "35";
        const d = await tmdb(`/discover/${media}`, {
          with_genres: genre, sort_by: "vote_count.desc", "vote_average.gte": 6.8,
          page: 1 + Math.floor(Math.random() * 5), with_original_language: "en",
        });
        for (const x of (d.results ?? []).slice(0, count)) {
          const name = (x.title ?? x.name ?? "").toLowerCase();
          if (seen.has(name)) continue;
          try { found.push(fromTitle(await details(media, x.id), "tmdb", "core", "Popular, well-rated pick")); } catch { /* skip */ }
        }
      }

      const [taste, nearbyRaw] = await Promise.all([tasteP, nearbyP]);
      if (aiFailed && custom && nearbyRaw.length < 4) return json({ error: "AI busy, retrying", retry: true }, 503);
      const taken = new Set<string>();
      const uniq = (arr: Pick[], cap: number) => arr.filter((c) => !taken.has(c.key) && (taken.add(c.key), true)).slice(0, cap);
      const passes = (c: Pick) => c.slot === "sequel" || Mix.passesBar(c, skip);
      // too few clear the bar? keep the rest, ranked lower, so a niche category never comes back empty
      const ok = found.filter(passes), below = found.filter((c) => !passes(c)).map((c) => ({ ...c, base: c.base - 0.8 }));
      const core = uniq(ok.length >= Math.ceil(count / 2) ? ok : [...ok, ...below], 30), near = uniq(nearbyRaw.filter(passes).sort(() => Math.random() - 0.5), 40);
      const everyone = [...core, ...near];
      try { await withVectors(everyone, admin); } catch (e) { console.error("embed", e); }
      scoreAll(everyone, {
        islands: taste?.islands ?? [], catLoved: taste?.catLoved ?? [], nos: taste?.nos ?? [],
        extra: (c: Pick) => Mix.balanceBonus({ ...c, runtime: null }, target, current) - 1.2 * (taste?.seenRate(c) ?? 0) + Math.max(-0.4, Math.min(0.4, (c.rating - 6.5) / 2)) + 0.2 * Math.random(),
      });
      const nNearby = near.length ? Math.round(count * (taste?.nearbyShare ?? 0.25)) : 0;
      const list = mmrPick(everyone, count, { core: count - nNearby, nearby: nNearby });
      const added = list.length ? await storePicks(admin, roomId, list, custom?.id ?? null) : 0;
      return json({ added: added + tmdbAdded, tmdb: tmdbAdded, resolved, ai: picks.length, nearby: { share: taste ? Math.round(taste.nearbyShare * 100) / 100 : null, pool: near.length, picked: list.filter((c) => c.arm === "nearby").length, arms: taste?.arms } });
    }

    // ---- calibration cards for a new room: well-known titles across genres ----
    if (body.action === "calibrate") {
      const roomId = body.room_id as string;
      const { data: isMem } = await userClient.rpc("is_member", { r: roomId });
      if (!isMem) return json({ error: "not a member" }, 403);
      const out: Title[] = [];
      const picks: [string, Record<string, string | number>][] = [
        ["movie", { with_genres: 35 }], ["movie", { with_genres: 10749 }], ["movie", { with_genres: 53 }],
        ["movie", { with_genres: 878 }], ["movie", { with_genres: 18 }], ["movie", { with_genres: 28 }],
        ["movie", { with_genres: 16 }], ["movie", { with_genres: 9648 }], ["movie", { with_original_language: "hi" }],
        ["movie", { with_original_language: "ko" }], ["movie", { with_genres: 27 }], ["movie", { with_genres: 14 }],
        ["tv", { with_genres: 35 }], ["tv", { with_genres: 18 }], ["tv", { with_genres: 80 }], ["tv", { with_genres: 10765 }],
        ["tv", { with_original_language: "hi" }], ["tv", { with_original_language: "ko" }], ["tv", { with_genres: 9648 }], ["tv", { with_genres: 16 }],
      ];
      await Promise.all(picks.map(async ([m, q]) => {
        try {
          const d = await tmdb(`/discover/${m}`, { ...q, sort_by: "vote_count.desc", page: 1 + Math.floor(Math.random() * 2) });
          const hits = (d.results ?? []).filter((x: any) => x.poster_path);
          const x = hits[Math.floor(Math.random() * Math.min(8, hits.length))];
          if (x) out.push(await details(m as "movie" | "tv", x.id));
        } catch { /* skip */ }
      }));
      const uniq = [...new Map(out.map((t) => [t.id, t])).values()];
      if (uniq.length) {
        await admin.from("titles").upsert(uniq);
        await admin.from("room_deck").upsert(uniq.map((t) => ({ room_id: roomId, title_id: t.id, source: "calibration", reason: "Calibration card — swipe it to teach the app your taste" })),
          { onConflict: "room_id,title_id", ignoreDuplicates: true });
      }
      return json({ added: uniq.length });
    }

    // ---- "What we've learned": short AI summary of the room's taste ----
    if (body.action === "learn") {
      const roomId = body.room_id as string;
      const { data: isMem } = await userClient.rpc("is_member", { r: roomId });
      if (!isMem) return json({ error: "not a member" }, 403);
      const { room, nameOf, prefText, swipes, ids } = await roomContext(admin, roomId);
      const { count } = await admin.from("swipes").select("*", { count: "exact", head: true }).in("user_id", ids);
      if (!swipes.length) return json({ summary: null });
      const history = swipes.filter((s: any) => s.titles).slice(0, 250)
        .map((s: any) => `- ${s.titles.title} (${s.titles.year ?? "?"}, ${(s.titles.genres ?? []).slice(0, 3).join("/")}) — ${nameOf(s.user_id)}: ${label(s)}`).join("\n");
      const prompt = `Summarise what this group likes to watch together, from their swipes and stated preferences.
Room notes: ${room?.taste_notes || "(none)"}
Stated preferences:
${prefText || "(none)"}
Swipes (most recent first):
${history}

Write 3-5 short plain-English bullet points (max 90 words total). Mention clear patterns per person where they differ, shared likes, and clear dislikes.
Be careful: "maybe" is mildly positive, "Seen, meh" is neutral (it was just OK), one swipe is not a pattern, and people like variety — don't over-generalise.
Return JSON: {"summary": string} with bullets separated by newlines, each starting with "• ".`;
      const g = await gemini(prompt, "summary");
      const summary = String(g.summary ?? "").trim();
      if (summary) await admin.from("rooms").update({ learned_summary: summary, learned_at: new Date().toISOString(), learned_swipes: count ?? swipes.length }).eq("id", roomId);
      return json({ summary, learned_at: new Date().toISOString() });
    }

    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
