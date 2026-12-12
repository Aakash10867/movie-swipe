// Usher's candidate pool (Movie Swipe): ~200 titles from TMDB Discover within the brief's hard limits, plus titles TMDB
// viewers link to the anchor ("like X"). Light rows only (no providers); the app scores them (usher/brief.js) and caches the
// few it shows through deck/"add". No AI here. Secret: TMDB_TOKEN (shared with deck).
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const TMDB = Deno.env.get("TMDB_TOKEN") ?? "";

async function tmdb(path: string, params: Record<string, string | number | undefined> = {}) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
  const headers: Record<string, string> = { accept: "application/json" };
  if (TMDB.length > 40) headers.Authorization = `Bearer ${TMDB}`; else u.searchParams.set("api_key", TMDB);
  const r = await fetch(u, { headers });
  if (!r.ok) throw new Error(`TMDB ${r.status} ${path}`);
  return r.json();
}
const genreCache: Record<string, Map<string, number>> = {};
async function genreIds(media: "movie" | "tv") {
  if (genreCache[media]) return genreCache[media];
  const d = await tmdb(`/genre/${media}/list`);
  return (genreCache[media] = new Map((d.genres ?? []).map((g: any) => [g.name, g.id])));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    const body = await req.json();
    const media: "movie" | "tv" = body.media_type === "tv" ? "tv" : "movie";
    const h = body.hard ?? {};
    const gmap = await genreIds(media);
    const nameById = new Map([...gmap].map(([n, i]) => [i, n]));
    const without = (Array.isArray(h.not_genres) ? h.not_genres : []).map((g: string) => gmap.get(g)).filter(Boolean).join(",");
    const dateKey = media === "movie" ? "primary_release_date" : "first_air_date";
    const langs = Array.isArray(h.langs) && h.langs.length ? h.langs.slice(0, 5).join("|") : undefined;
    const base: Record<string, any> = { include_adult: "false", "vote_count.gte": 80, without_genres: without || undefined, with_original_language: langs,
      [`${dateKey}.gte`]: Number.isInteger(h.year_from) ? `${h.year_from}-01-01` : undefined,
      [`${dateKey}.lte`]: Number.isInteger(h.year_to) ? `${h.year_to}-12-31` : undefined,
      "with_runtime.lte": media === "movie" && Number.isInteger(h.max_minutes) ? h.max_minutes : undefined };
    const light = (x: any, src: string) => ({
      id: `${media}:${x.id}`, tmdb_id: x.id, media_type: media, title: x.title ?? x.name,
      year: Number((x.release_date ?? x.first_air_date ?? "").slice(0, 4)) || null, original_language: x.original_language,
      votes: x.vote_count ?? 0, rating: x.vote_average ? Math.round(x.vote_average * 10) / 10 : null, poster_path: x.poster_path,
      genres: (x.genre_ids ?? []).map((i: number) => nameById.get(i)).filter(Boolean), src,
    });
    const pg = (n: number) => 1 + Math.floor(Math.random() * n);
    // different orderings and pages, so the pool spans famous, acclaimed, recent, older and Hindi (not just the popular top-60)
    const SORTS: Record<string, any>[] = [
      { sort_by: "popularity.desc", page: 1 }, { sort_by: "popularity.desc", page: 1 + pg(4) },
      { sort_by: "vote_average.desc", "vote_count.gte": 400, page: 1 }, { sort_by: "vote_average.desc", "vote_count.gte": 400, page: 1 + pg(4) },
      { sort_by: "vote_count.desc", page: pg(3) }, { sort_by: `${dateKey}.desc`, "vote_count.gte": 150, page: 1 },
      { sort_by: "vote_average.desc", "vote_count.gte": 150, "vote_count.lte": 1500, page: pg(3) },
      ...(langs ? [] : [{ sort_by: "popularity.desc", with_original_language: "hi", page: pg(2) }]),
    ];
    const anchor = Number(body.anchor_tmdb_id) || 0;
    const similar: string[] = [];
    const jobs: Promise<any[]>[] = SORTS.map(async (s) => { try { return ((await tmdb(`/discover/${media}`, { ...base, ...s })).results ?? []).map((x: any) => light(x, "discover")); } catch { return []; } });
    if (anchor) for (const kind of ["recommendations", "similar"]) jobs.push((async () => {
      try { const r = ((await tmdb(`/${media}/${anchor}/${kind}`)).results ?? []).filter((x: any) => (x.vote_count ?? 0) >= 50).map((x: any) => light(x, "anchor")); similar.push(...r.map((x: any) => x.id)); return r; } catch { return []; }
    })());
    const seen = new Set<string>(); const pool: any[] = [];
    for (const x of (await Promise.all(jobs)).flat()) if (x.poster_path && !seen.has(x.id)) { seen.add(x.id); pool.push(x); }
    return json({ pool, similar: [...new Set(similar)] });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
