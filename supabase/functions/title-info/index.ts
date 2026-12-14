// Movie Swipe "title-info" function: the swipe card's two extra screens.
//  - credits: who made a title and who's in it, with TMDB photos (the Info page)
//  - similar: the "More like this" deck: TMDB's recommendations plus the closest titles already in the app
// Secrets: TMDB_TOKEN, GEMINI_API_KEY (+ _2.._5) for embedding newly stored titles. Shares meta.ts and rank.ts with the
// deck function; tmdb() and details() below are copied from deck/index.ts, so keep the two in step.
import { createClient } from "npm:@supabase/supabase-js@2";
import { castOf, certOf, isMature, keywordsOf, partsOf, seasonsOf, type Part } from "../deck/meta.ts";
import { dot, embed, fingerprintText, parseVec, unit } from "../deck/rank.ts";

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    const admin = createClient(URL_, SERVICE);
    const body = await req.json();

    // ---- who made it: director/creator, writers and the top cast, with TMDB photos (for the Info page) ----
    if (body.action === "credits") {
      const media = body.media_type === "tv" ? "tv" : "movie", id = Number(body.tmdb_id);
      const d = media === "movie" ? await tmdb(`/movie/${id}/credits`) : await tmdb(`/tv/${id}`, { append_to_response: "aggregate_credits" });
      const cr = media === "movie" ? d : d.aggregate_credits ?? {};
      const crew = new Map<number, { id: number; name: string; role: string; photo: string | null }>();
      const add = (p: any, role: string) => {
        const had = crew.get(p.id);
        if (had) { if (!had.role.includes(role)) had.role += ", " + role; return; }
        crew.set(p.id, { id: p.id, name: p.name, role, photo: p.profile_path ?? null });
      };
      if (media === "movie") {
        (cr.crew ?? []).filter((c: any) => c.job === "Director").slice(0, 2).forEach((p: any) => add(p, "Director"));
        (cr.crew ?? []).filter((c: any) => ["Screenplay", "Writer", "Story"].includes(c.job)).slice(0, 3).forEach((p: any) => add(p, "Writer"));
      } else (d.created_by ?? []).slice(0, 3).forEach((p: any) => add(p, "Creator"));
      const cast = (cr.cast ?? []).slice().sort((a: any, b: any) => (a.order ?? 99) - (b.order ?? 99)).slice(0, 15).map((p: any) => ({
        id: p.id, name: p.name, photo: p.profile_path ?? null,
        role: (media === "movie" ? p.character : p.roles?.[0]?.character) ?? "",
        eps: media === "tv" ? p.total_episode_count ?? null : null,
      }));
      return json({ crew: [...crew.values()].slice(0, 4), cast });
    }

    // ---- "More like this" deck: TMDB's recommendations for the title plus the closest titles already in the app,
    // every one of them (earlier swipes aren't filtered out), ordered by closeness of meaning, up to `n` ----
    if (body.action === "similar") {
      const [mt, raw] = String(body.title_id ?? "").split(":"), tid = Number(raw), n = Math.min(Math.max(Number(body.n ?? 25), 5), 40);
      if ((mt !== "movie" && mt !== "tv") || !tid) return json({ error: "bad title" }, 400);
      const media = mt as "movie" | "tv", srcId = `${media}:${tid}`;
      const okRec = (x: any) => x.poster_path && !x.adult && (x.vote_count ?? 0) >= 30;
      const [p1, p2, near] = await Promise.all([
        tmdb(`/${media}/${tid}/recommendations`, { page: 1 }).catch(() => ({ results: [] })),
        tmdb(`/${media}/${tid}/recommendations`, { page: 2 }).catch(() => ({ results: [] })),
        admin.rpc("similar_titles", { tid: srcId, n: 20 }).then((r: any) => r.data ?? [], () => []),
      ]);
      let recs = [...(p1.results ?? []), ...(p2.results ?? [])].filter(okRec);
      if (recs.length < 10) { // thin recommendations (older or niche titles): TMDB's keyword-based "similar" fills in
        const s = await tmdb(`/${media}/${tid}/similar`).catch(() => ({ results: [] }));
        recs = [...recs, ...(s.results ?? []).filter(okRec)];
      }
      const recIds = [...new Set(recs.map((x: any) => `${media}:${x.id}`))].filter((id) => id !== srcId).slice(0, 40);
      const recRank = new Map(recIds.map((id, i) => [id, i]));
      const ids = [...new Set([srcId, ...recIds, ...near.map((r: any) => r.id)])];
      const { data: have } = await admin.from("titles").select("*").in("id", ids);
      const rows = new Map<string, any>((have ?? []).map((r: any) => [r.id, r]));
      // titles TMDB recommends that the app hasn't stored yet: fetch, embed and store them (a few seconds at most)
      const missing = recIds.filter((id) => !rows.has(id)).slice(0, 30);
      const got: Title[] = [];
      for (let i = 0; i < missing.length; i += 10) {
        const batch = await Promise.all(missing.slice(i, i + 10).map((id) => details(media, Number(id.split(":")[1])).catch(() => null)));
        got.push(...(batch.filter(Boolean) as Title[]));
      }
      if (got.length) {
        const vecs = await embed(got.map((t) => fingerprintText(t))).catch(() => [] as (number[] | null)[]);
        const stored = got.map((t, i) => ({ ...t, ...(vecs[i] ? { embedding: JSON.stringify(vecs[i]) } : {}) }));
        await admin.from("titles").upsert(stored);
        for (const r of stored) rows.set(r.id, r);
      }
      const src = rows.get(srcId), sv = parseVec(src?.embedding);
      const sim = (r: any) => { const v = parseVec(r.embedding); return sv && v ? dot(unit(sv), unit(v)) : null; };
      const pool = [...rows.values()].filter((r) => r.id !== srcId && r.poster_path).map((r) => {
        const s = sim(r), rank = recRank.get(r.id);
        // closeness of meaning, nudged up for TMDB's own picks (what people who liked it also watched)
        const score = (s ?? 0.74) + (rank != null ? 0.03 - rank * 0.0005 : 0); // similarities here sit around 0.70-0.90
        return { r, score, s, rec: rank != null };
      }).filter((x) => x.rec || (x.s ?? 0) >= 0.76); // app-only neighbours must be genuinely close
      pool.sort((a, b) => b.score - a.score);
      const results = pool.slice(0, n).map(({ r }) => { const { embedding: _e, ...t } = r; return t; });
      return json({ source: srcId, results, total: results.length, added: got.length });
    }

    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
