// Usher's picker (Movie Swipe). The language model reads the person's own words and suggests titles (it knows films by tone
// and plot, not just genre); this function then checks every title is real on TMDB and returns light rows. The app filters
// (limits, watched, already shown) and keeps the shortlist stable. If every model fails, TMDB Discover within the limits.
//
// Models (owner, Dec 13 2026): not the best ones, the ones that get the job done — fast, cheap flash-lite first, a bigger
// flash only as a fallback. Exact ids are found in Google's model list at runtime; a model over its limit is skipped for a bit.
// Secrets: GEMINI_API_KEY (+ optional _2..5), TMDB_TOKEN (all shared with deck), optional USHER_PICK_MODEL to force one.
import { createClient } from "npm:@supabase/supabase-js@2";
import { gfetch, GEMINI_KEYS } from "../_shared/gemini.ts";
import { askJson, type Kind } from "../_shared/ask.ts";
import { readLayers, passLayer, passAll, catalogue, thinnest, type Layer } from "./layers.ts";
export { json };

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200): Response => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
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
const ORDER = [/^gemini-3\.1-flash-lite/, /^gemini-3\.5-flash-lite/, /^gemini-2\.5-flash-lite/, /^gemini-3-flash/, /^gemini-3\.6-flash/, /^gemma-4-31b/];
const STATIC = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-3-flash", "gemini-3.6-flash", "gemma-4-31b-it"];
let modelIds: string[] | null = null, listedAt = 0;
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
// timeout: per model; budget: the whole call gives up after this long (Dec 15 2026: a cut once tried every model for 39 s)
// (Dec 21 2026, owner: "build mechanisms to handle when gemini stops answering too") askJson sorts each failure by kind
// (overloaded, per-minute or daily limit, retired, timeout, blocked, empty, bad JSON...) and handles each its own way;
// it moves through the Gemini models; only when none answers does Usher say it's busy (Groq was taken out on Dec 21).
async function ask(prompt: string, { timeout = 9000, budget = 30000, order = null as string[] | null, temperature = 0.8 } = {}): Promise<{ out: any; model: string }> {
  const ms = await models(), gemini = order ? [...order.filter((m) => ms.includes(m)), ...ms.filter((m) => !order.includes(m))] : ms;
  const r = await askJson(prompt, { gemini, timeout, budget, temperature, simulate: SIMULATE });
  if (r.tries.length > 1) console.log("usher-pick ask:", r.tries.map((t) => `${t.model} ${t.kind}${t.ms ? " " + t.ms + "ms" : ""}`).join(" | "));
  return { out: r.out, model: r.model };
}
// layers are read best by the bigger models; flash-lite first because it has the most calls a day
const LAYER_ORDER = ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.6-flash", "gemini-3.1-flash-lite"];
// tests only: the admin lab sets this to pretend a kind of failure (never set by the app)
let SIMULATE: Record<string, Kind> | undefined;
export function simulate(s?: Record<string, Kind>) { SIMULATE = s; }

const list = (a: unknown, n: number) => (Array.isArray(a) ? a : []).map((x) => String(x).slice(0, 200)).filter(Boolean).slice(0, n);

// ---------- the wall's first fill (Dec 14 2026): what they first say decides which ~100 titles appear ----------
// Same embedding model and settings as the catalogue (deck/extras/labels), so a wish can be compared with every title's vector.
// (Dec 21 2026, owner: asked for a fast comedy, got romances) the catalogue's vectors are made by the newest embedding
// model (extras/labels/deck pick /embedding-2/ first); this used gemini-embedding-001, a different space, so every search
// by meaning came back close to random (The Hangover's own text scored 0.03 against its stored vector). Same pick as the
// catalogue now, and never a different model as a fallback: a vector from another model finds nothing real.
let embedModel: string | null = null;
async function pickEmbedModel() {
  if (embedModel) return embedModel;
  const ids: string[] = [];
  try {
    const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}`);
    for (const m of (await r.json()).models ?? []) if ((m.supportedGenerationMethods ?? []).includes("embedContent")) ids.push(String(m.name).replace("models/", ""));
  } catch { /* the fallback below */ }
  for (const re of [/embedding-2/, /embedding-1|embedding-001/, /embedding/]) {
    const hit = ids.filter((i) => re.test(i) && !/exp|preview/.test(i))[0] ?? ids.find((i) => re.test(i));
    if (hit) return (embedModel = hit);
  }
  return "gemini-embedding-2";
}
async function embedOne(text: string): Promise<number[] | null> {
  const m = await pickEmbedModel();
  for (let i = 0; i < 2; i++) {
    try {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:embedContent?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ model: `models/${m}`, content: { parts: [{ text }] }, taskType: "SEMANTIC_SIMILARITY", outputDimensionality: 768 }),
      });
      if (!r.ok) continue;
      const v = (await r.json()).embedding?.values;
      if (v?.length) { const n = Math.hypot(...v) || 1; return v.map((x: number) => x / n); }
    } catch { /* try once more */ }
  }
  return null;
}

// ---------- the core need (Dec 21 2026, owner: "find out what this person is talking about, and that is the thing which
// needs to be satisfied"): whatever they say (a genre, a feeling, a story, a reference), the picker works out what every
// title must mainly give them and what would make a title wrong even when it looks close. Every title that joins the wall
// is checked against it (the first fill, more found later, titles named from outside the app), so a round can't drift.
// (Dec 21 2026) the need also carries the layers read from their words: every title must have every one of them
type Need = { need: string; main: string; breaks: string[]; layers?: Layer[]; core?: string };
function cleanLayers(a: any): Layer[] {
  return (Array.isArray(a) ? a : []).slice(0, 6).map((l: any) => ({ says: String(l?.says ?? "").slice(0, 60), checks: (Array.isArray(l?.checks) ? l.checks : []).slice(0, 5)
    .filter((c: any) => c && typeof c === "object" && JSON.stringify(c).length <= 300) })).filter((l) => l.says && l.checks.length);
}
function cleanNeed(n: any): Need | null {
  if (!n || typeof n !== "object" || typeof n.need !== "string" || n.need.length < 8) return null;
  const out: Need = { need: n.need.slice(0, 300), main: String(n.main ?? "").slice(0, 120), breaks: list(n.breaks, 4).map((x) => x.slice(0, 120)) };
  const ls = cleanLayers(n.layers); if (ls.length) { out.layers = ls; if (typeof n.core === "string") out.core = n.core.slice(0, 60); }
  return out;
}
const needText = (n: Need) => `The core need: ${n.need}\nThe ${"title"} must mainly be: ${n.main}\nIt is wrong for this need when: ${n.breaks.join("; ") || "(nothing listed)"}${n.layers?.length ? `\nEvery pick must have ALL of these, each one a must: ${n.layers.map((l) => l.says).join("; ")}${n.core ? ` (what they stress most: ${n.core})` : ""}` : ""}`;
const NEED_ASK = `"need": the core need behind their words: the experience every pick must give them above all, the way a friend who knows films would hear it (not the literal words: what has to be satisfied), one plain sentence.
"main": what each title must mainly be or do (its main pull), a few words.
"breaks": 2 to 4 short things that would make a title wrong for this need even when it looks close (for example a different main pull taking over).`;
/** Which of these rows give the need as their MAIN experience: indexes best fit first, plus a short why for the top few.
 *  Null when no model answered (the caller says so; nothing unchecked is let through). */
// (Dec 21 2026, owner: "build mechanisms to handle when gemini stops answering") a batch no model answered no longer sinks
// the others; its titles count only where fallback says they're already shown to fit (they pass every layer on their saved
// scores and facts). Null only when no batch was answered and nothing passes that way.
async function checkNeed(need: Need, rows: any[], kind: string, more = "", fallback?: (i: number) => boolean): Promise<{ yes: number[]; why: Record<string, string>; partial?: boolean } | null> {
  const parts: number[][] = [];
  for (let k = 0; k < rows.length; k += 40) parts.push(rows.slice(k, k + 40).map((_, i) => k + i));
  const outs = await Promise.all(parts.map(async (idx) => {
    const cp = `${needText(need)}
${more}
For each of these ${kind}, use what you know of it (not only the summary): does watching it give this need as its MAIN experience? Say yes only if it clearly does. No if it gives it only partly, only in places, or if something on the "wrong" list is its main pull. When you don't know it, judge from the summary.
${idx.map((i) => `${i}. ${rows[i].line}`).join("\n")}
Return JSON: {"yes": [numbers of the ones that clearly give it, best fit first], "why": {"<number>": string (max 10 words), for the first 6 in "yes" only}}`;
    try { const r = await ask(cp, { timeout: 15000, budget: 28000 }); return r.out; } catch { return null; }
  }));
  const yes: number[] = [], why: Record<string, string> = {};
  const lost = parts.filter((_, k) => !outs[k]).flat().filter((i) => fallback?.(i));
  if (outs.every((o) => !o) && !lost.length) return null;
  for (const o of outs) {
    if (!o) continue;
    for (const i of (Array.isArray(o.yes) ? o.yes : []).map(Number)) if (rows[i] && !yes.includes(i)) yes.push(i);
    for (const [k, v] of Object.entries(o.why ?? {})) if (rows[Number(k)]) why[k] = String(v).slice(0, 80);
  }
  for (const i of lost) if (!yes.includes(i)) yes.push(i);
  return { yes, why, partial: outs.some((o) => !o) };
}

// run jobs a few at a time (TMDB doesn't like a hundred requests at once)
async function pool<T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await f(items[k]); } }));
  return out;
}

// (Dec 16 2026, owner: "I want something new" kept getting a 1974 film) the plain facts in what they said (how recent,
// how long, which language, genres ruled out) come back as limits the app holds the wall to; mood and story never do
const GENRE_NAMES = {
  movie: "Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, History, Horror, Music, Mystery, Romance, Science Fiction, Thriller, War, Western",
  tv: "Action & Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Kids, Mystery, Reality, Sci-Fi & Fantasy, War & Politics, Western",
};
function limitsAsk(media: string, now: unknown) {
  const y = new Date().getFullYear();
  return `Also read the NOW lines (the CORE ASK too when there are no NOW lines) for plain facts a title must meet, and put them in "limits" (only keys their words clearly set or lift; {} if none):
- "year_from" / "year_to": release years. "new", "newer", "recent", "latest", "too old", "nothing old" mean year_from ${y - 9}, unless they name a year or decade ("90s" = 1990 to 1999). "Old is fine" or "any year" lifts it: null.
- "max_minutes": a length they state ("under 2 hours" = 120). Lifting it: null.
- "only_languages": ISO 639-1 codes when they ask for a language ("Hindi" = ["hi"]; "no subtitles" = ["en","hi"]). Lifting it: [].
- "never_genres": genres they rule out, using only these names: ${GENRE_NAMES[media === "tv" ? "tv" : "movie"]}. "allow_genres": ruled-out genres they take back.
Mood, feel, tone, story and themes are never limits: leave those out. Never rule out a genre the CORE ASK asks for (if they came for a comedy, Comedy is never a never_genre). "Something new" means a recent release, not just one they haven't seen. Never write a key just to set it to null: null only when they lift that limit.
Limits in force now: ${String(now || "none").slice(0, 200)}.
`;
}
function cleanLimits(l: any) {
  const out: Record<string, unknown> = {};
  if (!l || typeof l !== "object") return out;
  for (const k of ["year_from", "year_to", "max_minutes"]) if (k in l) out[k] = l[k] === null ? null : Number.isFinite(Number(l[k])) ? Math.round(Number(l[k])) : undefined;
  if (Array.isArray(l.only_languages)) out.only_languages = l.only_languages.filter((x: unknown) => typeof x === "string" && x.length === 2).slice(0, 5);
  for (const k of ["never_genres", "allow_genres"]) if (Array.isArray(l[k])) out[k] = l[k].filter((x: unknown) => typeof x === "string").slice(0, 6);
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** Everything usher-pick does, for a request body from a signed-in person (index.ts checks who it is). */
export async function pick(b: any): Promise<Response> {
    const media: "movie" | "tv" = b.media_type === "tv" ? "tv" : "movie";
    const kind = media === "movie" ? "films" : "TV series";
    // (Dec 16 2026) the core ask comes first and may be longer than a note; up to 13 lines (the core ask + 12 notes)
    const notes = (Array.isArray(b.notes) ? b.notes : []).map((x: unknown) => { const t = String(x); return t.slice(0, t.startsWith("CORE ASK") ? 820 : 200); }).filter(Boolean).slice(0, 14), shortlist = list(b.shortlist, 4), avoid = list(b.avoid, 150);
    const t = b.taste ?? {};

    // wall, step 1: the closest titles already in the app (by meaning), then the picker keeps the ones that really fit.
    // "specific" is false for a wish with nothing to go on ("anything good"): the app then fills the wall from their taste.
    if (b.wall === "near") {
      // Dec 15 2026 (owner: "people who go through hardships and still try to do the right thing" got his own saved list back):
      // 1) read the wish: what kind it is, and what to look for in film terms (a story wish is about plot and arc, not genre)
      // 2) search by that text, not their raw words; their saved list is ranked the same way, so only saved titles that fit
      //    get in (they come first only because they load at once); 3) judge each title by its plot summary
      const wish = notes.join(". "), agreedIds = list(b.agreed, 400);
      const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const who = b.group ? "A small group in India" : "A person in India";
      const up = `${who} told a film app what ${kind} they want to watch. What they said (the CORE ASK first: what they came for, it always holds; then oldest first, and "NOW" lines matter most, always within the CORE ASK):
${notes.map((n) => "- " + n).join("\n") || "- (nothing)"}
1) "specific": true if they gave anything to go on (a mood, genre, feel, a story or theme, a reference like "like X", era, language, length, something to avoid); false if it's only "anything good", "surprise me", "help us pick" and the like.
2) "only_agreed": true only if they asked to choose from ${b.group ? "their matches (titles they all already said yes to)" : "their own list (titles they already want to watch)"}, like "${b.group ? "pick from our matches" : "something from my list"}".
3) "kind": "story" when the wish is about what happens or what it's about (characters, situations, a theme, a lesson, what it leaves you with); "mood" for a feel or genre; "like" for "like <title>"; "other" otherwise.
4) "look_for": 40 to 80 words describing the ${kind} that fit, in the words a film summary would use: situations, character arcs, themes, tone, the kind of ending. Keep every detail they gave. No titles.
5) the core need, read from all of it (the CORE ASK sets it; later lines only sharpen it):
${NEED_ASK}
Return JSON: {"specific": boolean, "only_agreed": boolean, "kind": string, "look_for": string, "need": string, "main": string, "breaks": [string]}`;
      let specific = !!wish, onlyAg = false, wkind = "other", lookFor = wish, need: Need | null = cleanNeed(b.core_need);
      // b.more (Dec 15 2026, owner: "movies can be added after finding out more info"): the wish was read already; search
      // with it plus what they've said since, leave out what's on the wall, and judge only the new ones
      const more = b.more === true && typeof b.look_for === "string" && b.look_for.length > 10;
      const exclude = new Set(list(b.exclude, 400));
      if (more) { lookFor = `${String(b.look_for).slice(0, 600)} They have since said: ${notes.slice(-5).join("; ")}`.slice(0, 900); wkind = ["story", "mood", "like", "other"].includes(b.kind) ? b.kind : "other"; }
      // (Dec 21 2026) the layers, read from all they've said so far (answers stack, a change of mind wins), alongside the wish
      const layersP = wish ? readLayers(notes, media, (p) => ask(p, { timeout: 10000, budget: 14000, order: LAYER_ORDER, temperature: 0.3 })) : Promise.resolve(null);
      if (wish && !more) {
        try {
          const r = await ask(up, { timeout: 9000, budget: 16000 });
          specific = r.out?.specific !== false; onlyAg = r.out?.only_agreed === true;
          wkind = ["story", "mood", "like", "other"].includes(r.out?.kind) ? r.out.kind : "other";
          if (typeof r.out?.look_for === "string" && r.out.look_for.length > 10) lookFor = r.out.look_for.slice(0, 700);
          need = cleanNeed(r.out) ?? need;
        } catch { return json({ busy: true, ids: [], why: "the picker couldn't read the wish (no model answered)" }); }
      }
      if (!specific) return json({ specific: false, only_agreed: false, kind: wkind, ids: [], model: "read" });
      if (!need) return json({ busy: true, ids: [], why: "no core need" });
      const lr = await layersP;   // null: no model answered, the layers already in force stay
      if (lr) { if (lr.layers.length) { need.layers = lr.layers; need.core = lr.core ?? undefined; } else { delete need.layers; delete need.core; } }
      const ls = need.layers ?? [];
      const v = await embedOne(`${kind}: ${lookFor}`);
      // with layers the catalogue can still be searched by them when search by meaning is down
      if (!v && !ls.length) return json({ busy: true, ids: [], why: "search by meaning unavailable" });
      const q = v ? JSON.stringify(v) : null;
      const [ag, nr] = await Promise.all([
        q && agreedIds.length ? admin.rpc("rank_ids_by_vector", { q, ids: agreedIds, n: onlyAg ? 80 : 40 })
          : agreedIds.length ? admin.from("titles").select("id,title,year,genres,keywords,overview,original_language").in("id", agreedIds.slice(0, 40)) : Promise.resolve({ data: [] }),
        q && !onlyAg ? admin.rpc("label_candidates", { q, media, n: more ? 120 : 80 }) : Promise.resolve({ data: [] }),
      ]);
      if ((ag as any).error) console.error("rank_ids_by_vector", (ag as any).error.message);
      if ((nr as any).error) console.error("label_candidates", (nr as any).error.message);
      // b.small (Dec 15 2026, owner: a smaller wall that loads fast): fewer to read, shorter summaries, so the model answers in seconds
      const small = b.small === true;
      const agreed: any[] = ((ag as any).data ?? []).filter((r: any) => !exclude.has(r.id)).slice(0, more ? (small ? 6 : 10) : small ? 30 : 80), have = new Set(agreed.map((r) => r.id));
      const near: any[] = ((nr as any).data ?? []).filter((r: any) => !have.has(r.id) && !exclude.has(r.id)).slice(0, more ? (small ? 14 : 30) : small ? 30 : 70);
      let rows = [...agreed, ...near], thin: any = null, byId = new Map<string, any>();
      if (ls.length) {
        // every title must pass every layer; titles that do join from the whole catalogue (best known first), not only the
        // ones the search by meaning found
        const cat = await catalogue(media); byId = new Map(cat.map((t) => [t.id, t]));
        rows = rows.filter((r) => { const t = byId.get(r.id); return !t || passAll(t, ls); });
        const inRows = new Set(rows.map((r) => r.id));
        const fit = cat.filter((t) => passAll(t, ls));
        const add = onlyAg ? [] : fit.filter((t) => !inRows.has(t.id) && !exclude.has(t.id)).sort((a, c) => (c.votes ?? 0) - (a.votes ?? 0)).slice(0, more ? (small ? 10 : 20) : small ? 30 : 50);
        if (add.length) {
          const { data } = await admin.from("titles").select("id,title,year,genres,keywords,overview,original_language").in("id", add.map((t) => t.id));
          const by = new Map((data ?? []).map((d: any) => [d.id, d]));
          rows.push(...add.map((t) => by.get(t.id)).filter(Boolean));
        }
        if (fit.length < 8) thin = { fit: fit.length, ...thinnest(cat, ls) };
      }
      const nA = rows.filter((r) => have.has(r.id)).length;
      const story = wkind === "story";
      const line = (r: any, i: number) => `${i}. ${r.title} (${r.year ?? "?"}; ${(r.genres ?? []).slice(0, 3).join("/")}; ${r.original_language ?? "?"}): ${String(r.overview ?? "").slice(0, small ? (story ? 160 : 100) : story ? 220 : 140)}${r.keywords?.length ? ` [${r.keywords.slice(0, 5).join(", ")}]` : ""}`;
      const out = (fits: number[], why: Record<string, string> = {}) => fits.map((i) => ({ id: rows[i].id, agreed: i < nA, why: why[String(i)] ? String(why[String(i)]).slice(0, 80) : undefined }));
      const meta = { specific: true, only_agreed: onlyAg, kind: wkind, look_for: lookFor, need, thin };
      if (!rows.length) return json({ ...meta, ids: [], model: "none" });
      // shown to fit without a model: every layer passes on the title's saved scores and facts (none left to the story)
      const shown = (i: number) => { const t = byId.get(rows[i]?.id); return !!t && ls.length > 0 && ls.every((l) => passLayer(t, l) === true); };
      const checked = await checkNeed(need, rows.map((r, i) => ({ ...r, line: line(r, i).replace(/^\d+\. /, "") })), kind,
        `What they said, in their words: ${notes.join(" | ").slice(0, 600)}${b.limits ? `\nHard limits: ${String(b.limits).slice(0, 300)}` : ""}`, shown);
      // (Dec 21 2026) no model to check against the need: nothing unchecked goes on the wall; the app says Gemini is busy
      if (!checked) return json({ ...meta, ids: [], busy: true });
      return json({ ...meta, ids: out(checked.yes, checked.why), model: checked.partial ? "need+layers" : "need" });
    }

    // wall, step 2: when the app has too few that fit, fresh titles from outside it, checked on TMDB, with what the questions need
    if (b.wall === "fresh") {
      const need = Math.max(1, Math.min(100, Number(b.need) || 40)), ask_n = Math.min(70, need + 10);
      const fp = `Name ${ask_n} ${kind} that fit what ${b.group ? "a small group in India" : "a person in India"} said they want:
${notes.map((n) => "- " + n).join("\n") || "- (nothing specific)"}
${b.look_for ? `In film terms they want: ${String(b.look_for).slice(0, 700)}\n` : ""}${cleanNeed(b.core_need) ? needText(cleanNeed(b.core_need)!) + "\nName only titles that give this need as their main experience.\n" : ""}${b.limits ? `Hard limits (never break these): ${String(b.limits).slice(0, 300)}\n` : ""}Make them varied: different years, famous ones and lesser-known gems, different lengths. ${b.kind === "story" ? "Their wish is about the STORY: name only titles whose story clearly fits (what the characters go through and what it leaves the viewer with), not just the same genre." : "Match tone and feel, not just genre."} Real titles only, with the original release year.
Do NOT name any of these: ${avoid.join("; ") || "(none)"}
Return JSON: {"picks": [{"title": string, "year": number}]}`;
      let named: any[] = [], model = "";
      try { const r = await ask(fp, { timeout: 22000, budget: 40000 }); model = r.model; named = (Array.isArray(r.out) ? r.out : r.out?.picks ?? []).slice(0, ask_n); } catch (e) { console.error("fresh:", (e as Error).message); }
      const yk = media === "movie" ? "year" : "first_air_date_year";
      let hits: any[] = await pool(named, 10, async (p: any) => {
        try {
          const title = String(p.title ?? ""), year = Number(p.year) || undefined; if (!title) return null;
          const r = await tmdb(`/search/${media}`, { query: title, include_adult: "false", ...(year ? { [yk]: year } : {}) });
          return (r.results ?? []).filter((x: any) => x.poster_path).sort((a: any, c: any) => (c.vote_count ?? 0) - (a.vote_count ?? 0))[0] ?? null;
        } catch { return null; }
      });
      // (Dec 21 2026, owner: round 2 drifted) no model answered: nothing joins. This used to fill the wall with the most-voted
      // titles of any genre, which had nothing to do with what they asked for.
      if (!hits.some(Boolean)) return json({ cands: [], busy: true, model: model || "none" });
      const seen = new Set<number>();
      hits = hits.filter((x) => x && !seen.has(x.id) && (seen.add(x.id), true));
      let cands = (await pool(hits, 10, async (x: any) => {
        try {
          const d = await tmdb(`/${media}/${x.id}`);
          return { id: `${media}:${d.id}`, tmdb_id: d.id, media_type: media, title: d.title ?? d.name, overview: d.overview ?? "",
            year: Number((d.release_date ?? d.first_air_date ?? "").slice(0, 4)) || null, poster_path: d.poster_path,
            rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null, votes: d.vote_count ?? 0, original_language: d.original_language,
            genres: (d.genres ?? []).map((g: any) => g.name), runtime: d.runtime ?? d.episode_run_time?.[0] ?? null, fresh: true,
            ...(media === "movie" ? { collection_name: d.belongs_to_collection?.name ?? null } : {}) };
        } catch { return null; }
      })).filter(Boolean) as any[];
      const nd = cleanNeed(b.core_need);
      if (nd?.layers?.length && cands.length) {   // every layer holds for titles from outside the app too, where the app can tell
        const byId = new Map((await catalogue(media)).map((t) => [t.id, t]));
        cands = cands.filter((c) => passAll({ ...c, ...(byId.get(c.id) ?? {}) }, nd.layers!));
      }
      if (nd && cands.length) {   // named by a model, still checked like every other title
        const checked = await checkNeed(nd, cands.map((c) => ({ line: `${c.title} (${c.year ?? "?"}; ${(c.genres ?? []).slice(0, 3).join("/")}; ${c.original_language ?? "?"}): ${String(c.overview ?? "").slice(0, 160)}` })), kind);
        if (!checked) return json({ cands: [], busy: true, model });
        return json({ cands: checked.yes.map((i) => cands[i]), model, checked: cands.length });
      }
      return json({ cands, model: model || "fallback" });
    }

    // questions written for THIS wish and THIS person (owner, Dec 15 2026: "the ask can be of infinite types; the same
    // questions don't justify Usher"). wall:"traits" runs once while the wall fills: ~12 questions about the titles on it,
    // broad to specific, each title tagged with its answer. wall:"next" runs after an answer, prepared ahead for each possible
    // answer: 3 fresh questions for exactly what would be left, knowing what was already asked and answered. The phone picks
    // the one that splits what's left closest to half. Tags come back as one short string per title (one character per
    // question: the answer's index, or "-" when the story doesn't say), so 100 titles stay small and fast.
    if (b.wall === "traits" || b.wall === "next") {
      const next = b.wall === "next";
      const ts = (Array.isArray(b.titles) ? b.titles : []).slice(0, 100).map((t: any) => ({ id: String(t.id ?? ""), line: String(t.line ?? "").slice(0, 220) })).filter((t: any) => t.id);
      if (ts.length < 6) return json({ questions: [] });
      const n = next ? 3 : Math.max(3, Math.min(12, Number(b.count) || 12));   // b.count: a few first, fast (Dec 15 2026)
      const lookFor = String(b.look_for ?? "").slice(0, 400);
      const answered = list(b.answered, 12);
      const taste = b.taste ?? {};
      const tasteLines = [taste.loved?.length ? `Loved: ${list(taste.loved, 12).join(", ")}` : "", taste.meh?.length ? `Seen, meh (just OK, neither more nor less of these): ${list(taste.meh, 8).join(", ")}` : "", taste.disliked?.length ? `Didn't like or ruled out: ${list(taste.disliked, 8).join(", ")}` : ""].filter(Boolean);
      const qp = `${b.group ? "A small group in India is" : "A person in India is"} choosing ${kind} to watch, and you help them narrow down by asking questions, like a friend who has seen everything.
What they asked for (their own words; the CORE ASK is what they came for and every question must stay within it):
${notes.map((x) => "- " + x).join("\n") || "- (nothing particular)"}
${lookFor ? `What that means in film terms: ${lookFor}\n` : ""}${cleanNeed(b.core_need) ? needText(cleanNeed(b.core_need)!) + "\nEvery title on screen already gives this need; ask about what differs within it.\n" : ""}${tasteLines.length ? `Their taste (from their swipes):\n${tasteLines.map((x) => "- " + x).join("\n")}\n` : ""}${answered.length ? `Already asked and answered (don't ask these again, build on them):\n${answered.map((x) => "- " + x).join("\n")}\n` : ""}
The titles ${next ? "still left" : "on their screen"}:
${ts.map((t: any, i: number) => `${i}. ${t.line}`).join("\n")}

Write ${n} questions that help THIS person pick among THESE titles for THIS wish. Think about what really differs between these stories that would matter to someone who asked for this: for example what the trouble is, how it ends, how heavy or hopeful it gets, one person or a group, real or made up, the setting, the pace, the kind of hero. ${next ? "Go a level deeper than what was already answered." : "Start broad (level 1) and get more specific (level 3)."} Skip anything their taste or earlier answers already settle. Genre, year, length, language or fame only if the wish makes them matter.
Each question: short, warm, spoken style, at most 9 words; 2 or 3 answers of at most 4 words. The answers should split the titles close to half and half (never one answer for almost all of them).
Then tag every title: one character per question, in order: the index of the answer that fits it (0, 1 or 2), or "-" if you can't tell from what you know of the film.
Return JSON: {"questions": [{"q": string, "answers": [string], "level": 1|2|3}], "tags": [string for title 0, string for title 1, ...]}`;
      try {
        const r = await ask(qp, next ? { timeout: 18000, budget: 28000 } : { timeout: 28000, budget: 50000 });
        const qs = (Array.isArray(r.out?.questions) ? r.out.questions : []).slice(0, n)
          .map((q: any) => ({ question: String(q?.q ?? "").slice(0, 90), answers: list(q?.answers, 3).map((a) => a.slice(0, 30)), level: [1, 2, 3].includes(Number(q?.level)) ? Number(q.level) : 2 }))
          .filter((q: any) => q.question && q.answers.length >= 2);
        const tags: any[] = Array.isArray(r.out?.tags) ? r.out.tags : [];
        const at = (i: number, k: number) => { const row = tags[i]; const c = Array.isArray(row) ? row[k] : typeof row === "string" ? row[k] : undefined; const v = Number(c); return Number.isInteger(v) ? v : -1; };
        const questions = qs.map((q: any, k: number) => {
          const t: Record<string, number[]> = {};
          ts.forEach((x: any, i: number) => { const v = at(i, k); if (v >= 0 && v < q.answers.length) t[x.id] = [v]; });
          return { ...q, tags: t, source: next ? "fresh" : "wish" };
        }).filter((q: any) => Object.keys(q.tags).length >= ts.length * 0.6);   // a question the picker couldn't tag isn't worth asking
        return json({ questions, model: r.model });
      } catch (e) { return json({ questions: [], error: (e as Error).message }); }
    }

    // wall:"tag": the questions are already written (for the titles found in the app); tag the fresh titles that joined later
    if (b.wall === "tag") {
      const ts = (Array.isArray(b.titles) ? b.titles : []).slice(0, 100).map((t: any) => ({ id: String(t.id ?? ""), line: String(t.line ?? "").slice(0, 220) })).filter((t: any) => t.id);
      const qs = (Array.isArray(b.questions) ? b.questions : []).slice(0, 14).map((q: any) => ({ q: String(q?.question ?? "").slice(0, 90), answers: list(q?.answers, 3) })).filter((q: any) => q.q && q.answers.length >= 2);
      if (!ts.length || !qs.length) return json({ tags: {} });
      const tp = `For each film below, answer each question by the index of the answer that fits it, or "-" if you can't tell from what you know of the film.
Questions:
${qs.map((q: any, k: number) => `${k}. ${q.q} ${q.answers.map((a: string, j: number) => `[${j}] ${a}`).join(" ")}`).join("\n")}
Films:
${ts.map((t: any, i: number) => `${i}. ${t.line}`).join("\n")}
Return JSON: {"tags": [one string per film, one character per question in order]}`;
      try {
        const r = await ask(tp, { timeout: 16000, budget: 25000 });
        const rows: any[] = Array.isArray(r.out?.tags) ? r.out.tags : [];
        const out: Record<string, string> = {};
        ts.forEach((x: any, i: number) => { const row = rows[i]; if (typeof row === "string" || Array.isArray(row)) out[x.id] = (Array.isArray(row) ? row.join("") : row).slice(0, qs.length); });
        return json({ tags: out, model: r.model });
      } catch (e) { return json({ tags: {}, error: (e as Error).message }); }
    }

    // (older app versions) 2-3 story questions about the titles on the wall, with every title's answers
    if (b.wall === "facets") {
      const ts = (Array.isArray(b.titles) ? b.titles : []).slice(0, 100).map((t: any) => ({ id: String(t.id ?? ""), line: String(t.line ?? "").slice(0, 200) })).filter((t: any) => t.id);
      if (ts.length < 8) return json({ questions: [] });
      const qp = `${b.group ? "A small group in India is" : "A person in India is"} choosing ${kind} to watch. What they said:
${notes.map((n) => "- " + n).join("\n") || "- (nothing)"}
These are the titles on their screen:
${ts.map((t: any, i: number) => `${i}. ${t.line}`).join("\n")}

Write 2 or 3 short, friendly questions that help them choose among THESE titles by their stories: for example where the hardship comes from, a true story or made up, how it ends (uplifting or bittersweet), one person's fight or a group's, how heavy it gets. Not about genre, year, length, language or how famous: the app asks those already.
Each question has 2 or 3 answers of at most 4 words, and the answers should split the titles roughly evenly. Then, for every title, give the index of the answer that fits it for each question (-1 if you can't tell).
Return JSON: {"questions": [{"q": string, "answers": [string]}], "tags": [[one answer index per question] for title 0, for title 1, ...]}`;
      try {
        const r = await ask(qp, { timeout: 15000, budget: 22000 });
        const qs = (Array.isArray(r.out?.questions) ? r.out.questions : []).slice(0, 3)
          .map((q: any) => ({ question: String(q?.q ?? "").slice(0, 80), answers: list(q?.answers, 3).map((a) => a.slice(0, 30)) }))
          .filter((q: any) => q.question && q.answers.length >= 2);
        const tags: any[] = Array.isArray(r.out?.tags) ? r.out.tags : [];
        const questions = qs.map((q: any, k: number) => {
          const t: Record<string, number[]> = {};
          ts.forEach((x: any, i: number) => { const v = Number(Array.isArray(tags[i]) ? tags[i][k] : NaN); if (Number.isInteger(v) && v >= 0 && v < q.answers.length) t[x.id] = [v]; });
          return { ...q, tags: t };
        }).filter((q: any) => Object.keys(q.tags).length >= ts.length * 0.5);   // a question the picker couldn't tag isn't worth asking
        return json({ questions, model: r.model });
      } catch (e) { return json({ questions: [], error: (e as Error).message }); }
    }

    // the funnel (Dec 14 2026): the titles on their screen, numbered; say which still fit what they just said, best first
    if (Array.isArray(b.rank)) {
      const rows = b.rank.slice(0, 120).map((r: any) => `${Number(r.i)}. ${String(r.line ?? "").slice(0, 280)}`);
      const rp = `${b.group ? "A small group in India is" : "A person in India is"} narrowing down ${kind} to watch. These are the titles still on their screen:
${rows.join("\n")}

What they've said (the CORE ASK first: what they came for, it always holds; then oldest first, and "NOW" lines matter most, always within the CORE ASK):
${notes.map((n) => "- " + n).join("\n") || "- (nothing yet)"}

${cleanNeed(b.core_need) ? needText(cleanNeed(b.core_need)!) + "\n" : ""}Which of the titles above fit what they said, especially the NOW lines? A title that doesn't fit the CORE ASK (what they came for)${cleanNeed(b.core_need) ? " or doesn't give the core need as its main experience" : ""} doesn't fit, whatever the NOW lines say. ${b.kind === "story" ? "Their wish is about the STORY: keep a title only if its story clearly fits, not just its genre; when unsure, leave it out." : "Judge tone and feel, not just genre. Leave out the ones that clearly don't fit; when in doubt, keep it."}
${b.soft ? `Also list in "against" only the titles that clearly go AGAINST what they said${cleanNeed(b.core_need) ? " or the core need" : ""} (not ones you're unsure about): they move back, nothing is removed.\n` : ""}${b.read_limits ? limitsAsk(media, b.limits_now) : ""}Return JSON: {"fits": [numbers, best fit first], ${b.soft ? `"against": [numbers], ` : ""}${b.read_limits ? `"limits": {only the keys their words set or lift}, ` : ""}"why": {"<number>": string (max 10 words) for the top 4 only}}`;
      try {
        const r = await ask(rp, { timeout: 18000, budget: 30000 });
        const valid = new Set(b.rank.map((x: any) => Number(x.i)));
        const fits = (Array.isArray(r.out?.fits) ? r.out.fits : []).map(Number).filter((i: number) => valid.has(i));
        const why: Record<string, string> = {};
        for (const [k, v] of Object.entries(r.out?.why ?? {})) if (valid.has(Number(k))) why[k] = String(v).slice(0, 80);
        const against = (Array.isArray(r.out?.against) ? r.out.against : []).map(Number).filter((i: number) => valid.has(i) && !fits.includes(i));
        return json({ fits: [...new Set(fits)], against: [...new Set(against)], why, ...(b.read_limits ? { limits: cleanLimits(r.out?.limits) } : {}), model: r.model });
      } catch (e) { return json({ error: (e as Error).message }, 502); }
    }

    const prompt = `You pick ${kind} for ${b.group ? "a small group in India watching together" : "a person in India"}. Suggest what they asked for in THIS conversation.

What they've said in this conversation (the CORE ASK first: what they came for, it always holds; then oldest first, and "NOW" lines matter most, earlier lines still count unless the NOW lines change them):
${notes.map((n) => "- " + n).join("\n") || "- (nothing specific yet: suggest well-loved, varied picks that suit their taste)"}
${b.limits ? `\nHard limits (never break these): ${String(b.limits).slice(0, 300)}` : ""}
${list(b.people, 4).length ? `\nWho is watching and their standing preferences (soft):\n${list(b.people, 4).map((p) => "- " + p).join("\n")}` : ""}

Their taste from the app (a soft hint only; what they said above wins):
- loved: ${list(t.loved, 15).join("; ") || "(none yet)"}
- want to watch: ${list(t.wants, 15).join("; ") || "(none yet)"}
- seen, meh (just OK; don't lean towards these, don't avoid their kind either): ${list(t.meh, 10).join("; ") || "(none yet)"}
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
}
