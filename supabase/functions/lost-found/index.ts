// Lost & Found (Movie Swipe, Dec 16 2026): name a film or series someone has seen but can't remember.
//
// Philosophy, as the owner set it: describe what you remember (voice or typing), answer a few tap questions, get the name.
// How (research, Dec 16 2026): plain plot search does badly on vague memories (TREC 2025 Tip-of-the-Tongue: the dense
// baseline scored 0.05, the systems that used a model to name and rerank candidates 0.68). So:
//   1. the model names candidates from its own film knowledge (Google Search grounding as a second try when it's unsure)
//   2. every candidate is checked on TMDB: a real id, poster and the real plot
//   3. the model rereads the REAL plots, scores each against the memory, and writes tap questions that tell them apart,
//      with each candidate's answer tagged (so the app can show live counts and move candidates without another call)
// Nothing is cut here: the app keeps candidates that were moved back, and asks again (ruled_out, answers) for more.
// Secrets: GEMINI_API_KEY (+ _2.._5), TMDB_TOKEN, optional LOST_FOUND_MODEL.
import { createClient } from "npm:@supabase/supabase-js@2";
import { gfetch, GEMINI_KEYS } from "../_shared/gemini.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const TMDB = Deno.env.get("TMDB_TOKEN") ?? "";
const GEMINI = GEMINI_KEYS[0] ?? "";

async function tmdb(path: string, params: Record<string, string | number | undefined> = {}) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
  const headers: Record<string, string> = { accept: "application/json" };
  if (TMDB.length > 40) headers.Authorization = `Bearer ${TMDB}`; else u.searchParams.set("api_key", TMDB);
  const r = await fetch(u, { headers, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`TMDB ${r.status} ${path}`);
  return r.json();
}
const genreCache: Record<string, Map<number, string>> = {};
async function genreNames(media: "movie" | "tv") {
  if (genreCache[media]) return genreCache[media];
  const d = await tmdb(`/genre/${media}/list`);
  return (genreCache[media] = new Map((d.genres ?? []).map((g: any) => [g.id, g.name])));
}

// ---------- models: a capable flash first (naming a half-remembered film needs knowledge), lite as a fallback ----------
const ORDER = [/^gemini-3\.6-flash/, /^gemini-3-flash/, /^gemini-2\.5-flash$/, /^gemini-3\.5-flash-lite/, /^gemini-3\.1-flash-lite/, /^gemini-2\.5-flash-lite/];
const STATIC = ["gemini-3.6-flash", "gemini-3-flash", "gemini-2.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"];
let modelIds: string[] | null = null, listedAt = 0;
const cooldown = new Map<string, number>();
const noThinkLevel = new Set<string>();   // models that refused thinkingLevel: asked again without it
async function models(): Promise<string[]> {
  if (!modelIds || Date.now() - listedAt > 6 * 3600e3) {
    try {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}`);
      const all: string[] = ((await r.json()).models ?? []).filter((m: any) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
        .map((m: any) => String(m.name).replace("models/", "")).filter((i: string) => !/tts|image|live|audio|embedding|native|robotics|computer/i.test(i));
      const out: string[] = [];
      for (const re of ORDER) {
        const hit = all.filter((i) => re.test(i) && !out.includes(i)).filter((i) => re.source.includes("lite") || !i.includes("lite"))
          .sort((a, b) => Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)) || a.length - b.length)[0];
        if (hit) out.push(hit);
      }
      modelIds = out.length ? out : STATIC; listedAt = Date.now();
    } catch { modelIds = STATIC; listedAt = Date.now(); }
  }
  const forced = Deno.env.get("LOST_FOUND_MODEL");
  return [...new Set([forced, ...modelIds].filter(Boolean) as string[])];
}
function parseJson(text: string) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const m = text.match(/[\[{][\s\S]*[\]}]/);
  if (m) return JSON.parse(m[0]);
  throw new Error("bad json");
}
async function ask(prompt: string, { timeout = 14000, budget = 30000, search = false, temperature = 0.4 } = {}): Promise<any> {
  const errors: string[] = [], until = Date.now() + budget;
  const mlist = await models();
  for (let k = 0; k < mlist.length; k++) {
    const m = mlist[k];
    if ((cooldown.get(m) ?? 0) > Date.now()) continue;
    const left = until - Date.now();
    if (left < 2500) { errors.push("out of time"); break; }
    try {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(Math.min(timeout, left)),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt + (search ? "\nReply with the JSON only, no other text." : "") }] }],
          ...(search ? { tools: [{ google_search: {} }] } : {}),
          // (Dec 16 2026: both flash models timed out on "Project Hail Mary") low thinking keeps a call to a few seconds
          generationConfig: { temperature, ...(search ? {} : { responseMimeType: "application/json" }), ...(/^gemini-3/.test(m) && !noThinkLevel.has(m) ? { thinkingConfig: { thinkingLevel: "low" } } : {}) },
        }),
      });
      if (!r.ok) {
        const body = (await r.text()).slice(0, 300);
        if (r.status === 400 && /thinking/i.test(body) && !noThinkLevel.has(m)) { noThinkLevel.add(m); k--; continue; }
        cooldown.set(m, Date.now() + (r.status === 404 ? 24 * 3600e3 : r.status === 429 ? (/day|PerDay/i.test(body) ? 3600e3 : 60e3) : 20e3));
        errors.push(`${m} ${r.status}`); continue;
      }
      const d = await r.json();
      const text = d.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
      return parseJson(text);
    } catch (e) { errors.push(`${m}: ${(e as Error).message}`); cooldown.set(m, Date.now() + 20e3); }
  }
  throw new Error("no model: " + errors.join(" | "));
}

// how alike two titles are (0-1), letters only: "project hail bary" vs "Project Hail Mary" is 0.88
const letters = (x: string) => String(x ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
function alike(a: string, b: string) {
  const pairs = (x: string) => { const t = letters(x).replace(/ /g, ""), m = new Map<string, number>(); for (let i = 0; i < t.length - 1; i++) { const k = t.slice(i, i + 2); m.set(k, (m.get(k) ?? 0) + 1); } return m; };
  const A = pairs(a), B = pairs(b); let both = 0, n = 0;
  for (const [k, v] of A) { both += Math.min(v, B.get(k) ?? 0); n += v; }
  for (const v of B.values()) n += v;
  return n ? (2 * both) / n : 0;
}
// the words that may be a title they said: a short line, or what follows "called / named / name like"
function titlePhrases(memory: string[]) {
  const out = new Set<string>();
  for (const m of memory) {
    const hit = m.match(/\b(?:called|named|titled|name (?:is|was|like|sounds like)|name like|something like)\s+["“']?([^"”'.,?!;]{2,60})/i);
    if (hit) out.add(hit[1].replace(/\b(?:movie|film|series|show)\b/gi, "").trim());
    const words = letters(m).split(" ").filter(Boolean);
    if (words.length && words.length <= 7) out.add(m.replace(/^(?:the )?(?:movie|film|series|show)\s+/i, "").trim());
  }
  return [...out].filter((x) => letters(x).length >= 3).slice(0, 4);
}
const str = (x: unknown, n = 300) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const list = (a: unknown, n: number, len = 300) => (Array.isArray(a) ? a : []).map((x) => str(x, len)).filter(Boolean).slice(0, n);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    if (b.warm) return json({ ok: true });
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    const media: "movie" | "tv" = b.media === "tv" ? "tv" : "movie";
    const kind = media === "tv" ? "series" : "film";
    const memory = list(b.memory, 12, 600);
    if (!memory.length) return json({ error: "nothing remembered yet" }, 400);
    const answers = (Array.isArray(b.answers) ? b.answers : []).slice(-16).map((a: any) => ({ q: str(a?.q, 160), a: str(a?.a, 120) })).filter((a: any) => a.q && a.a);
    const ruled = (Array.isArray(b.ruled_out) ? b.ruled_out : []).slice(-30).map((r: any) => ({ title: str(r?.title, 120), year: Number(r?.year) || null, off: str(r?.off, 120) })).filter((r: any) => r.title);
    const seen = list(b.seen, 80, 120);
    const keep = (Array.isArray(b.keep) ? b.keep : []).slice(0, 12).map((k: any) => ({ id: str(k?.id, 40), title: str(k?.title, 120), year: Number(k?.year) || null }))
      .filter((k: any) => /^(movie|tv):\d+$/.test(k.id));

    const what = `WHAT THEY REMEMBER (their own words, oldest first; later lines add to or correct earlier ones):\n${memory.map((m, i) => `${i + 1}. ${m}`).join("\n")}`;
    const said = answers.length ? `\nTHEIR ANSWERS TO EARLIER QUESTIONS (trust these):\n${answers.map((a: any) => `- ${a.q} → ${a.a}`).join("\n")}` : "";
    const notIt = ruled.length ? `\nTHEY SAID IT IS NOT (never suggest these again):\n${ruled.map((r: any) => `- ${r.title}${r.year ? ` (${r.year})` : ""}${r.off ? ` — what was off: ${r.off}` : ""}`).join("\n")}` : "";
    const hist = seen.length ? `\nTitles they have marked as watched in the app (a weak hint only; the one they're thinking of may or may not be here): ${seen.join("; ")}` : "";

    // ---- 1. candidates from the model's knowledge ----
    const namePrompt = `You are the best "tip of the tongue" ${kind} identifier on the internet, like the top answerers on r/tipofmytongue. Someone watched a ${kind} and can't remember its name.
${what}${said}${notIt}${hist}

Memories are often fuzzy: details can be mixed up, years off by a decade, actors misremembered, a film confused with a series. Weigh the overall story most, then distinctive scenes. Think of every real ${kind} that could match, from any country and era${media === "tv" ? " (series, miniseries or anime series)" : " (feature films, including animated and non-English ones)"}.
Return JSON: {"candidates": [{"title": string (original release title in English if it has one), "year": number (first release year), "confidence": number 0-100 (how likely this is THE one), "why": string (max 14 words: what in their memory matches), "aka": [string] (other names it is widely known by, like its dubbed Hindi title or its title in another country, max 3; [] if none)}]} with up to 8 candidates, best first. Only real titles. People often remember a film by its dubbed name (an Indian film's Hindi dub, an anime's English name): count those as the same film.`;
    const t0 = Date.now();
    // ---- 0. they may have said the title itself, even misheard ("Project Hail Bary"): look it up on TMDB first ----
    const titleHits = (async () => {
      const found = new Map<number, any>();
      await Promise.all(titlePhrases(memory).map(async (ph) => {
        const w = ph.split(/\s+/);
        const tries = [ph, ...(w.length >= 2 ? [w.slice(0, -1).join(" "), w.slice(1).join(" ")] : [])];
        for (const q of tries) {
          try {
            const r = await tmdb(`/search/${media}`, { query: q, include_adult: "false" });
            for (const x of (r.results ?? []).slice(0, 6)) {
              if (!x.poster_path) continue;
              const score = Math.max(alike(ph, x.title ?? x.name ?? ""), alike(ph, x.original_title ?? x.original_name ?? ""));
              if (score >= 0.6 && (!found.has(x.id) || found.get(x.id).score < score)) found.set(x.id, { x, score });
            }
          } catch { /* skip */ }
        }
      }));
      return [...found.values()].sort((a, b) => b.score - a.score || (b.x.vote_count ?? 0) - (a.x.vote_count ?? 0)).slice(0, 4);
    })();
    let named: any[] = [], modelFailed = false;
    try { named = (await ask(namePrompt)).candidates ?? []; } catch (e) { modelFailed = true; console.error("lost-found name:", (e as Error).message); }
    const topConf = Math.max(0, ...named.map((c: any) => Number(c.confidence) || 0));
    if (named.length < 3 || topConf < 35) {   // unsure: a second try with Google Search, for obscure titles
      try {
        const more = (await ask(namePrompt, { search: true, budget: 22000 })).candidates ?? [];
        const seenT = new Set(named.map((c: any) => str(c.title).toLowerCase()));
        for (const c of more) if (!seenT.has(str(c.title).toLowerCase())) named.push(c);
      } catch (e) { console.error("lost-found search:", (e as Error).message); }
    }

    // ---- 2. checked on TMDB: a real id, poster, plot ----
    const names = await genreNames(media);
    const yk = media === "movie" ? "year" : "first_air_date_year";
    const light = (x: any) => ({
      id: `${media}:${x.id}`, tmdb_id: x.id, media_type: media, title: x.title ?? x.name, original_title: x.original_title ?? x.original_name,
      year: Number((x.release_date ?? x.first_air_date ?? "").slice(0, 4)) || null, original_language: x.original_language,
      votes: x.vote_count ?? 0, rating: x.vote_average ? Math.round(x.vote_average * 10) / 10 : null, poster_path: x.poster_path,
      genres: (x.genre_ids ?? []).map((i: number) => names.get(i)).filter(Boolean), overview: str(x.overview, 700),
    });
    const find = async (title: string, year?: number) => {
      let r = await tmdb(`/search/${media}`, { query: title, include_adult: "false", ...(year ? { [yk]: year } : {}) });
      if (!r.results?.length && year) r = await tmdb(`/search/${media}`, { query: title, include_adult: "false" });
      const res = (r.results ?? []).filter((x: any) => x.poster_path);
      const near = (x: any) => !year || Math.abs((Number((x.release_date ?? x.first_air_date ?? "").slice(0, 4)) || year) - year) <= 1;
      const hit = res.filter(near).sort((a: any, c: any) => (c.vote_count ?? 0) - (a.vote_count ?? 0))[0] ?? res[0];
      return hit ? light(hit) : null;
    };
    const ruledKeys = new Set(ruled.map((r: any) => r.title.toLowerCase()));
    const byId = new Map<string, any>();
    await Promise.all(named.slice(0, 12).map(async (c: any) => {
      try {
        const t = await find(str(c.title, 120), Number(c.year) || undefined);
        if (!t || byId.has(t.id) || ruledKeys.has(String(t.title).toLowerCase())) return;
        byId.set(t.id, { ...t, guess: Math.max(0, Math.min(100, Number(c.confidence) || 0)), why: str(c.why, 120), aka: list(c.aka, 3, 80) });
      } catch { /* skip */ }
    }));
    for (const { x, score } of await titleHits) {
      const t = light(x);
      if (ruledKeys.has(String(t.title).toLowerCase())) continue;
      const old = byId.get(t.id);
      byId.set(t.id, { ...(old ?? t), guess: Math.max(old?.guess ?? 0, Math.round(55 + 43 * score)), why: score >= 0.85 ? "The title you said" : "Close to the title you said", byTitle: score });
    }
    // candidates the app still has (moved back, not ruled out) are judged again with the new facts
    await Promise.all(keep.filter((k: any) => !byId.has(k.id)).map(async (k: any) => {
      try { const x = await tmdb(`/${media}/${k.id.split(":")[1]}`); byId.set(k.id, { ...light({ ...x, genre_ids: (x.genres ?? []).map((g: any) => g.id) }), guess: 0, why: "" }); } catch { /* skip */ }
    }));
    // other names (Dec 16 2026: he knew Anniyan as Aparichit, its Hindi dub, and said "not it" to the right film)
    await Promise.all([...byId.values()].map(async (c: any) => {
      try {
        const d = await tmdb(`/${media}/${c.tmdb_id}/alternative_titles`);
        const rows: any[] = d.titles ?? d.results ?? [];
        const rank = (x: any) => (x.iso_3166_1 === "IN" ? 0 : x.iso_3166_1 === "US" || x.iso_3166_1 === "GB" ? 1 : 2);
        const fromTmdb = rows.filter((x) => x.title && /^[\x20-\x7E]+$/.test(x.title)).sort((a, b) => rank(a) - rank(b)).map((x) => str(x.title, 80));
        const own = new Set([c.title, c.original_title].map((x: string) => String(x ?? "").toLowerCase()));
        const out: string[] = [];
        for (const t of [...(c.aka ?? []), ...fromTmdb]) { const k = t.toLowerCase(); if (t && !own.has(k) && !out.some((o) => o.toLowerCase() === k)) out.push(t); }
        c.aka = out.slice(0, 4);
      } catch { c.aka = c.aka ?? []; }
      if (c.aka?.some((a: string) => ruledKeys.has(a.toLowerCase()))) byId.delete(c.id);
    }));
    let cands = [...byId.values()];
    if (!cands.length) return json({ cands: [], questions: [], note: modelFailed ? "busy" : "no candidates" });
    // the title they said matches one clearly: show it straight away (no slow judging)
    const sure = cands.filter((c) => (c.byTitle ?? 0) >= 0.85).sort((a, b) => b.byTitle - a.byTitle || b.votes - a.votes)[0];
    if (sure) return json({ cands: cands.map(({ guess, byTitle, ...c }) => ({ ...c, match: c.id === sure.id ? 95 : Math.min(60, guess) })), questions: [] });

    // ---- 3. the model rereads the REAL plots: scores, and tap questions that tell them apart ----
    const tag = (i: number) => `C${i + 1}`;
    const judgePrompt = `Someone is trying to name a ${kind} they watched. Judge each candidate against what they remember, using its REAL plot below.
${what}${said}${notIt}

CANDIDATES:
${cands.map((c, i) => `${tag(i)}. ${c.title}${c.original_title && c.original_title !== c.title ? ` / ${c.original_title}` : ""}${c.aka?.length ? ` (also known as ${c.aka.join(", ")})` : ""} (${c.year ?? "?"}, ${c.original_language}; ${(c.genres || []).slice(0, 3).join("/")}): ${c.overview || "(no plot listed; use what you know of it)"}`).join("\n")}

1. For each candidate give "match" 0-100: how likely it is THE one, given the whole memory and their answers (a clear contradiction with an answer means low). Also "why": max 14 words on what matches (or what doesn't), in plain words.
2. Write up to 4 multiple-choice QUESTIONS that best tell the likely candidates apart, most useful first. Rules:
   - Concrete things a person remembers about a ${kind} they saw: roughly when it came out (by decade or "last few years"), animated or live action, the language or country, where they watched it (cinema / streaming / TV), the setting, the lead character, how it ends, a scene. Never name a candidate title in a question or answer, and never give away a title.
   - 2 to 4 short answers each (max 5 words), that split the candidates; don't ask what their answers already settled.
   - No open questions ("what else do you remember?") and no yes/no about a title.
   - For each question, "tags": for EVERY candidate, the index (0-based) of the answer that is true for it, or -1 if unknown.
Return JSON: {"judged": [{"c": "C1", "match": number, "why": string}], "questions": [{"question": string, "options": [string], "tags": {"C1": number}}]}`;
    let judged: any = {};
    try { judged = await ask(judgePrompt, { temperature: 0.2, budget: Math.max(8000, 75000 - (Date.now() - t0)) }); } catch (e) { console.error("lost-found judge:", (e as Error).message); }
    const jm = new Map<string, any>((judged.judged ?? []).map((j: any) => [String(j.c), j]));
    cands = cands.map((c, i) => {
      const j = jm.get(tag(i));
      const match = j ? Math.max(0, Math.min(100, Number(j.match) || 0)) : c.guess;
      return { ...c, match, why: str(j?.why, 120) || c.why };
    }).sort((a, b) => b.match - a.match);
    const idOf = new Map(([...byId.values()]).map((c, i) => [tag(i), c.id]));
    const questions = (judged.questions ?? []).slice(0, 4).map((q: any) => {
      const options = list(q.options, 4, 40);
      const tags: Record<string, number> = {};
      for (const [k, v] of Object.entries(q.tags ?? {})) { const id = idOf.get(k); const n = Number(v); if (id && Number.isInteger(n) && n >= 0 && n < options.length) tags[id] = n; }
      return { question: str(q.question, 140), options, tags };
    }).filter((q: any) => q.question && q.options.length >= 2 && !/what else|anything else/i.test(q.question));

    return json({ cands: cands.map(({ guess, byTitle, ...c }) => c), questions });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
