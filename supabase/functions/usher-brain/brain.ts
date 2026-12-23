// Usher's brain (Movie Swipe; owner, Dec 24 2026: "voice bot at the top, with a lot of agents it can call"; "Build all").
//
// Philosophy: the voice stays quick and light; anything that needs working out comes here. Two jobs:
//   sort   what kind of thing did they just say? Only for words usher/sorter.js couldn't place by itself. One small call.
//   think  the Thinker: a request that fits none of the usual jobs ("something my mum and I would both like", "a mix of X
//          and Y", "does the dog die?"). It gets a few small tools, works in at most 3 rounds, and gives back a line for
//          Usher to say and, when films are the answer, films that are checked to be real.
// Rules: it never changes anything (no lists, no wall): the app does that. Every film it names is looked up on TMDB. What
// it can't find out, it says it doesn't know. Models: the cheap quick ones, like the rest of Usher (askJson handles failures).
import { askJson } from "../_shared/ask.ts";
import { catalogue, passAll, type Layer } from "../usher-pick/layers.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
export const json = (b: unknown, s = 200): Response => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const TMDB = Deno.env.get("TMDB_TOKEN") ?? "";
const QUICK = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite"];
const CLEVER = ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.6-flash", "gemini-3.1-flash-lite"];
const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);
const strs = (v: unknown, n: number, len = 120) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => str(x, len)).filter(Boolean);

async function tmdb(path: string, params: Record<string, string | number | undefined> = {}) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
  const headers: Record<string, string> = { accept: "application/json" };
  if (TMDB.length > 40) headers.Authorization = `Bearer ${TMDB}`; else u.searchParams.set("api_key", TMDB);
  const r = await fetch(u, { headers, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`TMDB ${r.status}`);
  return r.json();
}
type Media = "movie" | "tv";
const yearOf = (x: any) => Number(String(x.release_date ?? x.first_air_date ?? "").slice(0, 4)) || null;
const GENRES: Record<Media, Map<number, string> | null> = { movie: null, tv: null };
async function genres(media: Media) {
  if (!GENRES[media]) GENRES[media] = new Map(((await tmdb(`/genre/${media}/list`)).genres ?? []).map((g: any) => [g.id, g.name]));
  return GENRES[media]!;
}
/** A TMDB row as the app's light row (the same shape usher-pick gives). */
async function light(x: any, media: Media) {
  const g = await genres(media).catch(() => new Map<number, string>());
  return { id: `${media}:${x.id}`, tmdb_id: x.id, media_type: media, title: x.title ?? x.name, overview: x.overview ?? "", year: yearOf(x), poster_path: x.poster_path,
    rating: x.vote_average ? Math.round(x.vote_average * 10) / 10 : null, votes: x.vote_count ?? 0, original_language: x.original_language,
    genres: x.genres ? x.genres.map((y: any) => y.name) : (x.genre_ids ?? []).map((i: number) => g.get(i)).filter(Boolean), runtime: x.runtime ?? null, fresh: true };
}
async function findTitle(title: string, year: unknown, media: Media) {
  const y = Number(year) || undefined;
  for (const yr of y ? [y, undefined] : [undefined]) {
    const r = await tmdb(`/search/${media}`, { query: title, include_adult: "false", ...(yr ? { [media === "movie" ? "year" : "first_air_date_year"]: yr } : {}) });
    const rows = (r.results ?? []).filter((x: any) => x.poster_path && (!y || !yearOf(x) || Math.abs(yearOf(x)! - y) <= 2));
    const same = rows.filter((x: any) => String(x.title ?? x.name).toLowerCase() === title.toLowerCase());
    const hit = (same.length ? same : rows).sort((a: any, b: any) => (b.vote_count ?? 0) - (a.vote_count ?? 0))[0];
    if (hit) return hit;
  }
  return null;
}

// ---------- the Thinker's tools: each takes plain arguments and gives back short text rows ----------
const TOOLS = `- {"tool": "catalogue", "checks": [CHECK, ...], "n": 1-20}: titles in the app that pass every check, best known first. CHECK is one of {"score": "funny"|"pace"|"dark"|"romantic"|"scary"|"tears"|"fantasy"|"complex", "min": 1-9 and/or "max": 1-9} | {"genre": TMDB genre name} | {"not_genre": name} | {"lang": ["xx"]} | {"year_from": n, "year_to": n} | {"max_minutes": n} | {"cast": "full name"} | {"director": "full name"}.
- {"tool": "person", "name": string, "job": "cast"|"director"}: what someone acted in or directed, best known first.
- {"tool": "facts", "title": string, "year": n?}: one title's plot, cast, length, age rating, themes, next in its series, and what viewers wrote.
- {"tool": "theme", "words": [1-3 plain subjects, like "christmas", "road trip", "time travel"], "genre": name?, "lang": "xx"?}: titles about those subjects, best known first. The catalogue can't see subjects, only this can.
- {"tool": "similar", "title": string, "year": n?}: titles people who liked it also watch.`;
async function run(c: any, media: Media, rows: Map<string, any>): Promise<string> {
  const keep = (l: any) => { rows.set(`${String(l.title).toLowerCase()}|${l.year}`, l); return `${l.title} (${l.year ?? "?"}; ${l.genres.slice(0, 3).join("/")}; ${l.original_language}${l.runtime ? `; ${l.runtime} min` : ""}; ★${l.rating ?? "?"})`; };
  const lines = async (list: any[], n: number) => (await Promise.all(list.filter((x) => x.poster_path).slice(0, n).map((x) => light(x, media)))).map(keep).join("\n") || "(nothing found)";
  try {
    if (c.tool === "catalogue") {
      const ls: Layer[] = (Array.isArray(c.checks) ? c.checks : []).slice(0, 8).filter((x: any) => x && typeof x === "object" && (!(x.score || x.word) || Number.isFinite(x.min) || Number.isFinite(x.max))).map((x: any) => ({ says: "", checks: [x] }));
      if (!ls.length) return "(give at least one check; a score needs a min or a max)";
      const hit = (await catalogue(media)).filter((t) => passAll(t, ls)).sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0)).slice(0, Math.min(20, Number(c.n) || 12));
      const full = await Promise.all(hit.map((t) => tmdb(`/${media}/${String(t.id).split(":")[1]}`).catch(() => null)));
      return await lines(full.filter(Boolean), 20);
    }
    if (c.tool === "theme") {
      const ids = (await Promise.all(strs(c.words, 3, 40).map((w) => tmdb("/search/keyword", { query: w }).then((x) => { const r = x.results ?? []; return (r.find((k: any) => k.name.toLowerCase() === w.toLowerCase()) ?? r[0])?.id; }).catch(() => null)))).filter(Boolean);
      if (!ids.length) return "(no such subject)";
      const g = [...(await genres(media))].find(([, n]) => n.toLowerCase() === str(c.genre, 40).toLowerCase())?.[0];
      const d = await tmdb(`/discover/${media}`, { with_keywords: ids.join(","), with_genres: g, with_original_language: str(c.lang, 2) || undefined, sort_by: "vote_count.desc", include_adult: "false" });
      return await lines(d.results ?? [], 18);
    }
    if (c.tool === "person") {
      const p = (await tmdb("/search/person", { query: str(c.name, 80) })).results?.[0]; if (!p) return `(nobody called ${str(c.name, 80)})`;
      const cr = await tmdb(`/person/${p.id}/${media}_credits`);
      const list = (c.job === "director" ? (cr.crew ?? []).filter((x: any) => /^(Director|Creator)$/.test(x.job)) : (cr.cast ?? []).filter((x: any) => !/^(self|himself|herself)\b/i.test(x.character ?? "")))
        .sort((a: any, b: any) => (b.vote_count ?? 0) - (a.vote_count ?? 0));
      const seen = new Set(); return `${p.name}:\n` + await lines(list.filter((x: any) => !seen.has(x.id) && seen.add(x.id)), 18);
    }
    if (c.tool === "facts" || c.tool === "similar") {
      const hit = await findTitle(str(c.title, 120), c.year, media); if (!hit) return `(no title called ${str(c.title, 120)})`;
      if (c.tool === "similar") return await lines((await tmdb(`/${media}/${hit.id}/recommendations`)).results ?? [], 14);
      const d = await tmdb(`/${media}/${hit.id}`, { append_to_response: "credits,keywords,reviews" });
      keep(await light(d, media));
      const part = d.belongs_to_collection ? ((await tmdb(`/collection/${d.belongs_to_collection.id}`).catch(() => null))?.parts ?? []).sort((a: any, b: any) => String(a.release_date).localeCompare(String(b.release_date))).map((x: any) => `${x.title} (${yearOf(x) ?? "?"})`) : [];
      return [`${d.title ?? d.name} (${yearOf(d) ?? "?"}), ${d.runtime ? d.runtime + " min" : d.number_of_seasons ? `${d.number_of_seasons} seasons` : ""}`, `Plot: ${d.overview}`,
        `Cast: ${(d.credits?.cast ?? []).slice(0, 8).map((x: any) => `${x.name} as ${x.character}`).join(", ")}`, `By: ${(d.credits?.crew ?? []).filter((x: any) => x.job === "Director").map((x: any) => x.name).join(", ") || (d.created_by ?? []).map((x: any) => x.name).join(", ")}`,
        `Themes: ${(d.keywords?.keywords ?? d.keywords?.results ?? []).slice(0, 25).map((k: any) => k.name).join(", ")}`, part.length ? `Series in order: ${part.join(", ")}` : "",
        `Viewers wrote: ${(d.reviews?.results ?? []).slice(0, 3).map((x: any) => str(x.content, 500).replace(/\s+/g, " ")).join(" || ") || "(none)"}`].filter(Boolean).join("\n");
    }
    return "(no such tool)";
  } catch (e) { return `(that lookup failed: ${str((e as Error).message, 60)})`; }
}

async function think(b: any): Promise<Response> {
  const media: Media = b.media_type === "tv" ? "tv" : "movie", kind = media === "tv" ? "series" : "films";
  const request = str(b.request, 500); if (!request) return json({ error: "nothing asked" }, 400);
  const wall = strs(b.wall, 14), notes = strs(b.notes, 10, 300), avoid = new Set(strs(b.seen, 600, 140).map((x) => x.toLowerCase()));
  const t = b.taste ?? {}, t0 = Date.now(), until = t0 + 30000, rows = new Map<string, any>(), log: string[] = [], steps: string[] = [];
  const head = `You work behind Usher, a voice assistant that helps ${b.group ? "a small group" : "someone"} in India choose ${kind}. They asked for something out of the ordinary. Work it out.
Their request, in their words: "${request}"
${notes.length ? `Said earlier: ${notes.join(" | ")}\n` : ""}${b.limits ? `Hard limits, never broken: ${str(b.limits, 300)}\n` : ""}${wall.length ? `On their screen now, in order: ${wall.map((x, i) => `${i + 1}. ${x}`).join("; ")}\n` : ""}${strs(t.loved, 12).length ? `They loved: ${strs(t.loved, 12).join(", ")}\n` : ""}${strs(t.disliked, 8).length ? `They disliked: ${strs(t.disliked, 8).join(", ")}\n` : ""}${strs(b.people, 6, 200).length ? `The group: ${strs(b.people, 6, 200).join("; ")}\n` : ""}Tools:
${TOOLS}`;
  let parts: string[] = [], question = false;
  const clock = (what: string) => steps.push(`${what} ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (let round = 0; round < 3; round++) {
    const last = round === 2 || (round === 1 && log.some((x) => x.length > 400)) || until - Date.now() < 18000;   // one round of lookups is enough when it found something
    const p = `${head}
${parts.length ? `What every pick must be: ${parts.join("; ")}\n` : ""}${log.length ? `What you've looked up so far:\n${log.join("\n\n")}\n` : ""}
${round === 0 ? 'First decide "kind": "question" (they want something explained or told: a fact, a watch order) or "films" (they want something to watch). Someone describing a film to find out which one it is asks a question: name it in "say". For "films", list "parts": 1 to 5 short phrases, each true of a SINGLE good pick (not of the set: "three films" or "each funnier" are about the order, so leave those out and follow them when you order the picks). For a blend of films, the parts are the one or two things people love most in each of them. For people with different tastes, what each of them would enjoy in it.' : ""}
${last ? "Answer now." : 'To look things up first, return {"kind": string, "parts": [string], "do": [up to 4 tool calls, run at the same time]}. If you already know enough, answer.'}
To answer, return {"kind": string, "parts": [string], "say": string, "picks": [{"title": string, "year": number, "why": string}]}.
- "picks": only when they want films to watch: 8 to 10 real ${kind} that come closest to ALL of the parts together, best first (or in the order they asked for), never the very films they named as examples, "why" at most 10 words, about the film. Use what you know of films as well as the lookups: the lookups are a help, not a limit. Leave out anything that only half fits. [] when they asked a question.
- "say": what Usher says out loud, in the language of the request: one or two short, warm sentences. Don't greet, don't list the picks, no ids, no star numbers.
- A question gets its real answer in "say" (a watch order: name the films in order), from the lookups or what you firmly know. If you aren't sure, say so. Never give away an ending or a twist unless that is what they asked.
Return JSON only.`;
    let out: any;
    try { out = (await askJson(p, { gemini: round === 0 ? QUICK : CLEVER, timeout: 12000, budget: Math.max(5000, until - Date.now()), temperature: 0.4 })).out; }
    catch (e) { clock(str((e as Error).message, 120)); if (last) return json({ busy: true, steps }); continue; }
    if (!parts.length) parts = strs(out?.parts, 5, 80);
    if (out?.kind === "question") question = true;
    clock(`round ${round + 1}`);
    const calls = !last && Array.isArray(out?.do) ? out.do.slice(0, 4) : [];
    if (calls.length) {
      const res = await Promise.all(calls.map((c: any) => run(c, media, rows)));
      calls.forEach((c: any, i: number) => { steps.push(str(JSON.stringify(c), 160)); log.push(`${str(JSON.stringify(c), 200)} →\n${str(res[i], 2600)}`); });
      continue;
    }
    if (typeof out?.say !== "string" || !out.say.trim()) { if (last) break; log.push("(your last reply had neither tool calls nor an answer)"); continue; }
    // every pick is a real title: one the lookups returned, or found on TMDB by name now
    const seen = new Set<string>();
    let picks = (await Promise.all((Array.isArray(out.picks) && !question ? out.picks : []).slice(0, 10).map(async (x: any) => {
      const title = str(x?.title, 120); if (!title) return null;
      const known = [...rows.values()].find((r) => String(r.title).toLowerCase() === title.toLowerCase() && (!x.year || Math.abs((r.year ?? 0) - Number(x.year)) <= 1));
      const row = known ?? await findTitle(title, x.year, media).then((h) => (h ? light(h, media) : null)).catch(() => null);
      return row ? { ...row, why: str(x.why, 90) } : null;
    }))).filter((r: any) => r && !seen.has(r.id) && seen.add(r.id) && !(avoid.has(`${r.title} (${r.year})`.toLowerCase()) && b.include_seen !== true)) as any[];
    // and every pick is checked against every part (a "Christmas marathon" once came back with Deadpool in it)
    let short = "";
    if (picks.length) {
      const c = await askJson(`Someone choosing something to watch asked for: "${request}".
${parts.length ? `A good pick is: ${parts.join("; ")}.\n` : ""}${b.limits ? `Hard limits: ${str(b.limits, 300)}\n` : ""}For each of these, from what you know of it (the plot is only a reminder): how well does it give them what they asked for, 0 to 10? 8 or more: clearly all of it. 5 to 7: most of it. Under 5: an important part is missing. A blend of films, or something for people with different tastes, never has everything of both: 8 or more when someone who loves both would love it. Be strict, and judge what it is really like, not its genre label.
${picks.map((r, i) => `${i}. ${r.title} (${r.year ?? "?"}; ${r.genres.slice(0, 3).join("/")}; ${r.original_language}): ${str(r.overview, 160)}`).join("\n")}
Return JSON: {"fit": [one score 0-10 for each film, in the order above], "missing": string}; "missing": if none is 8 or more, what the best ones lack, at most 8 words, else "".`, { gemini: CLEVER, timeout: 9000, budget: Math.max(6000, until + 4000 - Date.now()), temperature: 0 }).catch(() => null);
      clock("checked");
      if (!c) return json({ busy: true, steps });   // nothing unchecked goes on screen
      const raw = c.out?.fit, num = (v: any): number => Number(v && typeof v === "object" ? v.score ?? v.fit ?? Object.values(v).find((x) => typeof x === "number") : v);
      if (!picks.some((_, i) => Number.isFinite(num(raw?.[i])))) return json({ busy: true, steps });
      const fit = (i: number) => num(raw?.[i]) || 0, good = picks.filter((_, i) => fit(i) >= 7);
      steps.push(picks.map((r, i) => `${r.title} ${fit(i)}`).join(", "));
      if (!good.length) short = str(c.out?.missing, 80) || "all of what they asked for";
      picks = good.length ? good : picks.filter((_, i) => fit(i) >= 5);
    }
    return json({ say: str(out.say, 600), picks: picks.slice(0, 6), short: short || undefined, parts, steps });
  }
  return json({ busy: true, steps });
}

// ---------- the Sorter's second opinion ----------
async function sort(b: any): Promise<Response> {
  const text = str(b.text, 300), q = str(b.question, 200), opts = strs(b.options, 8, 80);
  const p = `Someone is choosing a film with a voice assistant. ${q ? `On their screen: "${q}"${opts.length ? ` (answers: ${opts.join(" / ")})` : ""}.` : "No question is on their screen."} They said: "${text}"
Which ONE of these is it?
- "answer": it answers the question on screen, even loosely, in any language
- "wish": they want something else or more from the film (a mood, genre, era, language, "something newer")
- "ask": they are asking a question and expect a spoken answer (what a word means, about a film, about the app)
- "odd": a request with several parts to weigh, or about particular people, awards, or films mixed together, that needs looking things up
- "skip": they don't know or don't mind
- "back": they want to change their previous answer
- "pick": they want the assistant to stop asking and choose
- "chat": small talk, thinking aloud, or talking to someone else in the room
Return JSON: {"kind": string}`;
  try {
    const r = await askJson(p, { gemini: QUICK, timeout: 2200, budget: 4500, temperature: 0 });
    const kind = String(r.out?.kind ?? "");
    return json(["answer", "wish", "ask", "odd", "skip", "back", "pick", "chat"].includes(kind) ? { kind } : { busy: true });
  } catch { return json({ busy: true }); }
}

export async function brain(b: any): Promise<Response> {
  if (b?.warm) return json({ ok: true });
  if (b?.action === "sort") return await sort(b);
  if (b?.action === "think") return await think(b);
  return json({ error: "unknown action" }, 400);
}
