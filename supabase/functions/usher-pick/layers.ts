// Layered asks (Dec 21 2026, owner: "as many layers as we want to, like comedy, in comedy we want romance, in that we want
// fast", and "user will not ask saying explicitly he is giving you layers"). Gemini finds the one-idea pieces in whatever
// they say (casual, Hinglish, a mood, a reference, answers to Usher's questions), marks the one they stress most as the
// core, and turns each piece into checks against what the app already knows of every title: the saved feel scores,
// plain facts (genre, language, year, length) or, when nothing else covers it, the story (left to the core-need check).
// A title must pass every layer. Tested on the real Gemini API on Dec 21: 17 of 19 kinds of everyday ask read right.
// (Dec 21 2026, owner: an Ice Age film but not the first one drifted after round 1) a film series, its part number, the
// latest part, the cast and the director are plain facts too; his words now leave exactly Ice Age parts 2 to 6.
import { createClient } from "npm:@supabase/supabase-js@2";

export type Layer = { says: string; checks: any[] };
const WORDS = "Funny, Witty, Joyful, Cozy, Uplifting, Heartwarming, Romantic, Tender, Steamy, Yearning, Sad, Bittersweet, Heartbreaking, Nostalgic, Bleak, Dark, Tense, Suspenseful, Scary, Eerie, Disturbing, Thrilling, Epic, Wild, Gritty, Dreamy, Mysterious, Thought-provoking, Quirky, Surreal";
const GENRES = {
  movie: "Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, History, Horror, Music, Mystery, Romance, Science Fiction, Thriller, War, Western",
  tv: "Action & Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Kids, Mystery, Reality, Sci-Fi & Fantasy, War & Politics, Western",
};
const LAYER_ASK = (genres: string) => `Every title in the app has these saved scores:
- "funny": how much it makes you laugh, 1 to 9 (Schindler's List 1, Notting Hill 5, The Hangover 9). Half the films are 3 or less; 7 or more is the top tenth.
- "pace": slow to fast, 1 to 9, pace only, tension doesn't count (Lost in Translation 1, Mad Max: Fury Road 9). Middle 5; 6.3 or more is the fastest quarter; 3.9 or less the slowest quarter.
- "dark": bright to dark, 1 to 9 (Paddington 2 1, Grave of the Fireflies 9). Middle 4.2; 6.4 or more is the darkest quarter.
- "ending": how it leaves you, bright to dark, 1 to 9 (1 = leaves you happy, 9 = leaves you crushed).
- "fantasy": real to fantasy, 1 to 9: how much it is built on things that can't exist (superpowers, magic, aliens, monsters, time travel). Manchester by the Sea 1, Jurassic Park 6, Avengers: Endgame 9. About half the titles are 1 or 2; 7 or more is clearly fantasy.
- "complex": simple to complex, 1 to 9: how hard to follow and how much it makes you think (twists, puzzles, big ideas). Superbad 1, Knives Out 5, Tenet 9. Middle 3.5; 5 or more is the most complex quarter.
- "romantic": how much a love story drives it, 1 to 9. Mad Max: Fury Road 1, La La Land 8, Pride & Prejudice 9. Middle 3; 7 or more is a love story.
- "tears": how likely it makes you cry or choke up, 1 to 9. Superbad 1, Toy Story 4, Coco 9. Middle 3; 5.5 or more is the top quarter.
- "scary": fear, dread or horror, 1 to 9. Paddington 2 1, Jurassic Park 4, Hereditary 9. Half are 2 or less; 5 or more is the top tenth.
- "violent": on-screen violence and gore, 1 to 9. Paddington 2 1, Jurassic Park 4, Saving Private Ryan 9. Middle 4; 6 or more is the top quarter.
- "tense": suspense, edge of your seat, 1 to 9. Lost in Translation 1, Knives Out 5, Uncut Gems 9. Middle 5; 7 or more is the top quarter.
- "action": fights, chases, battles, stunts, 1 to 9. Lost in Translation 1, Jurassic Park 6, Mad Max: Fury Road 9. Middle 4; 6.5 or more is the top quarter.
- "true_story": made up to true story, 1 to 9. Knives Out 1, Argo 6, Schindler's List 9. Most titles are 1; 6 or more is based on real events.
- feeling words, each 0 to 3 (3 = strongly): ${WORDS}.
- plain facts: genre (${genres}), original language (ISO 639-1), release year, length in minutes, the film series it belongs to (its collection, like "Ice Age" or "Harry Potter") and its part number in that series, main cast, directors.
Turn what they asked for into layers: each layer is ONE thing every pick must have, and a pick must pass every layer. When their words pack two things into one phrase ("slow-burn thriller" is slow AND a thriller; "hopeful sci-fi" is hopeful AND sci-fi), make them two layers. Keep their order: the first thing they say is the core, later ones narrow it.
For each layer give the checks that measure that one thing; a film passes the layer when ANY of its checks passes, so every check in a layer must mean the same thing (romance: the Romance genre, or the word Romantic at 2+). Prefer a score or word over a genre tag where both exist: genre tags are loose (a film tagged Comedy may not be funny, so "comedy" or "funny" is the funny score, 6.5+). Use levels that mean "clearly has it", not "a bit". Where one of the 1-9 scores measures the thing and a feeling word does too, give both (scary: {"score": "scary", "min": 6} and {"word": "Scary", "min": 2}; superhero or magic worlds: {"score": "fantasy", "min": 7}); "nothing violent" is {"score": "violent", "max": 3}. Prefer a plain fact where it covers the thing (a language they name is only that language: Hindi = ["hi"]; "Indian" or "set in India" = hi, ta, te, ml, kn, bn, mr). Use a story check only for what nothing else covers (a setting, a kind of hero, a theme, an actor or director). A "not X" piece uses max or not_genre ("not sad": {"word": "Sad", "max": 1}; "anything but horror": {"not_genre": "Horror"}); never a min of 0. "A little X" or "not too X" is one check with both a min and a max on the same thing ({"word": "Scary", "min": 1, "max": 2}). Never offer different things as alternatives in one layer ("chill" is not "slow OR bright": pick the one check that means it). Bollywood = Hindi only (["hi"]). A film series or franchise they name ("an Ice Age movie", "a Harry Potter film") is a collection check, not a story check; "not the first one" is a part check in its own layer ({"part_min": 2}); "the latest one" is {"latest": true}; an actor is a cast check and a director a director check, by full name.
Check shapes: {"score": "funny"|"pace"|"dark"|"ending"|"fantasy"|"complex"|"romantic"|"tears"|"scary"|"violent"|"tense"|"action"|"true_story", "min": number?, "max": number?} | {"word": one of the feeling words, "min": 1-3} | {"word": a feeling word, "max": 0-1} | {"word": a feeling word, "min": 1, "max": 2} | {"not_genre": one genre name} | {"genre": one genre name} | {"lang": ["xx"]} | {"year_from": number?, "year_to": number?} | {"max_minutes": number} | {"collection": "series name"} | {"part_min": number} | {"part_max": number} | {"latest": true} | {"cast": "full name"} | {"director": "full name"} | {"story": "what the story must have"}`;

const SPLIT = (() => { const SPLIT_RULES = `Each piece is ONE idea about the film that every pick must have (split packed phrases: "fast romantic comedy" is fast + romance + comedy). People talk casually, in English, Hindi or Hinglish, and never list what they want: find every must in what they say. A reference ("like Hera Pheri") becomes the pieces that make that film what it is, plus anything they change ("but newer"). A mood ("long day, want to laugh") becomes what the film must do for them. Leave out what isn't about the film itself: who they watch with, the occasion as such, small talk. A person's first name is someone they watch with, never an actor, unless they plainly mean a film person ("a Shah Rukh film", "starring", "by Nolan"); an occasion counts only for what it asks of the film ("date night": romantic; "with my parents": nothing embarrassing). Keep a "not X" as its own piece in their words ("not horror", "not sad"); never swap it for what you guess they want instead. "X but not too X" is one piece: "a little X" (a limit on both sides); "kinda X" or "a bit of X" is just X, wanted but not the main thing. Never two pieces for the same thing ("comedy" and "funny" are one piece). A film series or franchise they name is one piece in their words ("Ice Age films"), and a part they rule in or out is its own piece ("not the first one", "the latest one"); the reasons they give for ruling one out ("too old", "too slow", "I might not like its humour") are not pieces of their own: they only explain why that one is out. A reference always keeps where the film comes from: when they name a film, its original language is a piece unless they say otherwise ("like Hera Pheri" keeps "Hindi"; "like Zindagi Na Milegi Dobara" keeps "Hindi"; "like Superbad" keeps nothing, English is the default). If nothing in what they said is about the film yet, or it is only vague praise ("something good", "anything good"), return no pieces rather than guessing; "anything but X" is not vague, it is "not X". Fix typos. When they change their mind, the newer word wins and the old piece goes. "core": the index of the piece they care about most: what the film must mainly be, which is not always their first word ("romantic, but it has to be really funny": funny is the must they stress).`; return SPLIT_RULES; })();

/** The pieces in what they said (all of it, oldest first; later lines add to or change earlier ones) and their checks. */
export async function readLayers(notes: string[], media: "movie" | "tv", ask: (p: string) => Promise<{ out: any }>): Promise<{ layers: Layer[]; core: string | null } | null> {
  const kind = media === "tv" ? "series" : "film";
  try {
    const sp = (await ask(`Someone told a ${kind} app what they want tonight. What they said, oldest first (later lines are answers to the app's questions or changes of mind; the newest wins):
${notes.map((n) => "- " + n.replace(/^CORE ASK[^:]*:\s*/, "")).join("\n")}
Split all of it into pieces.
${SPLIT.replaceAll("the film", `the ${kind}`)}
Return JSON: {"pieces": [short strings, at most 4 words each], "core": number}`)).out;
    const pieces: string[] = (Array.isArray(sp?.pieces) ? sp.pieces : []).map((x: unknown) => String(x).slice(0, 60)).filter(Boolean).slice(0, 6);
    if (!pieces.length) return { layers: [], core: null };
    const mp = (await ask(`A ${kind} app checks each piece of what someone asked for against what it knows about every title.
${LAYER_ASK(GENRES[media])}
The pieces, each one idea (do not merge or split them now):
${pieces.map((p, i) => `${i}. ${p}`).join("\n")}
Return JSON: {"layers": [{"says": the piece, "checks": [check, ...]} one per piece, same order]}`)).out;
    const layers: Layer[] = (Array.isArray(mp?.layers) ? mp.layers : []).slice(0, 6)
      .map((l: any) => ({ says: String(l?.says ?? "").slice(0, 60), checks: (Array.isArray(l?.checks) ? l.checks : []).slice(0, 5) }))
      .filter((l: Layer) => l.says && l.checks.length);
    const ci = Number(sp?.core);
    return { layers, core: Number.isInteger(ci) && pieces[ci] ? pieces[ci] : pieces[0] };
  } catch { return null; }   // no model answered: the core-need check still runs, as before layers
}

// a check: true / false from what the app knows, or null when it can't say (a story check, or a score the title lacks)
function passCheck(t: any, c: any): boolean | null {
  if (!c || typeof c !== "object") return null;
  if (c.story) return null;
  if (c.genre) return Array.isArray(t.genres) ? t.genres.includes(c.genre) : null;
  if (c.not_genre) return Array.isArray(t.genres) ? !t.genres.includes(c.not_genre) : null;
  if (c.lang) return t.original_language ? (Array.isArray(c.lang) ? c.lang : [c.lang]).includes(t.original_language) : null;
  if (c.max_minutes) return t.runtime ? t.runtime <= Number(c.max_minutes) : null;
  if (c.year_from || c.year_to) return t.year ? (!c.year_from || t.year >= c.year_from) && (!c.year_to || t.year <= c.year_to) : null;
  if (c.collection) {
    if (t.collection_name === undefined) return null;   // not known for this title (one from outside the app with no details)
    const n = (x: string) => String(x).toLowerCase().replace(/\bcollection\b|\bfilms?\b|\bmovies?\b|\bseries\b|\bfranchise\b|[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
    const want = n(c.collection), has = t.collection_name ? n(t.collection_name) : "";
    return !!has && !!want && (has.includes(want) || want.includes(has));
  }
  if (c.part_min != null || c.part_max != null) {
    if (!t.collection_part) return t.collection_name === null ? false : null;
    return (c.part_min == null || t.collection_part >= Number(c.part_min)) && (c.part_max == null || t.collection_part <= Number(c.part_max));
  }
  if (c.latest) return t.collection_latest === undefined ? null : !!t.collection_latest;
  if (c.cast || c.director) {
    const list = c.cast ? t.cast_names : t.directors;
    if (!Array.isArray(list)) return null;
    const who = String(c.cast ?? c.director).toLowerCase();
    return list.some((x: string) => { const y = String(x).toLowerCase(); return y === who || y.includes(who) || who.includes(y) && y.split(" ").length > 1; });
  }
  if (c.word) {
    if (!t.base) return null;
    const v = Number(t.base[c.word]) || 0, lo = c.min != null ? Number(c.min) : c.max != null ? 0 : 2;
    return v >= lo && (c.max == null || v <= Number(c.max));
  }
  const v = scoreOf(t, c.score);
  if (v === undefined) return undefined as any;   // a v3 score this title doesn't have yet: let the layer's other checks decide
  if (v == null || !Number.isFinite(v)) return null;
  return (c.min == null || v >= Number(c.min)) && (c.max == null || v <= Number(c.max));
}
// the feel space v3 (Dec 23 2026): eight plain directions on 1-9 (spots.overall, in this order) and five extras for the
// whole watch. Dark, pace and funny read it first and fall back to the older map dot and funny score while the catalogue
// is re-scored; the others are only known once a title is on v3 (null until then: the layer can't fail on them).
const DIRS3 = ["dark", "fantasy", "pace", "complex", "funny", "romance", "tears", "scary"];
const EXTRA3: Record<string, string> = { violent: "violent", tense: "tense", sad: "sad", action: "action", true_story: "true" };
const SCORE3: Record<string, string> = { romantic: "romance" };
function scoreOf(t: any, score: string): number | null | undefined {
  const sp = Number(t.space?.v) === 3 ? t.space : null;
  const key = SCORE3[score] ?? score, j = DIRS3.indexOf(key);
  const v3 = sp ? (j >= 0 ? sp.spots?.overall?.[j] : EXTRA3[score] ? sp.extra?.[EXTRA3[score]] : undefined) : undefined;
  if (v3 != null && Number.isFinite(Number(v3))) return Number(v3);
  const has = ["funny", "pace", "dark", "ending"].includes(score);
  if (!has) return sp ? null : undefined;
  const old = score === "funny" ? t.funny : score === "pace" ? t.map?.dot?.[1] : score === "dark" ? t.map?.dot?.[0] : t.map?.end?.[0];
  return old == null || !Number.isFinite(Number(old)) ? null : Number(old);
}
/** A layer passes when any of its checks does. A story check decides only when nothing else measures the layer, and a
 *  genre tag only when no score or word does (tags are loose: a film tagged Comedy may not be funny). */
export function passLayer(t: any, l: Layer): boolean | null {
  let cs = l.checks.some((c: any) => !c?.story) ? l.checks.filter((c: any) => !c?.story) : l.checks;
  if (cs.some((c: any) => c?.score || c?.word)) cs = cs.filter((c: any) => !c?.genre);
  let rs = cs.map((c: any) => passCheck(t, c));
  // scores from the v3 feel space that this title doesn't have yet: decided by the layer's other checks when it has some
  if (rs.some((r) => r !== undefined)) rs = rs.filter((r) => r !== undefined); else rs = rs.map(() => null);
  if (rs.some((r) => r === true)) return true;
  if (rs.some((r) => r === null)) return null;
  return false;
}
export const passAll = (t: any, ls: Layer[]) => ls.every((l) => passLayer(t, l) !== false);

// every title with feel scores, kept for 30 minutes per worker (paged: more than 1,000 rows)
const CAT: Record<string, { at: number; rows: any[] }> = {};
export async function catalogue(media: "movie" | "tv"): Promise<any[]> {
  const c = CAT[media];
  if (c && Date.now() - c.at < 30 * 60e3) return c.rows;
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const all: any[] = [];
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error } = await admin.from("titles").select("id,votes,year,runtime,genres,original_language,collection_name,collection_part,cast_names,directors,map:feel->map,funny:feel->funny,base:feel->base,space:feel->space")
      .eq("media_type", media).not("feel", "is", null).not("poster_path", "is", null).order("id").range(from, from + 999);
    if (error) { console.error("layers catalogue", error.message); break; }
    all.push(...(data ?? [])); if ((data ?? []).length < 1000) break;
  }
  // film series are known for films only: for series, a franchise piece is left to the story check
  if (media === "tv") for (const t of all) { delete t.collection_name; delete t.collection_part; }
  // the newest part of each film series the app has, for "the latest one"
  const last = new Map<string, number>();
  for (const t of all) if (t.collection_name && t.collection_part) last.set(t.collection_name, Math.max(last.get(t.collection_name) ?? 0, t.collection_part));
  for (const t of all) t.collection_latest = !!t.collection_name && t.collection_part === last.get(t.collection_name);
  CAT[media] = { at: Date.now(), rows: all };
  return all;
}
/** When few pass: the layer that, lifted alone, would bring back the most titles. */
export function thinnest(rows: any[], ls: Layer[]) {
  if (ls.length < 2) return null;
  return ls.map((l) => ({ says: l.says, would_add: rows.filter((t) => passLayer(t, l) === false && ls.every((o) => o === l || passLayer(t, o) !== false)).length }))
    .sort((a, c) => c.would_add - a.would_add)[0];
}
