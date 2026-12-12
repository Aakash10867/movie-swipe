// Movie Swipe "deck" function: AI recommendations + TMDB lookups.
// Secrets: TMDB_TOKEN (read access token or v3 key), GEMINI_API_KEY, optional GEMINI_MODEL.
import { createClient } from "npm:@supabase/supabase-js@2";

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
const MODELS = [Deno.env.get("GEMINI_MODEL"), "gemini-flash-latest", "gemini-2.5-flash"].filter(Boolean) as string[];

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
  genres: string[]; runtime: number | null; providers: unknown; updated_at: string;
};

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
    providers, updated_at: new Date().toISOString(),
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

async function gemini(prompt: string): Promise<any> {
  let last = "";
  for (const m of MODELS) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.9 },
      }),
    });
    if (!r.ok) { last = `${m}: ${r.status} ${await r.text()}`; continue; }
    const d = await r.json();
    const text = d.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("") ?? "";
    try { return JSON.parse(text); } catch { last = `${m}: bad json`; }
  }
  throw new Error("Gemini failed: " + last.slice(0, 300));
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

      const { data: room } = await admin.from("rooms").select("taste_notes").eq("id", roomId).single();
      const { data: mrows } = await admin.from("room_members").select("user_id").eq("room_id", roomId);
      const ids = (mrows ?? []).map((m: any) => m.user_id);
      const { data: profs } = await admin.from("profiles").select("id,name").in("id", ids);
      const members = ids.map((id: string) => ({ user_id: id, profiles: { name: (profs ?? []).find((p: any) => p.id === id)?.name } }));
      const { data: swipes } = await admin.from("swipes")
        .select("user_id,status,liked,titles(title,year,media_type)").in("user_id", ids)
        .order("updated_at", { ascending: false }).limit(400);
      const { data: deck } = await admin.from("room_deck").select("titles(title,year)").eq("room_id", roomId);

      const nameOf = (uid: string) => (members ?? []).find((m: any) => m.user_id === uid)?.profiles?.name ?? "someone";
      const label = (s: any) => s.status === "watched" ? (s.liked === false ? "watched, disliked" : s.liked ? "watched, LOVED" : "watched") : s.status === "no" ? "not interested" : s.status === "want" ? "wants to watch" : "maybe";
      const history = (swipes ?? []).filter((s: any) => s.titles)
        .map((s: any) => `- ${s.titles.title} (${s.titles.year ?? "?"}, ${s.titles.media_type}) — ${nameOf(s.user_id)}: ${label(s)}`)
        .join("\n");
      const seen = new Set<string>([
        ...(deck ?? []).map((d: any) => d.titles?.title?.toLowerCase()),
        ...(swipes ?? []).map((s: any) => s.titles?.title?.toLowerCase()),
      ].filter(Boolean));

      const kind = media === "movie" ? "films" : "TV series";
      const moods: Record<string, string> = { light: "light & fun", comedy: "comedy", romance: "romance", thrill: "thrillers / suspense / crime", action: "action & adventure", emotional: "emotional / moving drama", mind: "mind-bending / sci-fi / twisty", horror: "horror (fun-scary, not gory)", animated: "animated", family: "family-friendly", short: "short films under 2 hours" };
      const mood = moods[body.mood as string];
      const nFit = Math.round((count + 6) * 0.6), nDiff = Math.round((count + 6) * 0.25), nNew = count + 6 - nFit - nDiff;
      const prompt = `You recommend ${kind} for a small group in India (usually a couple) who pick what to watch together.
Their taste notes:
${room?.taste_notes ?? ""}

Their history so far (most recent first):
${history || "(nothing yet)"}

How to read the history: "not interested" and "watched, disliked" are STRONG signals — avoid that kind of thing. "wants to watch", "maybe" and "loved" are only LIGHT hints — people don't want the same kind of entertainment every day, so don't narrow down to one genre.
${mood ? `Tonight's mood: ${mood}. Make most picks fit this mood.\n` : ""}
Suggest ${count + 6} ${kind} as a deliberate mix:
- ${nFit} with kind "fit": likely to suit all of them.
- ${nDiff} with kind "different": a genre or mood they haven't been watching lately, but still accessible and well-rated — a pleasant surprise, not a random one.
- ${nNew} with kind "new": recent releases (2025-2026) that suit them.
Mix well-known titles with lesser-known gems. Mostly English, some Hindi; other languages only if widely available with English subtitles.
Do NOT suggest anything already in their history or this list: ${[...seen].slice(0, 300).join("; ")}.
Return JSON: [{"title": string, "year": number, "kind": "fit" | "different" | "new", "reason": string}] where reason is one short, friendly line (max 15 words) on why it fits them.`;

      let picks: { title: string; year?: number; reason?: string; kind?: string }[] = [];
      try {
        const g = await gemini(prompt);
        picks = Array.isArray(g) ? g : g.items ?? g.recommendations ?? [];
      } catch (e) {
        console.error(e);
      }

      const found = (await Promise.all(picks.map(async (p) => {
        try { const t = await findTitle(media, p.title, p.year); return t ? { t, reason: p.reason ?? null, source: ["different", "new"].includes(p.kind ?? "") ? p.kind! : "ai" } : null; }
        catch { return null; }
      }))).filter(Boolean) as { t: Title; reason: string | null; source: string }[];

      // fallback / top-up from TMDB discover (romance) if AI gave too little
      if (found.length < 5) {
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
      for (const f of found) if (!seen.has(f.t.title.toLowerCase()) && f.t.poster_path) uniq.set(f.t.id, f);
      const list = [...uniq.values()].slice(0, count);
      if (list.length) {
        await admin.from("titles").upsert(list.map((f) => f.t));
        await admin.from("room_deck").upsert(
          list.map((f) => ({ room_id: roomId, title_id: f.t.id, source: f.source, reason: f.reason })),
          { onConflict: "room_id,title_id", ignoreDuplicates: true },
        );
      }
      return json({ added: list.length, ai: picks.length });
    }

    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
