// Usher's picker (Movie Swipe). The language model reads the person's own words and suggests titles (it knows films by tone
// and plot, not just genre); this function then checks every title is real on TMDB and returns light rows. The app filters
// (limits, watched, already shown) and keeps the shortlist stable. If every model fails, TMDB Discover within the limits.
//
// Models (owner, Dec 13 2026): not the best ones, the ones that get the job done — fast, cheap flash-lite first, a bigger
// flash only as a fallback. Exact ids are found in Google's model list at runtime; a model over its limit is skipped for a bit.
// Secrets: GEMINI_API_KEY (+ optional _2..5), TMDB_TOKEN (all shared with deck), optional USHER_PICK_MODEL to force one.
import { createClient } from "npm:@supabase/supabase-js@2";
import { gfetch, GEMINI_KEYS } from "../_shared/gemini.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const TMDB = Deno.env.get("TMDB_TOKEN") ?? "";
const GEMINI = GEMINI_KEYS[0] ?? ""; // any configured key; gfetch picks the actual one per call

async function tmdb(path: string, params: Record<string, string | number | undefined> = {}) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
  const headers: Record<string, string> = { accept: "application/json" };
  if (TMDB.length > 40) headers.Authorization = `Bearer ${TMDB}`; else u.searchParams.set("api_key", TMDB);
  const r = await fetch(u, { headers });
  if (!r.ok) throw new Error(`TMDB ${r.status} ${path}`);
  return r.json();
}
const genreCache: Record<string, Map<number, string>> = {};
async function genreNames(media: "movie" | "tv") {
  if (genreCache[media]) return genreCache[media];
  const d = await tmdb(`/genre/${media}/list`);
  return (genreCache[media] = new Map((d.genres ?? []).map((g: any) => [g.id, g.name])));
}

// ---------- models: good enough and fast, in this order ----------
const ORDER = [/^gemini-3\.5-flash-lite/, /^gemini-3\.1-flash-lite/, /^gemini-2\.5-flash-lite/, /^gemini-3-flash/, /^gemini-3\.6-flash/, /^gemma-4-31b/];
const STATIC = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemini-3-flash", "gemini-3.6-flash", "gemma-4-31b-it"];
let modelIds: string[] | null = null, listedAt = 0;
const cooldown = new Map<string, number>();
async function models(): Promise<string[]> {
  if (!modelIds || Date.now() - listedAt > 6 * 3600e3) {
    try {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}`);
      const all: string[] = ((await r.json()).models ?? []).filter((m: any) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
        .map((m: any) => String(m.name).replace("models/", "")).filter((i: string) => !/tts|image|live|audio|embedding|native|robotics|computer/i.test(i));
      const out: string[] = [];
      for (const re of ORDER) {
        const hit = all.filter((i) => re.test(i) && !out.includes(i)).filter((i) => re.source.includes("lite") || !i.includes("lite"))   // "flash" mustn't grab "flash-lite"
          .sort((a, b) => Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)) || a.length - b.length)[0];
        if (hit) out.push(hit);
      }
      modelIds = out.length ? out : STATIC; listedAt = Date.now();
    } catch { modelIds = STATIC; listedAt = Date.now(); }
  }
  const forced = Deno.env.get("USHER_PICK_MODEL");
  return [...new Set([forced, ...modelIds].filter(Boolean) as string[])];
}
function parseJson(text: string) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const m = text.match(/[\[{][\s\S]*[\]}]/);
  if (m) return JSON.parse(m[0]);
  throw new Error("bad json");
}
async function ask(prompt: string): Promise<{ out: any; model: string }> {
  const errors: string[] = [];
  for (const m of await models()) {
    if ((cooldown.get(m) ?? 0) > Date.now()) continue;
    const gemma = m.startsWith("gemma");
    try {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(9000),
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt + (gemma ? "\nReply with the JSON only." : "") }] }],
          generationConfig: { temperature: 0.8, ...(gemma ? {} : { responseMimeType: "application/json" }) } }),
      });
      if (!r.ok) {
        const body = (await r.text()).slice(0, 160);
        cooldown.set(m, Date.now() + (r.status === 404 ? 24 * 3600e3 : r.status === 429 ? (/day|PerDay/i.test(body) ? 3600e3 : 60e3) : 20e3));
        errors.push(`${m} ${r.status}`); continue;
      }
      const d = await r.json();
      const text = d.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
      return { out: parseJson(text), model: m };
    } catch (e) { errors.push(`${m}: ${(e as Error).message}`); cooldown.set(m, Date.now() + 20e3); }
  }
  throw new Error("no model: " + errors.join(" | "));
}

const list = (a: unknown, n: number) => (Array.isArray(a) ? a : []).map((x) => String(x).slice(0, 200)).filter(Boolean).slice(0, n);

// ---------- the wall's first fill (Dec 14 2026): what they first say decides which ~100 titles appear ----------
// Same embedding model and settings as the catalogue (deck/extras/labels), so a wish can be compared with every title's vector.
async function embedOne(text: string): Promise<number[] | null> {
  for (const m of ["gemini-embedding-001", "text-embedding-004"]) {
    try {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:embedContent?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ model: `models/${m}`, content: { parts: [{ text }] }, taskType: "SEMANTIC_SIMILARITY", outputDimensionality: 768 }),
      });
      if (!r.ok) continue;
      const v = (await r.json()).embedding?.values;
      if (v?.length) { const n = Math.hypot(...v) || 1; return v.map((x: number) => x / n); }
    } catch { /* next */ }
  }
  return null;
}
// run jobs a few at a time (TMDB doesn't like a hundred requests at once)
async function pool<T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await f(items[k]); } }));
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    const b = await req.json();
    const media: "movie" | "tv" = b.media_type === "tv" ? "tv" : "movie";
    const kind = media === "movie" ? "films" : "TV series";
    const notes = list(b.notes, 12), shortlist = list(b.shortlist, 4), avoid = list(b.avoid, 150);
    const t = b.taste ?? {};

    // wall, step 1: the closest titles already in the app (by meaning), then the picker keeps the ones that really fit.
    // "specific" is false for a wish with nothing to go on ("anything good"): the app then fills the wall from their taste.
    if (b.wall === "near") {
      // "agreed": titles everyone watching already said yes to (the room's matches in Movie Night, their Want/Maybe list alone)
      const wish = notes.join(". "), agreedIds = list(b.agreed, 120);
      const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      let agreed: any[] = [], near: any[] = [];
      const [ag, v] = await Promise.all([
        agreedIds.length ? admin.from("titles").select("id,title,year,genres,keywords,original_language").in("id", agreedIds) : Promise.resolve({ data: [] }),
        wish ? embedOne(`${kind} someone wants to watch: ${wish}`) : Promise.resolve(null),
      ]);
      agreed = (ag as any).data ?? [];
      if (v) {
        const { data, error } = await admin.rpc("label_candidates", { q: JSON.stringify(v), media, n: 80 });
        if (error) console.error("label_candidates", error.message);
        const have = new Set(agreed.map((r) => r.id));
        near = (data ?? []).filter((r: any) => !have.has(r.id));
      }
      const rows = [...agreed, ...near], nA = agreed.length;
      const line = (r: any, i: number) => `${i}. ${i < nA ? "[agreed] " : ""}${r.title} (${r.year ?? "?"}; ${(r.genres ?? []).slice(0, 3).join("/")}; ${r.original_language ?? "?"}${r.keywords?.length ? "; " + r.keywords.slice(0, 4).join(", ") : ""})`;
      const np = `${b.group ? "A small group in India" : "A person in India"} wants ${kind} to watch. What they said (oldest first; "NOW" lines matter most):
${notes.map((n) => "- " + n).join("\n") || "- (nothing)"}
${b.limits ? `Hard limits: ${String(b.limits).slice(0, 300)}\n` : ""}
1) "specific": true if they gave anything to go on (a mood, genre, feel, reference like "like X", era, language, length, something to avoid); false if it's only "anything good", "surprise me", "help us pick" and the like.
2) "only_agreed": true only if they asked to choose from ${b.group ? "their matches (titles they all already said yes to)" : "their own list (titles they already want to watch)"}, like "${b.group ? "pick from our matches" : "something from my list"}".
3) From these titles, which fit what they said? ("[agreed]" ones are ${b.group ? "their matches" : "on their own list"}.) Judge tone and feel, not just genre. Leave out the ones that clearly don't fit; when in doubt, keep it. If they gave nothing specific, return all the [agreed] ones.
${rows.map(line).join("\n") || "(no titles)"}
Return JSON: {"specific": boolean, "only_agreed": boolean, "fits": [numbers, best fit first], "why": {"<number>": string (max 10 words) for the top 6 only}}`;
      const out = (fits: number[], why: Record<string, string> = {}) => fits.map((i) => ({ id: rows[i].id, agreed: i < nA, why: why[String(i)] ? String(why[String(i)]).slice(0, 80) : undefined }));
      try {
        const r = await ask(np);
        const fits = [...new Set((Array.isArray(r.out?.fits) ? r.out.fits : []).map(Number))].filter((i) => rows[i as number]) as number[];
        return json({ specific: r.out?.specific !== false, only_agreed: r.out?.only_agreed === true, ids: out(fits, r.out?.why ?? {}), model: r.model });
      } catch {   // no model: every agreed title, then the nearest by meaning
        const top = near[0]?.sim ?? 0;
        return json({ specific: !!wish, only_agreed: false, ids: out(rows.map((_, i) => i).filter((i) => i < nA || rows[i].sim >= top - 0.08)), model: "embedding" });
      }
    }

    // wall, step 2: when the app has too few that fit, fresh titles from outside it, checked on TMDB, with what the questions need
    if (b.wall === "fresh") {
      const need = Math.max(1, Math.min(100, Number(b.need) || 40)), ask_n = Math.min(70, need + 10);
      const fp = `Name ${ask_n} ${kind} that fit what ${b.group ? "a small group in India" : "a person in India"} said they want:
${notes.map((n) => "- " + n).join("\n") || "- (nothing specific)"}
${b.limits ? `Hard limits (never break these): ${String(b.limits).slice(0, 300)}\n` : ""}Make them varied: different years, famous ones and lesser-known gems, different lengths. Match tone and feel, not just genre. Real titles only, with the original release year.
Do NOT name any of these: ${avoid.join("; ") || "(none)"}
Return JSON: {"picks": [{"title": string, "year": number}]}`;
      let named: any[] = [], model = "";
      try { const r = await ask(fp); model = r.model; named = (Array.isArray(r.out) ? r.out : r.out?.picks ?? []).slice(0, ask_n); } catch (e) { console.error("fresh:", (e as Error).message); }
      const yk = media === "movie" ? "year" : "first_air_date_year";
      let hits: any[] = await pool(named, 10, async (p: any) => {
        try {
          const title = String(p.title ?? ""), year = Number(p.year) || undefined; if (!title) return null;
          const r = await tmdb(`/search/${media}`, { query: title, include_adult: "false", ...(year ? { [yk]: year } : {}) });
          return (r.results ?? []).filter((x: any) => x.poster_path).sort((a: any, c: any) => (c.vote_count ?? 0) - (a.vote_count ?? 0))[0] ?? null;
        } catch { return null; }
      });
      if (!hits.some(Boolean)) {   // nothing from the models: well-loved titles within the languages
        const d = await tmdb(`/discover/${media}`, { include_adult: "false", sort_by: "vote_count.desc", "vote_average.gte": 6.5, page: 1 + Math.floor(Math.random() * 4),
          with_original_language: Array.isArray(b.langs) && b.langs.length ? b.langs.join("|") : undefined });
        hits = (d.results ?? []).filter((x: any) => x.poster_path).slice(0, need);
      }
      const seen = new Set<number>();
      hits = hits.filter((x) => x && !seen.has(x.id) && (seen.add(x.id), true));
      const cands = (await pool(hits, 10, async (x: any) => {
        try {
          const d = await tmdb(`/${media}/${x.id}`);
          return { id: `${media}:${d.id}`, tmdb_id: d.id, media_type: media, title: d.title ?? d.name, overview: d.overview ?? "",
            year: Number((d.release_date ?? d.first_air_date ?? "").slice(0, 4)) || null, poster_path: d.poster_path,
            rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null, votes: d.vote_count ?? 0, original_language: d.original_language,
            genres: (d.genres ?? []).map((g: any) => g.name), runtime: d.runtime ?? d.episode_run_time?.[0] ?? null, fresh: true };
        } catch { return null; }
      })).filter(Boolean);
      return json({ cands, model: model || "fallback" });
    }

    // the funnel (Dec 14 2026): the titles on their screen, numbered; say which still fit what they just said, best first
    if (Array.isArray(b.rank)) {
      const rows = b.rank.slice(0, 120).map((r: any) => `${Number(r.i)}. ${String(r.line ?? "").slice(0, 160)}`);
      const rp = `${b.group ? "A small group in India is" : "A person in India is"} narrowing down ${kind} to watch. These are the titles still on their screen:
${rows.join("\n")}

What they've said (oldest first; "NOW" lines matter most):
${notes.map((n) => "- " + n).join("\n") || "- (nothing yet)"}

Which of the titles above fit what they said, especially the NOW lines? Judge tone and feel, not just genre. Leave out the ones that clearly don't fit; when in doubt, keep it.
Return JSON: {"fits": [numbers, best fit first], "why": {"<number>": string (max 10 words) for the top 4 only}}`;
      try {
        const r = await ask(rp);
        const valid = new Set(b.rank.map((x: any) => Number(x.i)));
        const fits = (Array.isArray(r.out?.fits) ? r.out.fits : []).map(Number).filter((i: number) => valid.has(i));
        const why: Record<string, string> = {};
        for (const [k, v] of Object.entries(r.out?.why ?? {})) if (valid.has(Number(k))) why[k] = String(v).slice(0, 80);
        return json({ fits: [...new Set(fits)], why, model: r.model });
      } catch (e) { return json({ error: (e as Error).message }, 502); }
    }

    const prompt = `You pick ${kind} for ${b.group ? "a small group in India watching together" : "a person in India"}. Suggest what they asked for in THIS conversation.

What they've said in this conversation (oldest first; "NOW" lines matter most, earlier lines still count unless the NOW lines change them):
${notes.map((n) => "- " + n).join("\n") || "- (nothing specific yet: suggest well-loved, varied picks that suit their taste)"}
${b.limits ? `\nHard limits (never break these): ${String(b.limits).slice(0, 300)}` : ""}
${list(b.people, 4).length ? `\nWho is watching and their standing preferences (soft):\n${list(b.people, 4).map((p) => "- " + p).join("\n")}` : ""}

Their taste from the app (a soft hint only; what they said above wins):
- loved: ${list(t.loved, 15).join("; ") || "(none yet)"}
- want to watch: ${list(t.wants, 15).join("; ") || "(none yet)"}
- disliked: ${list(t.disliked, 10).join("; ") || "(none yet)"}
${shortlist.length ? `\nOn their screen right now: ${shortlist.join("; ")}. Keep each one that still fits what they now want (list it in "keep"); replace the ones that don't.` : ""}
Do NOT suggest any of these (watched, rejected or already shown): ${avoid.join("; ") || "(none)"}

Give 8 suggestions that fit closely, plus 2 "wildcards": a little outside what they asked but likely to delight them. Match tone and feel, not just genre. Real titles only, with the original release year.
Return JSON: {"keep": [string titles from the screen list], "picks": [{"title": string, "year": number, "wildcard": boolean, "why": string (max 12 words, why it fits what they said)}]}`;

    let picks: any[] = [], keep: string[] = [], model = "";
    try {
      const r = await ask(prompt);
      model = r.model; picks = Array.isArray(r.out) ? r.out : r.out?.picks ?? []; keep = list(r.out?.keep, 4);
    } catch (e) { console.error("usher-pick:", (e as Error).message); }

    const names = await genreNames(media);
    const light = (x: any) => ({
      id: `${media}:${x.id}`, tmdb_id: x.id, media_type: media, title: x.title ?? x.name,
      year: Number((x.release_date ?? x.first_air_date ?? "").slice(0, 4)) || null, original_language: x.original_language,
      votes: x.vote_count ?? 0, rating: x.vote_average ? Math.round(x.vote_average * 10) / 10 : null, poster_path: x.poster_path,
      genres: (x.genre_ids ?? []).map((i: number) => names.get(i)).filter(Boolean),
    });
    const find = async (title: string, year?: number) => {
      const yk = media === "movie" ? "year" : "first_air_date_year";
      let r = await tmdb(`/search/${media}`, { query: title, include_adult: "false", ...(year ? { [yk]: year } : {}) });
      if (!r.results?.length && year) r = await tmdb(`/search/${media}`, { query: title, include_adult: "false" });
      const hit = (r.results ?? []).filter((x: any) => x.poster_path).sort((a: any, b2: any) => (b2.vote_count ?? 0) - (a.vote_count ?? 0))
        .find((x: any) => !year || Math.abs((Number((x.release_date ?? x.first_air_date ?? "").slice(0, 4)) || year) - year) <= 1)
        ?? (r.results ?? []).find((x: any) => x.poster_path);
      return hit ? light(hit) : null;
    };
    const keepSet = new Set(keep.map((k) => k.toLowerCase().replace(/\s*\(\d{4}\)\s*$/, "")));
    const jobs = [
      ...picks.slice(0, 12).map(async (p: any) => { try { const c = await find(String(p.title ?? ""), Number(p.year) || undefined); return c && { ...c, why: String(p.why ?? "").slice(0, 120), wildcard: !!p.wildcard }; } catch { return null; } }),
      ...shortlist.map(async (s) => { const m = s.match(/^(.*?)\s*\((\d{4})\)\s*$/); const title = m ? m[1] : s; if (!keepSet.has(title.toLowerCase())) return null;
        try { const c = await find(title, m ? Number(m[2]) : undefined); return c && { ...c, keep: true, why: "still fits" }; } catch { return null; } }),
    ];
    let cands = (await Promise.all(jobs)).filter(Boolean) as any[];

    // nothing from the models: well-rated titles within the limits, so Usher still has something to say
    if (!picks.length) {
      const d = await tmdb(`/discover/${media}`, { include_adult: "false", sort_by: "vote_average.desc", "vote_count.gte": 500, page: 1 + Math.floor(Math.random() * 5),
        with_original_language: Array.isArray(b.langs) && b.langs.length ? b.langs.join("|") : undefined });
      cands = (d.results ?? []).filter((x: any) => x.poster_path).slice(0, 12).map((x: any, i: number) => ({ ...light(x), why: "well loved", wildcard: i >= 9 }));
    }
    return json({ cands, model: model || "fallback" });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
