// Movie Swipe "deck" function: AI recommendations + TMDB lookups.
// Secrets: TMDB_TOKEN (read access token or v3 key), GEMINI_API_KEY, optional GEMINI_MODEL.
import { createClient } from "npm:@supabase/supabase-js@2";
import * as Mix from "./mix.js";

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
const GEMINI = Deno.env.get("GEMINI_API_KEY") ?? "";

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
  if (note) parts.push(`own note: "${note}"`);
  return parts.length ? `- ${name}: ${parts.join("; ")}` : "";
}

async function details(media: "movie" | "tv", id: number): Promise<Title> {
  const d = await tmdb(`/${media}/${id}`, { append_to_response: "watch/providers" });
  const date = media === "movie" ? d.release_date : d.first_air_date;
  const pin = d["watch/providers"]?.results?.IN ?? null;
  const providers = pin
    ? {
      link: pin.link,
      stream: (pin.flatrate ?? []).map((p: any) => p.provider_name),
      rent: (pin.rent ?? []).map((p: any) => p.provider_name),
    }
    : null;
  return {
    id: `${media}:${id}`, tmdb_id: id, media_type: media,
    title: media === "movie" ? d.title : d.name,
    year: date ? Number(date.slice(0, 4)) : null,
    overview: d.overview ?? "", poster_path: d.poster_path, backdrop_path: d.backdrop_path,
    rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
    genres: (d.genres ?? []).map((g: any) => g.name),
    runtime: media === "movie" ? d.runtime ?? null : d.episode_run_time?.[0] ?? null,
    providers, updated_at: new Date().toISOString(), original_language: d.original_language ?? null, votes: d.vote_count ?? null,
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
  /^gemini-3\.5-flash-lite/, /^gemini-3\.1-flash-lite/, /^gemini-2\.5-flash-lite/, /^gemma-4-31b/, /^gemma-4-26b/];
const PICK_ORDER = POWER_ORDER, SUMMARY_ORDER = POWER_ORDER;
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
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}${page ? "&pageToken=" + page : ""}`);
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
  const models = [...new Set([custom, ...order].filter(Boolean) as string[])];
  const errors: string[] = [];
  for (const m of models) {
    if ((cooldown.get(m) ?? 0) > Date.now()) { errors.push(`${m}: cooling down`); continue; }
    const gemma = m.startsWith("gemma");
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
      method: "POST",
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
      errors.push(`${m}: ${r.status} ${body}`); continue;
    }
    const d = await r.json();
    const text = d.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
    try { const out = parseJson(text); console.log(`gemini ok: ${m} (${task})`); return out; } catch { errors.push(`${m}: bad json`); }
  }
  throw new Error("Gemini failed: " + errors.join(" | "));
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
    .select("user_id,title_id,status,liked,titles(title,year,media_type,genres,original_language,runtime,votes,rating)").in("user_id", ids)
    .order("updated_at", { ascending: false }).limit(400);
  return { room, ids, prefs, nameOf, prefText, swipes: swipes ?? [] };
}

// ---------- balanced refill without AI: TMDB Discover + calibrated re-ranking (see mix.js) ----------
const genreCache: Record<string, Map<string, number>> = {};
async function genreIds(media: "movie" | "tv") {
  if (genreCache[media]) return genreCache[media];
  const d = await tmdb(`/genre/${media}/list`);
  return (genreCache[media] = new Map((d.genres ?? []).map((g: any) => [g.name, g.id])));
}
const OTHER_LANGS = ["ko", "ja", "es", "fr", "ta", "ml", "te", "it"];
type Cand = { tmdb_id: number; year: number | null; original_language: string; votes: number; rating: number; genres: string[]; media_type: "movie" | "tv"; rel: number; slot: string };

async function balancedRefill(admin: any, roomId: string, media: "movie" | "tv", count: number, moodKey: string | undefined) {
  const { ids, prefs, swipes } = await roomContext(admin, roomId);
  const { data: deckRows } = await admin.from("room_deck").select("title_id, titles(year,media_type,genres,original_language,runtime,votes,rating)").eq("room_id", roomId);
  const swiped = new Set((swipes ?? []).map((s: any) => s.title_id));
  const seen = new Set<string>([...(deckRows ?? []).map((d: any) => d.title_id), ...swiped]);
  const queued = (deckRows ?? []).filter((d: any) => !swiped.has(d.title_id) && d.titles?.media_type === media).map((d: any) => d.titles);

  // target mix: each person's (learned from their positive swipes of this media type), averaged for the room
  const people = ids.map((uid: string) => Mix.personTarget(
    (swipes ?? []).filter((s: any) => s.user_id === uid && s.titles?.media_type === media && Mix.isPositive(s)).map((s: any) => s.titles),
    prefs[uid] ?? {}, media));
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
  const okOther = langSets.length ? OTHER_LANGS.filter((l) => langSets.every((s: string[]) => s.includes(l))) : OTHER_LANGS;
  const recentOnly = ids.some((uid: string) => { const e = prefs[uid]?.era; return e?.length === 1 && e[0] === "recent"; });

  const dateKey = media === "movie" ? "primary_release_date" : "first_air_date";
  const toCand = (x: any, slot: string): Cand => ({
    tmdb_id: x.id, media_type: media, year: Number((x.release_date ?? x.first_air_date ?? "").slice(0, 4)) || null,
    original_language: x.original_language, votes: x.vote_count ?? 0, rating: x.vote_average ?? 0,
    genres: (x.genre_ids ?? []).map((i: number) => nameById.get(i)).filter(Boolean), slot,
    rel: 0.4 * ((x.vote_average ?? 6) / 10) + 0.6 * Math.random(), // light quality nudge, mostly serendipity
  });
  // Don't always ask TMDB for "most popular": each query draws a different ordering and digs to a random page,
  // so the pool isn't the same mainstream top-60 every time. Rating sort needs a vote floor to avoid obscure 10/10s.
  const SORTS = [
    { sort_by: "popularity.desc" }, { sort_by: "popularity.desc" },
    { sort_by: "vote_average.desc", "vote_count.gte": 300 },
    { sort_by: "vote_count.desc" },
    { sort_by: media === "movie" ? "primary_release_date.desc" : "first_air_date.desc", "vote_count.gte": 100 },
  ];
  const discover = async (q: Record<string, any>, slot: string) => {
    const sort = SORTS[Math.floor(Math.random() * SORTS.length)];
    const base = { include_adult: "false", "vote_count.gte": 50, without_genres: never.join(","), ...sort, ...q };
    try {
      let d = await tmdb(`/discover/${media}`, { ...base, page: 1 + Math.floor(Math.random() * 8) });
      // asked past the last page? retry on a page that exists
      if (!d.results?.length && (d.total_pages ?? 0) > 0) d = await tmdb(`/discover/${media}`, { ...base, page: 1 + Math.floor(Math.random() * Math.min(d.total_pages, 8)) });
      return (d.results ?? []).filter((x: any) => x.poster_path && !seen.has(`${media}:${x.id}`)).map((x: any) => toCand(x, slot));
    } catch { return []; }
  };
  // one query per sampled combination; loosen filters (length → fame → decade → genre) until something comes back
  async function query(slot: string, force: Record<string, string> = {}) {
    const decade = force.decade ?? Mix.sampleBucket(target.decade, current.decade);
    const fame = Mix.sampleBucket(target.fame, current.fame), lang = force.lang ?? Mix.sampleBucket(target.lang, current.lang);
    const genre = Mix.sampleBucket(target.genre, current.genre), len = media === "movie" ? Mix.sampleBucket(target.length, current.length) : null;
    const langQ = lang === "other" ? (okOther.length ? okOther[Math.floor(Math.random() * okOther.length)] : "en") : lang;
    const [from, to] = Mix.decadeRange(decade);
    const layers: Record<string, any>[] = [
      { with_genres: gmap.get(genre), with_original_language: langQ },
      { [`${dateKey}.gte`]: from, [`${dateKey}.lte`]: to },
      Mix.fameRange(fame) ?? {},
      len ? Mix.lengthRange(len) : {},
    ];
    for (let keep = layers.length; keep >= 1; keep--) {
      const got = await discover(Object.assign({}, ...layers.slice(0, keep)), slot);
      if (got.length >= 3 || keep === 1) return got;
    }
    return [];
  }

  const nFresh = Math.round(count * 0.15), nExplore = recentOnly ? 0 : Math.round(count * 0.1), nFit = count - nFresh - nExplore;
  // fit: 4 balanced queries + titles similar (per TMDB viewers) to two recent ♥s
  const loves = (swipes ?? []).filter((s: any) => s.titles?.media_type === media && (s.status === "want" || s.liked === true)).slice(0, 12);
  const seeds = loves.sort(() => Math.random() - 0.5).slice(0, 2).map((s: any) => Number(String(s.title_id).split(":")[1]));
  const fitPools = await Promise.all([
    ...Array.from({ length: 4 }, () => query("fit")),
    ...seeds.map(async (id: number) => { try { const d = await tmdb(`/${media}/${id}/recommendations`); return (d.results ?? []).filter((x: any) => x.poster_path && !seen.has(`${media}:${x.id}`) && (x.vote_count ?? 0) >= 50 && !(x.genre_ids ?? []).some((g: number) => never.includes(g))).map((x: any) => toCand(x, "fit")); } catch { return []; } }),
  ]);
  // fresh: released in the last 18 months
  const since = new Date(Date.now() - 548 * 864e5).toISOString().slice(0, 10);
  const freshPool = nFresh ? await discover({ [`${dateKey}.gte`]: since, "vote_count.gte": 20, with_original_language: Mix.sampleBucket(target.lang, current.lang) === "hi" ? "hi" : "en" }, "new") : [];
  // explore (epsilon-greedy): the decade the room has seen least of
  const rare = Object.entries(target.decade).sort((a, b) => (a[1] as number) - (b[1] as number))[0]?.[0] ?? "pre80";
  const explorePool = nExplore ? await query(["pre80", "80s", "90s"].includes(rare) ? "throwback" : "explore", { decade: rare }) : [];

  const uniq = (arr: Cand[]) => { const m = new Map<number, Cand>(); for (const c of arr) if (!m.has(c.tmdb_id)) m.set(c.tmdb_id, c); return [...m.values()]; };
  const fitC = uniq(fitPools.flat());
  const picked = Mix.calibratedPick(fitC, target, nFit, queued);
  const used = new Set(picked.map((c: Cand) => c.tmdb_id));
  const fresh = uniq(freshPool).filter((c) => !used.has(c.tmdb_id)).sort((a, b) => b.rel - a.rel).slice(0, nFresh);
  fresh.forEach((c) => used.add(c.tmdb_id));
  const explore = uniq(explorePool).filter((c) => !used.has(c.tmdb_id)).sort((a, b) => b.rel - a.rel).slice(0, nExplore);
  const all = [...picked, ...fresh, ...explore];
  // top up from the fit pool if a slot came back short
  for (const c of fitC) { if (all.length >= count) break; if (!all.includes(c)) all.push(c); }

  const full = (await Promise.all(all.map(async (c) => { try { return { t: await details(media, c.tmdb_id), slot: c.slot }; } catch { return null; } }))).filter(Boolean) as { t: Title; slot: string }[];
  if (full.length) {
    await admin.from("titles").upsert(full.map((f) => f.t));
    await admin.from("room_deck").upsert(full.map((f) => ({ room_id: roomId, title_id: f.t.id, source: f.slot === "fit" ? "balanced" : f.slot, reason: null, mood_tag: null })),
      { onConflict: "room_id,title_id", ignoreDuplicates: true });
  }
  return { added: full.length, pools: { fit: fitC.length, fresh: freshPool.length, explore: explorePool.length } };
}
const label = (s: any) => s.status === "watched" ? (s.liked === false ? "watched, disliked" : s.liked ? "watched, LOVED" : "watched") : s.status === "no" ? "not interested" : s.status === "want" ? "wants to watch" : "maybe";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    const admin = createClient(URL_, SERVICE);
    const body = await req.json();

    // ---- search TMDB (to add a title manually) ----
    if (body.action === "search") {
      const media = body.media_type === "tv" ? "tv" : "movie";
      const r = await tmdb(`/search/${media}`, { query: body.query, include_adult: "false" });
      return json({
        results: (r.results ?? []).slice(0, 10).map((x: any) => ({
          tmdb_id: x.id, media_type: media, title: x.title ?? x.name,
          year: (x.release_date ?? x.first_air_date ?? "").slice(0, 4), poster_path: x.poster_path,
        })),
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
      const { room, nameOf, prefText, swipes } = await roomContext(admin, roomId);
      const { data: deck } = await admin.from("room_deck").select("titles(title,year)").eq("room_id", roomId);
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

How to read the history: everything here is a light hint, not a rule. "Not interested" and "disliked" lean away from that kind of thing; "wants", "maybe" and "loved" lean towards it. People don't want the same kind of entertainment every day — keep plenty of variety and room for happy surprises.
${custom ? `Their own category for tonight, in their words: "${mood}". Make nearly all picks clearly fit this, interpreting it generously and creatively.\n` : mood ? `Tonight's mood: ${mood}. Make most picks fit this mood.\n` : ""}
Suggest ${count + 6} ${kind} as a deliberate mix:
- ${nFit} with kind "fit": likely to suit all of them.
- ${nDiff} with kind "different": serendipity — a genre, country or mood they haven't been watching lately, well-rated and accessible; something they wouldn't have thought of.
- ${nNew} with kind "new": recent releases (from the last 18 months — it is now ${new Date().toISOString().slice(0, 7)}) that suit them.
Mix well-known titles with lesser-known gems. Languages: follow their stated language preferences; if none are given, mostly English with some Hindi, and other languages only if widely available with English subtitles.
Do NOT suggest anything already in their history or this list: ${[...seen].slice(0, 300).join("; ")}.
Return JSON: [{"title": string, "year": number, "kind": "fit" | "different" | "new", "reason": string}] where reason is one short, friendly line (max 15 words) on why it fits them.`;

      let picks: { title: string; year?: number; reason?: string; kind?: string }[] = [];
      try {
        const g = await gemini(prompt);
        picks = Array.isArray(g) ? g : g.items ?? g.recommendations ?? [];
      } catch (e) {
        console.error(e);
        if (custom) return json({ error: "AI busy, retrying", retry: true }, 503);
      }

      const found = (await Promise.all(picks.map(async (p) => {
        try { const t = await findTitle(media, p.title, p.year); return t ? { t, reason: p.reason ?? null, source: ["different", "new"].includes(p.kind ?? "") ? p.kind! : "ai" } : null; }
        catch { return null; }
      }))).filter(Boolean) as { t: Title; reason: string | null; source: string }[];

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
          try { found.push({ t: await details(media, x.id), reason: "Popular, well-rated pick", source: "tmdb" }); } catch { /* skip */ }
        }
      }

      const uniq = new Map<string, { t: Title; reason: string | null; source: string }>();
      for (const f of found) {
        if (seen.has(f.t.title.toLowerCase()) || !f.t.poster_path) continue;
        uniq.set(f.t.id, f);
      }
      const list = [...uniq.values()].slice(0, count);
      if (list.length) {
        await admin.from("titles").upsert(list.map((f) => f.t));
        await admin.from("room_deck").upsert(
          list.map((f) => ({ room_id: roomId, title_id: f.t.id, source: f.source, reason: f.reason, mood_tag: custom?.id ?? null })),
          { onConflict: "room_id,title_id", ignoreDuplicates: true },
        );
      }
      return json({ added: list.length, ai: picks.length });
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
Be careful: "maybe" is mildly positive, one swipe is not a pattern, and people like variety — don't over-generalise.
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
