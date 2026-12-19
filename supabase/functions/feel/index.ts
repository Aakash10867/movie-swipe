// Movie Swipe "feel" function: how a title feels to sit through (Dec 18 plan, "How it feels"; v2 Dec 19).
// v2 (owner Dec 19, after a test on 49 titles: "Build both"):
//   - Free words. Pass A (the writer) gives each title its own 6 strongest feelings in plain words (Inception: Trippy,
//     Fast-paced...), each with a strength 1-3, an emoji, a family and the closest of the 30 base words; plus 4 map spots.
//     Pass B (a second model) rates each word and says whether it is plain, and places the title on the map on its own.
//     The test showed B says yes to almost every word, so it is used only to drop hard words and clearly wrong ones.
//     On screen: words rated 2+ that pass, most distinctive first (words already common in the catalogue go later),
//     at most 6, never fewer than 3 (base words fill in). Hidden: base levels for Usher's questions and the check films.
//   - v2 axes (Dec 19, owner "Switch the map"): across is pace (Slow to Fast since v3), down is dark (Bright to Dark), separate
//     scales that move together at 0.05 in a test where the first pair (heavy, intense) moved together at 0.77. Plus a
//     hidden funny score (1-9) for Usher. Field names stay heavy / intense in code and data. feel.axes = AXES_V marks a title
//     on the current axes; older ones are moved by remapRound (spots and funny only, the words stay). v3 changed only the
//     across scale, so a v2 title keeps its Bright-Dark side and gets a new Slow-Fast side.
//   - The map learns from side-by-side calls ("which is darker? which is faster?"): each scored title is compared
//     with 3 near titles and 3 random ones, every pair asked twice with A and B swapped (the "more intense" call flipped
//     1 time in 5 in the test, so calls that contradict each other are dropped). Every night all dots are refitted
//     (Bradley-Terry, the title's own placement as the prior): in the test this matched held-out calls 87% / 80% against
//     76% / 75% before. Placing a title next to its neighbours made it worse, so that is not done.
// Saved once in titles.feel, shared by every user and room.
//   now   { title_id }   a tap on Feel for a title with nothing saved: the writer answers at once, the checker follows
//   soon  { ids }        a card sat on top of the deck for 2 s: these join the fast lane, scored within a minute
//   tick  (cron, x-cron) every minute: the fast lane (any time), the first fill (1-7 AM IST, held until the owner's OK) and
//                        the map's side-by-side calls and refit (1-7 AM IST, every 10 minutes while titles need them)
//   admin (x-cron)       {ids} score now; rescore: every older feel back on the fast lane; pairs {calls}; refit; remap {calls}
// Queue: public.feel_queue (waiting -> one -> done, aside after 3 failures). Calls: public.feel_calls (cap + auto pause).
// Settings: server_keys('feel') = { backfill: bool, paused_until }. The first fill stays off until the 20-title check.
import { createClient } from "npm:@supabase/supabase-js@2";
import { gfetch, GEMINI_KEYS, firstGood } from "../_shared/gemini.ts";
import { AXES, AXES_V, CHECKS, FAM_TEXT, FAMILIES, FAMILY_OF, WORDS, type Check } from "./vocab.ts";
import { applySpace, ASK, fitSpace, MOMENTS, NEW, plainOf, SPACE_V, TRAIL_KEYS, trailOf, type Spots, type Weights } from "./space.ts";
import { blendMap, blendSpots, CHECK_MODEL, CHECK_V, readAnswer } from "./second.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const GEMINI = GEMINI_KEYS[0] ?? "";

// pass A (writer) and pass B (checker). Each has stand-ins for when its model is down (3.5 Flash-Lite answered 503 for
// hours on Dec 16, 18 and 19), so a title never waits on one model.
const PASSES: Record<string, string[]> = { A: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemma-4-31b-it"], B: ["gemini-3.5-flash-lite", "gemma-4-31b-it", "gemini-3.1-flash-lite"] };
const FEEL_V = 2;
const BATCH = 5;                // titles per call (plus one check film)
const DAILY_CAP = 950;          // a quarter of the free allowance, in calls per 24 h (taps still go through)
const BACKOFF_MIN = [5, 20, 60];

// ---------- the prompts ----------
type T = { id: string; title: string; year: number | null; media_type: string; genres: string[] | null; runtime: number | null; cert: string | null; keywords: string[] | null; overview: string | null; seasons?: number | null };
const nameOf = (t: { title: string; year: number | null; media_type?: string; kind?: string }) =>
  `${t.title}${t.year ? ` (${t.year})` : ""}, ${t.media_type === "tv" || t.kind === "series" ? "series (Season 1 only)" : "film"}`;
function line(n: number, t: T | Check) {
  if ("any" in t) return `${n}. ${nameOf(t)}`;
  return [`${n}. ${nameOf(t)}`,
    t.genres?.length ? `genres: ${t.genres.join(", ")}` : "", t.runtime ? `${t.runtime} min${t.media_type === "tv" ? " episodes" : ""}` : "",
    t.cert ? `rated ${t.cert}` : "", t.keywords?.length ? `keywords: ${t.keywords.slice(0, 12).join(", ")}` : "",
    t.overview ? `about: ${t.overview.slice(0, 450)}` : ""].filter(Boolean).join(" | ");
}
const MAP_TEXT = `Two map scales, 1 to 9, pinned to reference films (place a title by comparing it with the pins, never by guessing a number). The two are separate: judge each on its own.
- ${AXES.heavy}
- ${AXES.intense}
Give four spots: "start" (how the opening feels), "peak" (the strongest stretch), "end" (how the ending leaves you), "overall". For a series, Season 1 only, from the first episode to how the season leaves you.
Also give "funny", 1 to 9, for the whole watch: ${AXES.funny}`;
const SPOTS = `"start":{"dark":3,"pace":4},"peak":{"dark":6,"pace":7},"end":{"dark":5,"pace":5},"overall":{"dark":4,"pace":5},"funny":3`;
function writePrompt(items: (T | Check)[], common: string[]) {
  return `You describe how films and series FEEL to sit through, for a movie-night app. People pick what to watch from this, so be precise and true.

For each title give its 6 strongest feelings, in the words a sharp film critic would use for THIS title. Rules:
- Precise, specific words that set this title apart from others in its genre. Avoid generic words that would fit most titles of its kind (for a romance: tender, bittersweet, romantic, heartwarming; for a thriller: tense, thrilling). Use one of those only when nothing sharper is true.${common.length ? `\n- Already used a lot in this app, so only when nothing sharper is true: ${common.join(", ")}.` : ""}
- 1 or 2 everyday words a 15-year-old instantly understands. No rare or literary words, no jargon, no plot, no spoilers.
- level: 1 a touch, 2 clearly, 3 very.
- family: the closest of ${FAM_TEXT}.
- base: the closest word from this list, spelled exactly: ${WORDS.join(", ")}.
- emoji: one emoji that fits the word.
- "known": "well" if you know the title itself well, "blurb" if you are going only on the description.

${MAP_TEXT}

Titles:
${items.map((t, i) => line(i + 1, t)).join("\n")}

JSON only: {"titles":[{"n":1,"known":"well","feel":[{"word":"Aching","emoji":"💔","level":3,"family":"sad","base":"Yearning"}],${SPOTS}}]}`;
}
function checkPrompt(items: { t: T; words: string[] }[]) {
  return `You check feeling words written for films and series in a movie-night app. Be strict and honest: people pick what to watch from these.
For each title, rate how true each word is of what it FEELS like to watch: 0 not true, 1 a touch, 2 clearly, 3 very.
Also say for each word whether it is plain: true if a 15-year-old instantly understands it, false if it is rare, literary or vague.
Then place the title on the map yourself.
"known": "well" if you know the title itself well, "blurb" if you are going only on the description.

${MAP_TEXT}

Titles:
${items.map((x, i) => `${line(i + 1, x.t)}\n   words: ${x.words.join(", ")}`).join("\n")}

JSON only: {"titles":[{"n":1,"known":"well","words":[{"word":"Bubbly","level":2,"plain":true}],${SPOTS}}]}`;
}
function pairsPrompt(pairs: [Pick<T, "title" | "year" | "media_type">, Pick<T, "title" | "year" | "media_type">][]) {
  return `For a movie-night app, compare how pairs of films and series FEEL to sit through, for the whole watch.
darker = which leaves you in a darker mood (sad, grim, bleak) rather than a bright, happy one. Colour only, not speed.
faster = which moves at a quicker pace: scenes and story events come faster. Pace only: not which is more tense, scarier or darker.
For each pair answer A, B or same for each. Answer "same" only when they are truly close.

Pairs:
${pairs.map(([a, b], i) => `${i + 1}. A: ${nameOf(a)}   B: ${nameOf(b)}`).join("\n")}

JSON only: {"pairs":[{"n":1,"darker":"A","faster":"same"}]}`;
}
// v2 axes for a title already scored on the first map: only its spots and funny, from the same scales as the writer
function remapPrompt(items: T[]) {
  return `You place films and series on a map of how they FEEL to sit through, for a movie-night app. Be precise and true.

${MAP_TEXT}

Titles:
${items.map((t, i) => line(i + 1, t)).join("\n")}

JSON only: {"titles":[{"n":1,${SPOTS}}]}`;
}

// the feel space (Dec 19 2026, space.ts): all eight scales at three moments of the watch and overall, 1-9, pinned to films,
// for whole titles already on the map. Worded exactly as in the Dec 19 trail test (owner: "Build it").
function spacePrompt(items: T[]) {
  const ex = `{${Object.keys(ASK).map((k) => `"${k}":5`).join(",")}}`;
  return `You place films and series in a feel space for a movie-night app. People pick what to watch from this, so be precise and true. Place a title by comparing it with the pin films on each scale, never by guessing a number.

For every title, rate every scale at three moments of the watch, then for the whole watch. 1 to 9, halves allowed.
- "start": the opening stretch (about the first fifth).
- "peak": the title's strongest stretch, the part that hits hardest (usually the climax). Use this same stretch for every scale, and name it in a few words in "peak_is".
- "end": the final stretch and how it leaves you.
- "overall": the whole watch.
Rate how that stretch itself feels on each scale (for mood: how light or heavy that stretch feels; for romance: how much the love story drives that stretch). A scale can stay the same across the moments when the title does not change on it; only move it when that stretch really is different. For a series, Season 1 only: start = first episode, end = how the season leaves you.
Judge each scale on its own: the scales are separate, so a high score on one says nothing about another.
Scales:
${Object.entries(ASK).map(([k, v]) => `- ${k}: ${v}`).join("\n")}

Titles:
${items.map((t, i) => line(i + 1, t)).join("\n")}

JSON only: {"titles":[{"n":1,"known":"well","peak_is":"a few words","start":${ex},"peak":${ex},"end":${ex},"overall":${ex}}]}  ("known": "well" if you know the title itself, "blurb" if only from the description)`;
}

// ---------- one Gemini call ----------
class Paced extends Error {} // the pacer said no room (or the model is resting): not a failure, try again later
function parseJson(text: string, key = "titles"): any[] {
  const t = text.replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  const pick = (o: any) => Array.isArray(o) ? o : Array.isArray(o?.[key]) ? o[key] : Array.isArray(o?.titles) ? o.titles : Array.isArray(o?.results) ? o.results
    : o && typeof o === "object" && "n" in o ? [o] : o && typeof o === "object" ? (Object.values(o).find(Array.isArray) as any[]) ?? null : null;
  try { const r = pick(JSON.parse(t)); if (r) return r; } catch { /* fall through */ }
  for (const re of [/\{[\s\S]*\}/, /\[[\s\S]*\]/]) { const m = t.match(re); if (m) { try { const r = pick(JSON.parse(m[0])); if (r) return r; } catch { /* next */ } } }
  throw new Error(`bad json: ${t.slice(0, 160).replace(/\s+/g, " ")}`);
}
const noThink = new Set<string>(); // models that refused a thinking level
// one call: the pass's models in order (a model that is down or full is skipped at once by the pacer)
async function call(pass: string, text: string, kind: string, n: number, key = "titles", from?: string[]): Promise<{ model: string; out: any[] }> {
  const models = from ?? PASSES[pass] ?? [pass];
  let paced = 0;
  try {
    const { model, out } = await firstGood(models, async (m, signal) => {
      const gemma = /^gemma/.test(m), think = /^gemini-3/.test(m) && !noThink.has(m);
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
        method: "POST", signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { temperature: 0.2, ...(gemma ? {} : { responseMimeType: "application/json" }), ...(think ? { thinkingConfig: { thinkingLevel: "low" } } : {}) } }),
      });
      if (!r.ok) {
        const body = (await r.text()).slice(0, 300);
        if (r.status === 400 && /thinking/i.test(body) && think) { noThink.add(m); throw new Error("thinking level refused"); }
        if (/paced:/.test(body)) { paced++; throw new Paced(body); }
        throw new Error(`${r.status} ${body}`);
      }
      const d = await r.json();
      return parseJson((d.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join(""), key);
    }, { hedgeMs: n > 1 ? 25000 : 9000, maxMs: 55000 });
    await log(model, true, kind, n);
    return { model, out };
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (paced >= models.length) throw new Paced(msg); // every model was full or resting: try later, not a failure
    await log(models.join("/"), false, kind, n, msg.slice(0, 300));
    throw e;
  }
}
const log = (model: string, ok: boolean, kind: string, n: number, why?: string) =>
  admin.from("feel_calls").insert({ model, ok, kind, n, why: why ?? null }).then(() => {}, () => {});
const nOf = (x: any, i: number) => (Number(x?.n) || i + 1) - 1;

// ---------- cleaning and combining answers ----------
const clamp9 = (x: unknown) => { const v = Number(x); return Number.isFinite(v) ? Math.min(9, Math.max(1, v)) : null; };
type Spot = [number, number]; // [heavy, intense]: since the v2 axes, [dark, energy]
type Spots = { start: Spot; peak: Spot; end: Spot; overall: Spot };
type Word = { word: string; level: number; emoji: string | null; family: string; base: string | null };
type PassA = { known: "well" | "blurb"; spots: Spots; words: Word[]; funny?: number | null; axes?: number };
type PassB = { known: "well" | "blurb"; spots: Spots | null; rate: Record<string, [number, boolean]>; funny?: number | null; axes?: number };
function spotsOf(a: any): Spots | null {
  const spot = (s: any): Spot | null => { const h = clamp9(s?.dark ?? s?.heavy), i = clamp9(s?.pace ?? s?.energy ?? s?.intense); return h == null || i == null ? null : [h, i]; };
  const start = spot(a?.start), peak = spot(a?.peak), end = spot(a?.end);
  const overall = spot(a?.overall) ?? (start && peak && end ? [(start[0] + peak[0] + end[0]) / 3, (start[1] + peak[1] + end[1]) / 3] as Spot : null);
  return start && peak && end && overall ? { start, peak, end, overall } : null;
}
const baseOf = (w: unknown) => WORDS.find((x) => x.toLowerCase() === String(w ?? "").toLowerCase().trim()) ?? null;
// a word as it shows on a tile: 1-2 everyday words, letters only (a hyphen or apostrophe inside is fine), first letter big
function tidyWord(w: unknown): string | null {
  const s = String(w ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 22 || s.split(/[ ]/).length > 2 || !/^\p{L}[\p{L}'’ -]*\p{L}$/u.test(s)) return null;
  return s[0].toUpperCase() + s.slice(1).toLowerCase();
}
const oneEmoji = (e: unknown) => { const s = String(e ?? "").trim(); return s && s.length <= 8 && /\p{Extended_Pictographic}/u.test(s) ? s : null; };
function cleanA(a: any): PassA | null {
  if (!a || typeof a !== "object") return null;
  const spots = spotsOf(a); if (!spots) return null;
  const words: Word[] = [], seen = new Set<string>();
  for (const x of Array.isArray(a.feel) ? a.feel : []) {
    const word = tidyWord(x?.word), level = Math.min(3, Math.round(Number(x?.level)));
    if (!word || !(level >= 1) || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    const base = baseOf(x?.base) ?? baseOf(word);
    const family = String(x?.family ?? "").toLowerCase().trim();
    words.push({ word, level, emoji: oneEmoji(x?.emoji), family: family in FAMILIES ? family : base ? FAMILY_OF[base] : "mind", base });
  }
  return words.length ? { known: a.known === "blurb" ? "blurb" : "well", spots, words, funny: clamp9(a.funny), axes: AXES_V } : null;
}
// a rating as a number, a numeric string or a word ("very", "clearly", "a touch", "not")
function levelOf(v: unknown): number | null {
  if (typeof v === "number" && isFinite(v)) return Math.max(0, Math.min(3, Math.round(v)));
  const s = String(v ?? "").toLowerCase().trim(); if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.max(0, Math.min(3, Math.round(Number(s))));
  if (/very|strong/.test(s)) return 3; if (/clear/.test(s)) return 2; if (/touch|slight|bit|little/.test(s)) return 1; if (/^not|none|false|no$/.test(s)) return 0;
  return null;
}
function cleanB(b: any): PassB | null {
  if (!b || typeof b !== "object") return null;
  const rate: Record<string, [number, boolean]> = {};
  for (const x of Array.isArray(b.words) ? b.words : []) {
    const w = String(x?.word ?? "").toLowerCase().trim(); if (!w) continue;
    const lv = levelOf(x?.level ?? x?.rating ?? x?.score); if (lv == null) continue;
    rate[w] = [lv, x?.plain !== false && x?.plain !== "false"];
  }
  // a checker that calls every word untrue has misread the task: keep its map spots, ignore its ratings
  const vals = Object.values(rate);
  const more = { funny: clamp9(b.funny), axes: AXES_V };
  if (vals.length >= 3 && vals.every((r) => r[0] === 0)) return { known: b.known === "blurb" ? "blurb" : "well", spots: spotsOf(b), rate: {}, ...more };
  return Object.keys(rate).length ? { known: b.known === "blurb" ? "blurb" : "well", spots: spotsOf(b), rate, ...more } : null;
}
const r1 = (x: number) => Math.round(x * 10) / 10;
const avg = (a: Spot, b: Spot): Spot => [r1((a[0] + b[0]) / 2), r1((a[1] + b[1]) / 2)];
// bright dot = 40% strongest moment, 40% ending, 20% overall (Kahneman's peak-end rule)
const dotOf = (p: Spot, e: Spot, o: Spot): Spot => [r1(0.4 * p[0] + 0.4 * e[0] + 0.2 * o[0]), r1(0.4 * p[1] + 0.4 * e[1] + 0.2 * o[1])];
const MIN_TILES = 3, MAX_TILES = 6;
// how many titles already show each word (lower case), to put the most distinctive words first
type Common = { n: number; count: Map<string, number> };
function combine(a: PassA | null, b: PassB | null, common: Common) {
  if (!a) return null;
  const partial = !b;
  const low = b ? a.known === "blurb" && b.known === "blurb" : a.known === "blurb";
  // B only removes: a word it calls not plain, or rates 0-1 (not really true)
  const okB = (w: Word) => { const r = b?.rate[w.word.toLowerCase()]; return !r || (r[0] >= 2 && r[1]); };
  const trueB = (w: Word) => { const r = b?.rate[w.word.toLowerCase()]; return !r || r[0] >= 2; };
  const need = low ? 3 : 2;
  const rare = (w: string) => Math.log((common.n + 2) / ((common.count.get(w.toLowerCase()) ?? 0) + 1));
  let shown = a.words.filter((w) => w.level >= need && okB(w))
    .sort((x, y) => y.level * rare(y.word) - x.level * rare(x.word)).slice(0, MAX_TILES);
  // never fewer than 3: the base words behind the writer's strongest words fill in (base words are always plain)
  if (shown.length < MIN_TILES) {
    const have = new Set(shown.map((w) => w.word.toLowerCase()));
    for (const w of [...a.words].filter((w) => w.base && trueB(w)).sort((x, y) => y.level - x.level)) {
      if (shown.length >= MIN_TILES) break;
      if (have.has(w.base!.toLowerCase())) continue;
      have.add(w.base!.toLowerCase());
      shown.push({ word: w.base!, level: w.level, emoji: null, family: FAMILY_OF[w.base!], base: w.base });
    }
    for (const w of a.words) { if (shown.length >= MIN_TILES) break; if (!have.has(w.word.toLowerCase()) && okB(w)) { have.add(w.word.toLowerCase()); shown.push(w); } }
    // never an empty card: if the checker turned down nearly everything, the writer's strongest words stand
    for (const w of [...a.words].sort((x, y) => y.level - x.level)) { if (shown.length >= MIN_TILES) break; if (!have.has(w.word.toLowerCase())) { have.add(w.word.toLowerCase()); shown.push(w); } }
  }
  // hidden base levels for Usher and the check films: the strongest true word behind each base word
  const base: Record<string, number> = {};
  for (const w of a.words) if (w.base && trueB(w)) base[w.base] = Math.max(base[w.base] ?? 0, w.level);
  // passes saved before the v2 axes (a queue row half done at the switch) never mix with new ones
  const bOk = !!b?.spots && (b.axes ?? 1) === (a.axes ?? 1);
  const sp = (k: keyof Spots) => bOk ? avg(a.spots[k], b!.spots![k]) : a.spots[k].map(r1) as Spot;
  const start = sp("start"), peak = sp("peak"), end = sp("end"), overall = sp("overall");
  const map = { start, peak, end, dot: dotOf(peak, end, overall) };
  const fs = [a.funny, bOk ? b!.funny : null].filter((x): x is number => x != null);
  return { map, place: map, tiles: shown.map((w) => [w.word, w.level, w.emoji, w.family, w.base]), base,
    ...(fs.length ? { funny: r1(fs.reduce((x, y) => x + y, 0) / fs.length) } : {}), ...((a.axes ?? 1) === AXES_V ? { axes: AXES_V } : {}),
    conf: low ? "blurb" : "well", ...(partial ? { partial: true } : {}) };
}
// the hidden check film rides along with the writer: off means the batch is redone once
function checkOk(c: Check, p: PassA | null) {
  if (!p) return false;
  const lv = (w: string) => Math.max(0, ...p.words.filter((x) => x.base === w).map((x) => x.level));
  if (!c.any.some((w) => lv(w) >= 2)) return false;
  if (c.heavy && (p.spots.end[0] < c.heavy[0] - 1 || p.spots.end[0] > c.heavy[1] + 1)) return false;
  if (c.intense && (p.spots.end[1] < c.intense[0] - 1 || p.spots.end[1] > c.intense[1] + 1)) return false;
  return true;
}
async function commonWords(): Promise<Common> {
  const { data } = await admin.rpc("feel_word_counts");
  const count = new Map<string, number>(Object.entries((data as any)?.words ?? {}).map(([w, n]) => [w, Number(n)]));
  return { n: Number((data as any)?.n ?? 0), count };
}
const topCommon = (c: Common) => [...c.count].filter(([, n]) => n >= Math.max(3, c.n * 0.04)).sort((x, y) => y[1] - x[1]).slice(0, 20)
  .map(([w]) => w[0].toUpperCase() + w.slice(1));

// ---------- the queue ----------
const TCOLS = "id,title,year,media_type,genres,runtime,cert,keywords,overview,seasons,feel";
const nextNight = () => { // the next 1 AM IST (19:30 UTC)
  const d = new Date(); d.setUTCHours(19, 30, 0, 0); if (d.getTime() <= Date.now()) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString();
};
const istHour = () => new Date(Date.now() + 5.5 * 3600_000).getUTCHours();
async function settings() { const { data } = await admin.from("server_keys").select("value").eq("name", "feel").maybeSingle(); return (data?.value ?? {}) as any; }
async function setSettings(v: any) { await admin.from("server_keys").update({ value: v }).eq("name", "feel"); }
async function callsSince(ms: number, kinds?: string[]) {
  let q = admin.from("feel_calls").select("ok").gte("at", new Date(Date.now() - ms).toISOString());
  if (kinds) q = q.in("kind", kinds);
  const { data } = await q; return data ?? [];
}

async function countSince(ms: number) {
  const { count } = await admin.from("feel_calls").select("id", { count: "exact", head: true }).gte("at", new Date(Date.now() - ms).toISOString());
  return count ?? 0;
}
async function save(id: string, feel: any) {
  await admin.from("titles").update({ feel: { v: FEEL_V, ...feel }, feel_at: new Date().toISOString(), feel_v: FEEL_V }).eq("id", id);
}

// One batch: the writer for titles that lack it (with a hidden check film), then the checker for titles that have the
// writer's words but no check yet. Returns how many titles finished.
async function runBatch(rows: any[], kind: string, withCheck = true): Promise<number> {
  const ids = rows.map((r) => r.title_id);
  const { data: ts } = await admin.from("titles").select(TCOLS).in("id", ids);
  const byId = new Map((ts ?? []).map((t: any) => [t.id, t]));
  const passes = new Map<string, Record<string, any>>(rows.map((r) => [r.title_id, { ...(r.passes ?? {}) }]));
  const failed = new Set<string>(); let paced = false;
  const common = await commonWords();
  const needA = rows.filter((r) => byId.has(r.title_id) && !passes.get(r.title_id)!.A).map((r) => byId.get(r.title_id) as T);
  if (needA.length) for (let attempt = 0; attempt < 2; attempt++) {
    const check = withCheck ? CHECKS[Math.floor(Math.random() * CHECKS.length)] : null;
    const items: (T | Check)[] = [...needA];
    const at = check ? Math.floor(Math.random() * (items.length + 1)) : -1;
    if (check) items.splice(at, 0, check);
    let out: any[];
    try { out = (await call("A", writePrompt(items, topCommon(common)), kind, items.length)).out; }
    catch (e) { if (e instanceof Paced) { paced = true; break; } if (attempt === 1) needA.forEach((t) => failed.add(t.id)); continue; }
    const byN = new Map(out.map((x, i) => [nOf(x, i), x]));
    if (check && !checkOk(check, cleanA(byN.get(at)))) { console.log(`feel: check film ${check.title} came back off`); if (attempt === 1) needA.forEach((t) => failed.add(t.id)); continue; }
    items.forEach((t, i) => {
      if (i === at) return;
      const p = cleanA(byN.get(i));
      if (p) passes.get((t as T).id)!.A = p; else if (attempt === 1) failed.add((t as T).id);
    });
    break;
  }
  const needB = rows.filter((r) => byId.has(r.title_id) && passes.get(r.title_id)!.A && !passes.get(r.title_id)!.B)
    .map((r) => ({ t: byId.get(r.title_id) as T, words: (passes.get(r.title_id)!.A as PassA).words.map((w) => w.word) }));
  if (needB.length && !paced) {
    try {
      const { out } = await call("B", checkPrompt(needB), kind, needB.length);
      out.forEach((x, i) => { const it = needB[nOf(x, i)]; const p = cleanB(x); if (it && p) passes.get(it.t.id)!.B = p; });
    } catch (e) { if (e instanceof Paced) paced = true; else needB.forEach((x) => failed.add(x.t.id)); }
  }
  let done = 0;
  const now = Date.now();
  for (const r of rows) {
    const id = r.title_id, got = passes.get(id)!, A = got.A ?? null, B = got.B ?? null;
    if (!byId.has(id)) { await admin.from("feel_queue").delete().eq("title_id", id); continue; }
    if (A && B) {
      await save(id, combine(A, B, common));
      await admin.from("feel_queue").update({ state: "done", passes: got, busy_until: null, updated_at: new Date().toISOString() }).eq("title_id", id);
      done++; continue;
    }
    const upd: any = { passes: got, busy_until: null, updated_at: new Date().toISOString() };
    if (A) upd.state = "one";
    if (failed.has(id)) {
      const fails = (r.fails ?? 0) + 1;
      upd.fails = fails;
      if (fails >= 3) { upd.state = "aside"; upd.next_at = nextNight(); }
      else upd.next_at = new Date(now + BACKOFF_MIN[fails - 1] * 60_000).toISOString();
    } else if (paced) upd.next_at = new Date(now + 60_000).toISOString();
    await admin.from("feel_queue").update(upd).eq("title_id", id);
  }
  return done;
}

// ---------- the map learns from side-by-side calls ----------
const PAIR_NEAR = 3, PAIR_RANDOM = 3, PAIRS_PER_CALL = 20, PAIR_CALLS = 6;
type Pt = { id: string; title: string; year: number | null; media_type: string; place: Spots & { dot: Spot }; map: any; feel: any };
async function scoredTitles(): Promise<Pt[]> {
  const out: Pt[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await admin.from("titles").select("id,title,year,media_type,feel").eq("feel_v", FEEL_V).range(from, from + 999);
    for (const t of data ?? []) if (t.feel?.place?.dot && t.feel.axes === AXES_V) out.push({ ...t, place: t.feel.place, map: t.feel.map } as Pt);
    if ((data ?? []).length < 1000) break;
  }
  return out;
}
async function allPairs() {
  const out: { a: string; b: string; heavy: string; intense: string | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await admin.from("feel_pairs").select("a,b,heavy,intense").order("id").range(from, from + 999);
    out.push(...(data ?? []) as any);
    if ((data ?? []).length < 1000) break;
  }
  return out;
}
// one round: titles with fewer than 6 partners get compared with 3 near titles and 3 random ones; each pair asked twice,
// the second time with A and B swapped and on another model where one is free. Answers are stored as a/b/s for (a, b), a < b.
async function pairRound(maxCalls = PAIR_CALLS): Promise<number> {
  const ts = await scoredTitles(); if (ts.length < 4) return 0;
  const have = await allPairs();
  const key = (x: string, y: string) => x < y ? `${x}|${y}` : `${y}|${x}`;
  const live = have.filter((p) => p.intense != null); // pace answers from before v3 were cleared: those pairs are asked again
  const done = new Set(live.map((p) => key(p.a, p.b)));
  const partners = new Map<string, number>(); for (const p of live) { partners.set(p.a, (partners.get(p.a) ?? 0) + 1); partners.set(p.b, (partners.get(p.b) ?? 0) + 1); }
  const want = new Map<string, [Pt, Pt]>(), cap = (maxCalls / 2) * PAIRS_PER_CALL;
  const d = (x: Pt, y: Pt) => Math.hypot(x.place.dot[0] - y.place.dot[0], x.place.dot[1] - y.place.dot[1]);
  for (const t of ts.filter((t) => (partners.get(t.id) ?? 0) < 2 * (PAIR_NEAR + PAIR_RANDOM))) {
    if (want.size >= cap) break;
    const others = ts.filter((o) => o.id !== t.id && !done.has(key(t.id, o.id)));
    const near = [...others].sort((x, y) => d(t, x) - d(t, y)).slice(0, PAIR_NEAR);
    const rest = others.filter((o) => !near.includes(o)).sort(() => Math.random() - 0.5).slice(0, PAIR_RANDOM);
    for (const o of [...near, ...rest]) { const k = key(t.id, o.id); if (!want.has(k) && want.size < cap) want.set(k, t.id < o.id ? [t, o] : [o, t]); }
  }
  const list = [...want.values()];
  let saved = 0;
  for (let i = 0; i < list.length; i += PAIRS_PER_CALL) {
    const chunk = list.slice(i, i + PAIRS_PER_CALL);
    for (const flip of [false, true]) {
      const asked = chunk.map(([x, y]) => flip ? [y, x] : [x, y]) as [Pt, Pt][];
      let out: any[], model: string;
      try { ({ model, out } = await call("pairs", pairsPrompt(asked), "pairs", asked.length, "pairs", flip ? PASSES.B : PASSES.A)); }
      catch (e) { if (e instanceof Paced) return saved; continue; }
      const norm = (v: unknown) => { const s = String(v ?? "").trim().toLowerCase(); const c = s === "a" ? "a" : s === "b" ? "b" : s.startsWith("same") ? "s" : null; return c && flip && c !== "s" ? (c === "a" ? "b" : "a") : c; };
      const rows = out.map((x, j) => { const p = chunk[nOf(x, j)]; const h = norm(x?.darker ?? x?.heavy), n = norm(x?.faster ?? x?.intense); return p && h && n ? { a: p[0].id, b: p[1].id, heavy: h, intense: n, ask: flip ? 2 : 1, model } : null; }).filter(Boolean);
      if (rows.length) { const { error } = await admin.from("feel_pairs").insert(rows as any[]); if (!error) saved += rows.length; }
    }
  }
  return saved;
}
// Bradley-Terry on each scale with the title's own placement as the prior: a title moves only as far as its side-by-side
// calls push it. Two asks of the same pair that contradict each other (A once, B once) are dropped for that scale.
async function refit(): Promise<number> {
  const ts = await scoredTitles(); if (ts.length < 4) return 0;
  const idx = new Map(ts.map((t, i) => [t.id, i]));
  const obs: [number, number, number][][] = [[], []]; // per scale: [i, j, 1 a heavier | 0 b | .5 same]
  const grouped = new Map<string, { a: number; b: number; ans: string[][] }>();
  for (const p of await allPairs()) {
    const i = idx.get(p.a), j = idx.get(p.b); if (i == null || j == null) continue;
    const k = `${p.a}|${p.b}`, g = grouped.get(k) ?? { a: i, b: j, ans: [[], []] };
    g.ans[0].push(p.heavy); if (p.intense != null) g.ans[1].push(p.intense); grouped.set(k, g);
  }
  for (const g of grouped.values()) for (const ax of [0, 1]) {
    const ans = g.ans[ax]; if (ans.includes("a") && ans.includes("b")) continue;
    for (const v of ans) obs[ax].push([g.a, g.b, v === "a" ? 1 : v === "b" ? 0 : 0.5]);
  }
  const fit = (ax: number) => {
    const s0 = ts.map((t) => (t.place.dot[ax] - 5) / 1.2), s = [...s0];
    for (let it = 0; it < 400; it++) {
      const g = new Array(s.length).fill(0);
      for (const [i, j, y] of obs[ax]) { const p = 1 / (1 + Math.exp(-(s[i] - s[j]))); g[i] += y - p; g[j] -= y - p; }
      for (let i = 0; i < s.length; i++) s[i] += 0.1 * g[i] - 0.05 * (s[i] - s0[i]);
    }
    return s;
  };
  const H = fit(0), I = fit(1);
  const c9 = (v: number) => r1(Math.min(9, Math.max(1, v)));
  const rows: { id: string; map: any }[] = [];
  ts.forEach((t, k) => {
    const dot: Spot = [c9(5 + 1.2 * H[k]), c9(5 + 1.2 * I[k])];
    const dh = dot[0] - t.place.dot[0], di = dot[1] - t.place.dot[1];
    const mv = (s: Spot): Spot => [c9(s[0] + dh), c9(s[1] + di)];
    const map = { start: mv(t.place.start), peak: mv(t.place.peak), end: mv(t.place.end), dot };
    const old = t.map?.dot;
    if (!old || Math.abs(old[0] - dot[0]) >= 0.05 || Math.abs(old[1] - dot[1]) >= 0.05) rows.push({ id: t.id, map });
  });
  for (let i = 0; i < rows.length; i += 200) await admin.rpc("feel_set_maps", { rows: rows.slice(i, i + 200) });
  return rows.length;
}

// ---------- the switch to the v2 axes (Dec 19) ----------
// A title scored on the first map keeps its words and gets new spots and a funny score: 16 titles per call, calls side by
// side. Its side-by-side answers were on the old questions, so feel_pairs was emptied at the switch.
const REMAP_N = 16;
async function remapRound(calls = 1): Promise<number> {
  const { data } = await admin.from("titles").select(TCOLS).eq("feel_v", FEEL_V).or(`feel->axes.is.null,feel->>axes.neq.${AXES_V}`).order("id").limit(REMAP_N * calls);
  const ts = (data ?? []) as any[]; if (!ts.length) return 0;
  const chunks: any[][] = []; for (let i = 0; i < ts.length; i += REMAP_N) chunks.push(ts.slice(i, i + REMAP_N));
  let done = 0;
  await Promise.all(chunks.map(async (ch) => {
    let out: any[];
    try { ({ out } = await call("A", remapPrompt(ch as T[]), "remap", ch.length)); } catch { return; }
    const rows: any[] = [];
    out.forEach((x, i) => {
      const t = ch[nOf(x, i)], sp = spotsOf(x); if (!t || !sp) return;
      const r = (s: Spot) => s.map(r1) as Spot;
      const fresh = { start: r(sp.start), peak: r(sp.peak), end: r(sp.end), dot: dotOf(r(sp.peak), r(sp.end), r(sp.overall)) };
      // a v2 title keeps its Bright-Dark side (and what the side-by-side checks taught it); only Slow-Fast is new
      const keepDark = Number(t.feel?.axes) === 2 && t.feel?.place?.dot && t.feel?.map?.dot;
      const mix = (old: any, k: "start" | "peak" | "end" | "dot"): Spot => Array.isArray(old?.[k]) ? [old[k][0], fresh[k][1]] : fresh[k];
      const place = keepDark ? { start: mix(t.feel.place, "start"), peak: mix(t.feel.place, "peak"), end: mix(t.feel.place, "end"), dot: mix(t.feel.place, "dot") } : fresh;
      const map = keepDark ? { start: mix(t.feel.map, "start"), peak: mix(t.feel.map, "peak"), end: mix(t.feel.map, "end"), dot: mix(t.feel.map, "dot") } : fresh;
      const funny = t.feel?.funny ?? clamp9(x?.funny);
      rows.push({ id: t.id, set: { map, place, axes: AXES_V, ...(funny != null ? { funny: r1(funny) } : {}) } });
    });
    if (rows.length) { const { data: n } = await admin.rpc("feel_remap", { rows }); done += Number(n) || 0; }
  }));
  return done;
}

// ---------- the feel space (Dec 19 2026, owner: "we'll build it"; space.ts) ----------
// Titles on the current map get the eight scales at start, peak, end and overall (v2, so every map has a trail), 5 to a
// call (about 650 calls for the catalogue), a few calls an hour at night once the map switch is
// done (from Dec 21 1 AM IST, so the Dec 20 night is left to the map). New titles follow the same way. The formula that
// makes the eight directions independent is fitted on the whole catalogue (server_keys 'feel_space') each morning and
// every title's eight directions (feel.space.z) are written then; a title scored after that gets its z straight away.
// Until 150 titles here are scored, the formula is the one fitted on the 272 Dec 19 test titles (server_keys 'feel_space',
// from: test titles). A tap on Feel scores a title with no feel space on the spot (spaceNow).
const SPACE_N = 5, SPACE_FROM = Date.parse("2026-12-20T19:30:00Z"), SPACE_MIN = 150;
async function spaceWeights(): Promise<Weights | null> {
  const { data } = await admin.from("server_keys").select("value").eq("name", "feel_space").maybeSingle();
  const w = data?.value as Weights | undefined;
  return w?.T?.length === 6 && w.v === SPACE_V ? w : null;
}
// one title's answer: the six trail directions at each moment, the five new overall scales, and (with a formula) its
// eight independent directions and a trail for each map
function spaceFrom(x: any, t: any, w: Weights | null) {
  const spots = {} as Spots;
  for (const m of MOMENTS) {
    const vs = TRAIL_KEYS.map((k) => clamp9(x?.[m]?.[k]));
    if (vs.some((v) => v == null)) return null;
    spots[m] = vs.map((v) => r1(v as number));
  }
  const raw: Record<string, number> = {};
  NEW.forEach((k, j) => { raw[k] = spots.overall[1 + j]; });
  const space: any = { v: SPACE_V, raw, spots };
  const plain = w ? plainOf({ ...t.feel, space }) : null;
  if (w && plain) { space.z = applySpace(w, plain); space.trail = trailOf(w, space.z, spots); }
  return space;
}
// a tap on Feel for a title with no feel space yet (owner, Dec 19: "when one opens feels they call the Gemini and it loads
// like it does now"): one call for that title, saved, answered straight away. Two taps at once share the wait.
const spaceFly = new Map<string, Promise<any>>();
async function spaceNow(id: string) {
  const { data: t } = await admin.from("titles").select(TCOLS).eq("id", id).maybeSingle();
  if (!t?.feel?.map) return null;
  if (t.feel.space?.v === SPACE_V && t.feel.space.trail) return t.feel.space;
  if (!spaceFly.has(id)) spaceFly.set(id, (async () => {
    const w = await spaceWeights(); if (!w) return null;
    // scored at night before a formula existed: only the formula is missing, no call needed
    const had = t.feel.space, plain = had?.v === SPACE_V && had.spots ? plainOf(t.feel) : null;
    if (plain) {
      const z = applySpace(w, plain), space = { ...had, z, trail: trailOf(w, z, had.spots) };
      await admin.rpc("feel_remap", { rows: [{ id, set: { space } }] });
      return space;
    }
    const { out } = await call("A", spacePrompt([t as T]), "space", 1);
    const space = spaceFrom(out.find((x) => nOf(x, 0) === 0) ?? out[0], t, w);
    if (space?.trail) await admin.rpc("feel_remap", { rows: [{ id, set: { space } }] });
    return space?.trail ? space : null;
  })().finally(() => spaceFly.delete(id)));
  return spaceFly.get(id);
}
async function spaceRound(calls = 1): Promise<number> {
  const { data } = await admin.from("titles").select(TCOLS).eq("feel_v", FEEL_V).eq("feel->>axes", String(AXES_V))
    .or(`feel->space.is.null,feel->space->>v.neq.${SPACE_V}`).order("id").limit(SPACE_N * calls);
  const ts = (data ?? []) as any[]; if (!ts.length) return 0;
  const w = await spaceWeights();
  const chunks: any[][] = []; for (let i = 0; i < ts.length; i += SPACE_N) chunks.push(ts.slice(i, i + SPACE_N));
  let done = 0;
  await Promise.all(chunks.map(async (ch) => {
    let out: any[];
    try { ({ out } = await call("A", spacePrompt(ch as T[]), "space", ch.length)); } catch { return; }
    const rows: any[] = [];
    out.forEach((x, i) => {
      const t = ch[nOf(x, i)]; if (!t) return;
      const space = spaceFrom(x, t, w); if (space) rows.push({ id: t.id, set: { space } });
    });
    if (rows.length) { const { data: n } = await admin.rpc("feel_remap", { rows }); done += Number(n) || 0; }
  }));
  return done;
}
// fit the formula on every title with all eight plain values, save it, and write every title's eight directions
async function spaceFit(): Promise<{ n: number; written: number } | null> {
  const got: { id: string; feel: any; plain: number[] }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await admin.from("titles").select("id,feel").eq("feel_v", FEEL_V).not("feel->space", "is", null).range(from, from + 999);
    for (const t of data ?? []) { const plain = plainOf(t.feel); if (plain && Number(t.feel?.axes) === AXES_V) got.push({ id: t.id, feel: t.feel, plain }); }
    if ((data ?? []).length < 1000) break;
  }
  if (got.length < SPACE_MIN) return null;
  const w = { ...fitSpace(got.map((g) => g.plain)), at: new Date().toISOString() };
  await admin.from("server_keys").upsert({ name: "feel_space", value: w }, { onConflict: "name" });
  const rows = got.map((g) => {
    const z = applySpace(w, g.plain), sp = g.feel.space;
    return { id: g.id, set: { space: { ...sp, z, ...(sp?.spots ? { trail: trailOf(w, z, sp.spots) } : {}) } } };
  });
  let written = 0;
  for (let i = 0; i < rows.length; i += 200) { const { data: n } = await admin.rpc("feel_remap", { rows: rows.slice(i, i + 200) }); written += Number(n) || 0; }
  return { n: got.length, written };
}

// ---------- the second AI (Dec 19 2026, owner: wrong curves "can't be left to the user"; second.ts) ----------
// Every title with a feel space gets the same question from Qwen on Groq (free plan, GROQ_API_KEY; never the Gemini
// quota), 2 titles a call, every 15 minutes at any hour (Groq's free 100 calls a day: about 190 titles a day). Its answer counts one part to Gemini's two in all four maps'
// curves. Gemini's own answers stay as space.gem and place_gem, so a title is never mixed twice. When Groq says to wait
// (per-minute or daily limit) the lane rests for as long as it asks.
const GROQ_KEY = (Deno.env.get("GROQ_API_KEY") || "").trim(), CHECK_N = 2;
let groqRest = 0;
async function groqAsk(text: string, n: number): Promise<any[]> {
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST", signal: AbortSignal.timeout(60000), headers: { "Content-Type": "application/json", Authorization: `Bearer ${GROQ_KEY}` },
    body: JSON.stringify({ model: CHECK_MODEL, temperature: 0.2, max_completion_tokens: 1000, messages: [{ role: "user", content: text }], response_format: { type: "json_object" } }),
  });
  // Groq counts the longest possible answer against Qwen's free limit of 1,000 answer tokens a minute, so 2 titles a call
  // (about 570 tokens; 3 were cut short) with the answer capped at 1,000
  if (r.status === 429) {
    const s = Number(r.headers.get("retry-after") || 0), why = (await r.text()).slice(0, 200);
    groqRest = Date.now() + Math.max(30, s || 300) * 1000;
    throw new Error(`groq 429, resting ${Math.max(30, s || 300)} s: ${why}`);
  }
  if (!r.ok) throw new Error(`groq ${r.status} ${(await r.text()).slice(0, 200)}`);
  const d = await r.json();
  try { return parseJson(d.choices?.[0]?.message?.content ?? ""); } catch { return []; } // a title missing from the answer is tried again, 3 times at most
}
async function checkRound(): Promise<number> {
  if (!GROQ_KEY || Date.now() < groqRest) return 0;
  const { data } = await admin.from("titles").select(TCOLS).eq("feel_v", FEEL_V).eq("feel->space->>v", String(SPACE_V))
    .not("feel->space->spots", "is", null).or(`feel->space->chk.is.null,feel->space->chk->>v.neq.${CHECK_V},feel->space->chk->>miss.lt.3`).order("id").limit(CHECK_N);
  const ts = (data ?? []) as any[]; if (!ts.length) return 0;
  let out: any[];
  try { out = await groqAsk(spacePrompt(ts as T[]), ts.length); } catch (e) { console.log("feel check", String((e as Error)?.message ?? e)); return 0; }
  const w = await spaceWeights(), at = new Date().toISOString();
  const rows: any[] = [];
  const seen = new Set<string>();
  out.forEach((x, i) => {
    const t = ts[nOf(x, i)]; if (!t || seen.has(t.id)) return; seen.add(t.id);
    const sp = t.feel.space, gem = sp.gem ?? sp.spots;
    const six = readAnswer(x, TRAIL_KEYS), mp = readAnswer(x, ["mood", "pace"]);
    if (!six || !mp || !gem?.start) { rows.push({ id: t.id, set: { space: { ...sp, chk: { v: CHECK_V, m: CHECK_MODEL, at, miss: (sp.chk?.miss ?? 0) + 1 } } } }); return; }
    const set: any = {};
    const pl = t.feel.place, gp = t.feel.place_gem ?? pl;
    let feel = t.feel;
    if (pl?.dot && gp?.dot) {
      const m = blendMap(gp, pl, t.feel.map?.dot ? t.feel.map : null, mp);
      set.place = m.place; set.map = m.map; set.place_gem = gp;
      feel = { ...feel, place: m.place, map: m.map };
    }
    const mixed = blendSpots(gem, six), xb: any = {};
    for (const mo of MOMENTS) xb[mo] = Object.fromEntries(TRAIL_KEYS.map((k, j) => [k, mixed[mo][j]]));
    const space = spaceFrom(xb, { ...t, feel }, w);
    if (!space) return;
    set.space = { ...space, gem, chk: { v: CHECK_V, m: CHECK_MODEL, at, spots: six, mp } };
    rows.push({ id: t.id, set });
  });
  for (const t of ts) if (!seen.has(t.id)) { const sp = t.feel.space; rows.push({ id: t.id, set: { space: { ...sp, chk: { v: CHECK_V, m: CHECK_MODEL, at, miss: (sp.chk?.miss ?? 0) + 1 } } } }); }
  if (!rows.length) return 0;
  const { data: n } = await admin.rpc("feel_remap", { rows });
  return Number(n) || 0;
}

// auto pause: more than 1 call in 10 failing within 15 minutes stops background work for 30 minutes
async function breaker(cfg: any) {
  if (cfg.paused_until && Date.parse(cfg.paused_until) > Date.now()) return true;
  const recent = await callsSince(15 * 60_000, ["fast", "night", "aside", "pairs", "remap", "space"]);
  const bad = recent.filter((c: any) => !c.ok).length;
  if (recent.length >= 10 && bad / recent.length > 0.1) {
    await setSettings({ ...cfg, paused_until: new Date(Date.now() + 30 * 60_000).toISOString() });
    console.log(`feel: paused 30 min (${bad} of ${recent.length} calls failed)`);
    return true;
  }
  return false;
}

async function tick() {
  const cfg = await settings();
  // the second AI has its own free allowance, so it runs whatever the Gemini cap or pause says
  const checked = new Date().getUTCMinutes() % 15 === 7 ? await checkRound().catch(() => 0) : 0;
  if (await breaker(cfg)) return { paused: true, ...(checked ? { checked } : {}) };
  const today = await countSince(24 * 3600_000);
  if (today >= DAILY_CAP) return { capped: today, ...(checked ? { checked } : {}) };
  const out: Record<string, number> = {};
  if (checked) out.checked = checked;
  const fast = (await admin.rpc("feel_claim", { p_lane: "fast", p_n: BATCH })).data ?? [];
  if (fast.length) out.fast = await runBatch(fast, "fast");
  // titles still on the first map move to the v2 axes, one call a minute at any hour until none are left
  out.remap = await remapRound(1);
  const h = istHour();
  if (cfg.backfill && h >= 1 && h < 7) {
    const aside = (await admin.rpc("feel_claim", { p_lane: "slow", p_n: 1, p_aside: true })).data ?? [];
    if (aside.length) out.aside = await runBatch(aside, "aside");
    else {
      const slow = (await admin.rpc("feel_claim", { p_lane: "slow", p_n: BATCH })).data ?? [];
      if (slow.length) out.night = await runBatch(slow, "night");
    }
  }
  // the map learns at night: every 10 minutes, side-by-side calls for titles that need them, then a refit of every dot
  if (h >= 1 && h < 7 && new Date().getUTCMinutes() % 10 === 0) {
    out.pairs = await pairRound();
    if (out.pairs) out.moved = await refit();
  }
  // the feel space: once the map switch is done, a call every 4 minutes at night and every 30 by day, leaving room under
  // the daily cap for taps and the fast lane; the formula is refitted each morning
  if (Date.now() >= SPACE_FROM && !out.remap && today < DAILY_CAP - 150) {
    const night = h >= 1 && h < 7, m = new Date().getUTCMinutes();
    if (night ? m % 4 === 0 : m % 30 === 0) {
      const { count } = await admin.from("titles").select("id", { count: "exact", head: true }).eq("feel_v", FEEL_V).or(`feel->axes.is.null,feel->>axes.neq.${AXES_V}`);
      if (!count) out.space = await spaceRound(1);
    }
    if (h === 6 && m === 55) { const f = await spaceFit(); if (f) out.fitted = f.n; }
  }
  // tidy the call log
  if (Math.random() < 0.02) await admin.from("feel_calls").delete().lt("at", new Date(Date.now() - 3 * 86400_000).toISOString());
  return out;
}

// a tap on Feel: one call per title even if two people tap it at once. The writer's answer shows at once; the checker
// runs right after it in the background and the saved feel is updated (the next open shows the checked words).
async function now(id: string) {
  const read = async () => (await admin.from("titles").select("feel,feel_v").eq("id", id).maybeSingle()).data ?? null;
  const have = await read();
  if (have?.feel && !have.feel.partial && have.feel_v === FEEL_V) return have.feel;
  if (have?.feel?.partial && have.feel_v === FEEL_V) return have.feel; // the check is on its way
  await admin.from("feel_queue").upsert({ title_id: id }, { onConflict: "title_id", ignoreDuplicates: true });
  const { data: mine } = await admin.from("feel_queue").update({ busy_until: new Date(Date.now() + 60_000).toISOString() })
    .eq("title_id", id).or(`busy_until.is.null,busy_until.lt."${new Date().toISOString()}"`).select("*");
  if (!mine?.length) { // someone else is scoring it: wait for their answer
    for (let i = 0; i < 25; i++) { await new Promise((r) => setTimeout(r, 900)); const f = await read(); if (f?.feel && f.feel_v === FEEL_V) return f.feel; }
    return (await read())?.feel ?? null;
  }
  const row = mine[0];
  const { data: t } = await admin.from("titles").select(TCOLS).eq("id", id).maybeSingle();
  if (!t) return null;
  const got: Record<string, any> = row.state === "done" ? {} : { ...(row.passes ?? {}) };
  const common = await commonWords();
  if (!got.A) {
    try { const { out } = await call("A", writePrompt([t as T], topCommon(common)), "tap", 1); const p = cleanA(out[0]); if (p) got.A = p; } catch { /* nothing to show */ }
  }
  if (!got.A) { await admin.from("feel_queue").update({ busy_until: null }).eq("title_id", id); return null; }
  const first = combine(got.A, got.B ?? null, common)!;
  await save(id, first);
  if (got.B) {
    await admin.from("feel_queue").update({ state: "done", passes: got, busy_until: null }).eq("title_id", id);
    return { v: FEEL_V, ...first };
  }
  await admin.from("feel_queue").update({ state: "one", passes: got }).eq("title_id", id);
  const check = (async () => {
    try {
      const { out } = await call("B", checkPrompt([{ t: t as T, words: (got.A as PassA).words.map((w) => w.word) }]), "tap", 1);
      const p = cleanB(out[0]); if (p) got.B = p;
    } catch { /* the fast lane tries again */ }
    if (got.B) { await save(id, combine(got.A, got.B, common)); await admin.from("feel_queue").update({ state: "done", passes: got, busy_until: null }).eq("title_id", id); }
    else await admin.from("feel_queue").update({ state: "one", lane: "fast", busy_until: null, next_at: new Date(Date.now() + 60_000).toISOString() }).eq("title_id", id);
  })().catch((e) => console.error("feel check", e));
  // @ts-ignore EdgeRuntime is there on Supabase
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(check); else await check;
  return { v: FEEL_V, ...first };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json();
    if (["tick", "admin", "rescore", "pairs", "refit", "remap", "space", "spacefit", "space_one", "check"].includes(body.action)) {
      const { data: sec } = await admin.from("server_keys").select("value").eq("name", "cron").maybeSingle();
      if (!sec?.value?.secret || req.headers.get("x-cron") !== sec.value.secret) return json({ error: "forbidden" }, 403);
      if (body.action === "tick") return json(await tick());
      // rescore: every title with a feel goes back on the fast lane (the old feel shows until the new one is saved)
      if (body.action === "rescore") {
        const { data: ts } = await admin.from("titles").select("id").not("feel", "is", null).neq("feel_v", FEEL_V);
        const ids = (ts ?? []).map((t: any) => t.id);
        for (let i = 0; i < ids.length; i += 200) await admin.from("feel_queue").upsert(ids.slice(i, i + 200).map((title_id: string) =>
          ({ title_id, state: "waiting", lane: "fast", prio: 1, passes: {}, fails: 0, next_at: new Date().toISOString(), busy_until: null })), { onConflict: "title_id" });
        return json({ queued: ids.length });
      }
      if (body.action === "pairs") { const pairs = await pairRound(body.calls ?? PAIR_CALLS); return json({ pairs, moved: await refit() }); }
      if (body.action === "refit") return json({ moved: await refit() });
      if (body.action === "remap") return json({ remapped: await remapRound(Math.min(6, body.calls ?? 3)) });
      if (body.action === "space") return json({ scored: await spaceRound(Math.min(6, body.calls ?? 1)) });
      if (body.action === "space_one") return json({ space: await spaceNow(String(body.title_id ?? "")) });
      if (body.action === "check") { let n = 0; for (let i = 0; i < Math.min(4, body.calls ?? 1); i++) n += await checkRound(); return json({ checked: n, resting: groqRest > Date.now() ? Math.round((groqRest - Date.now()) / 1000) : 0 }); }
      if (body.action === "spacefit") return json(await spaceFit() ?? { error: `fewer than ${SPACE_MIN} titles have all eight` });
      // admin: score these titles now as one batch (the 20-title check)
      const ids = (body.ids ?? []).slice(0, BATCH).map(String);
      await admin.from("feel_queue").upsert(ids.map((title_id: string) => ({ title_id })), { onConflict: "title_id", ignoreDuplicates: true });
      const { data: rows } = await admin.from("feel_queue").select("*").in("title_id", ids);
      return json({ done: await runBatch(rows ?? [], "fast") });
    }
    const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "not signed in" }, 401);
    if (body.action === "now") {
      const feel = await now(String(body.title_id ?? ""));
      return json(feel ? { feel } : { error: "no answer" }, feel ? 200 : 503);
    }
    if (body.action === "space_now") {
      let space = null; try { space = await spaceNow(String(body.title_id ?? "")); } catch (e) { console.error("feel space now", e); }
      return json(space ? { space } : { error: "no answer" }, space ? 200 : 503);
    }
    if (body.action === "soon") {
      const ids = (body.ids ?? []).slice(0, 12).map(String);
      await admin.rpc("feel_soon", { ids });
      // start on them straight away rather than waiting for the minute timer
      const work = (async () => {
        const cfg = await settings(); if (await breaker(cfg)) return;
        if (await countSince(24 * 3600_000) >= DAILY_CAP) return;
        const rows = (await admin.rpc("feel_claim", { p_lane: "fast", p_n: BATCH })).data ?? [];
        if (rows.length) await runBatch(rows, "fast");
      })().catch((e) => console.error("feel soon", e));
      // @ts-ignore EdgeRuntime is there on Supabase
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
      return json({ ok: true });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
