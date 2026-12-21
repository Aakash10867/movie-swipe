// Lab (Dec 21 2026, not live): layered asks from everyday words, run through askJson so the same test shows how each
// kind of failure is handled. b.simulate pretends a kind of failure for a model family (e.g. {"gemini":"overloaded"}).
import { createClient } from "npm:@supabase/supabase-js@2";
import { askJson, GROQ_BACKUP } from "../supabase/functions/_shared/ask.ts";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const SMART = ["gemini-3-flash-preview", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const FAST = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3-flash-preview"];
const JUDGE = ["gemini-3.5-flash-lite"];
const WORDS = "Funny, Witty, Joyful, Cozy, Uplifting, Heartwarming, Romantic, Tender, Steamy, Yearning, Sad, Bittersweet, Heartbreaking, Nostalgic, Bleak, Dark, Tense, Suspenseful, Scary, Eerie, Disturbing, Thrilling, Epic, Wild, Gritty, Dreamy, Mysterious, Thought-provoking, Quirky, Surreal";
const GENRES = "Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, History, Horror, Music, Mystery, Romance, Science Fiction, Thriller, War, Western";
const LAYER_ASK = `Every film in the app has these saved scores:
- "funny": how much it makes you laugh, 1 to 9 (Schindler's List 1, Notting Hill 5, The Hangover 9). Half the films are 3 or less; 7 or more is the top tenth.
- "pace": slow to fast, 1 to 9, pace only, tension doesn't count (Lost in Translation 1, Mad Max: Fury Road 9). Middle 5; 6.3 or more is the fastest quarter; 3.9 or less the slowest quarter.
- "dark": bright to dark, 1 to 9 (Paddington 2 1, Grave of the Fireflies 9). Middle 4.2; 6.4 or more is the darkest quarter.
- "ending": how it leaves you, bright to dark, 1 to 9 (1 = leaves you happy, 9 = leaves you crushed).
- feeling words, each 0 to 3 (3 = strongly): ${WORDS}.
- plain facts: genre (${GENRES}), original language (ISO 639-1), release year, length in minutes.
Turn what they asked for into layers: each layer is ONE thing every pick must have, and a pick must pass every layer. When their words pack two things into one phrase ("slow-burn thriller" is slow AND a thriller; "hopeful sci-fi" is hopeful AND sci-fi), make them two layers. Keep their order: the first thing they say is the core, later ones narrow it.
For each layer give the checks that measure that one thing; a film passes the layer when ANY of its checks passes, so every check in a layer must mean the same thing (romance: the Romance genre, or the word Romantic at 2+). Prefer a score or word over a genre tag where both exist: genre tags are loose (a film tagged Comedy may not be funny, so "comedy" or "funny" is the funny score, 6.5+). Use levels that mean "clearly has it", not "a bit". Prefer a plain fact where it covers the thing (a language they name is only that language: Hindi = ["hi"]; "Indian" or "set in India" = hi, ta, te, ml, kn, bn, mr). Use a story check only for what nothing else covers (a setting, a kind of hero, a theme, an actor or director). A "not X" piece uses max or not_genre ("not sad": {"word": "Sad", "max": 1}; "anything but horror": {"not_genre": "Horror"}); never a min of 0. "A little X" or "not too X" is one check with both a min and a max on the same thing ({"word": "Scary", "min": 1, "max": 2}). Never offer different things as alternatives in one layer ("chill" is not "slow OR bright": pick the one check that means it). Bollywood = Hindi only (["hi"]).
Check shapes: {"score": "funny"|"pace"|"dark"|"ending", "min": number?, "max": number?} | {"word": one of the feeling words, "min": 1-3} | {"word": a feeling word, "max": 0-1} | {"word": a feeling word, "min": 1, "max": 2} | {"not_genre": one genre name} | {"genre": one genre name} | {"lang": ["xx"]} | {"year_from": number?, "year_to": number?} | {"max_minutes": number} | {"story": "what the story must have"}`;

let ROWS: any[] | null = null;
async function catalogue() {
  if (ROWS) return ROWS;
  const all: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from("titles").select("id,title,year,runtime,genres,original_language,votes,overview,map:feel->map,funny:feel->funny,base:feel->base")
      .eq("media_type", "movie").not("feel", "is", null).not("poster_path", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...(data ?? [])); if ((data ?? []).length < 1000) break;
  }
  return (ROWS = all);
}
function passCheck(t: any, c: any): boolean | null {
  if (c.story) return null;
  if (c.genre) return (t.genres ?? []).includes(c.genre);
  if (c.lang) return (c.lang as string[]).includes(t.original_language);
  if (c.max_minutes) return !t.runtime || t.runtime <= Number(c.max_minutes);
  if (c.year_from || c.year_to) return (!c.year_from || (t.year ?? 0) >= c.year_from) && (!c.year_to || (t.year ?? 9999) <= c.year_to);
  if (c.word) { const v = Number(t.base?.[c.word]) || 0; const lo = c.min != null ? Number(c.min) : c.max != null ? 0 : 2; return v >= lo && (c.max == null || v <= Number(c.max)); }
  if (c.not_genre) return !(t.genres ?? []).includes(c.not_genre);
  const v = c.score === "funny" ? Number(t.funny) : c.score === "pace" ? Number(t.map?.dot?.[1]) : c.score === "dark" ? Number(t.map?.dot?.[0]) : c.score === "ending" ? Number(t.map?.end?.[0]) : NaN;
  if (!Number.isFinite(v)) return false;
  return (c.min == null || v >= Number(c.min)) && (c.max == null || v <= Number(c.max));
}
// a layer: true / false from the scores, or null when only its story checks can decide
function passLayer(t: any, l: any): boolean | null {
  // a story check decides only when nothing else measures the layer; a genre tag only when no score or word does (tags are loose)
  let cs = (l.checks ?? []).some((c: any) => !c.story) ? (l.checks ?? []).filter((c: any) => !c.story) : (l.checks ?? []);
  if (cs.some((c: any) => c.score || c.word)) cs = cs.filter((c: any) => !c.genre);
  const rs = cs.map((c: any) => passCheck(t, c));
  if (rs.some((r: any) => r === true)) return true;
  if (rs.some((r: any) => r === null)) return null;
  return false;
}

export async function run(b: any) {
  const t0 = Date.now(), log: any[] = [];
  const ask = async (prompt: string, models: string[], groq: string[] = GROQ_BACKUP) => { try { const r = await askJson(prompt, { gemini: models, groq, simulate: b.simulate, budget: 60000 }); log.push(r.tries); return r; } catch (e) { log.push((e as any).tries); throw e; } };
  // the judge never gets the pretend failures, so it stays the same for every test
  const askJudge = async (prompt: string, models: string[], groq: string[]) => askJson(prompt, { gemini: models, groq, budget: 60000 });
  try {
    // 1) the layers, from their words (and, for a later turn, the layers already in force)
    // split everyday words into one-idea pieces: nobody says "layers", so the model finds them, picks the core (what they
    // care about most, not just their first word), and leaves out what isn't about the film. Answers to Usher's questions
    // come as later turns and stack on top.
    const SPLIT_RULES = `Each piece is ONE idea about the film that every pick must have (split packed phrases: "fast romantic comedy" is fast + romance + comedy). People talk casually, in English, Hindi or Hinglish, and never list what they want: find every must in what they say. A reference ("like Hera Pheri") becomes the pieces that make that film what it is, plus anything they change ("but newer"). A mood ("long day, want to laugh") becomes what the film must do for them. Leave out what isn't about the film itself: who they watch with, the occasion as such, small talk. A person's first name is someone they watch with, never an actor, unless they plainly mean a film person ("a Shah Rukh film", "starring", "by Nolan"); an occasion counts only for what it asks of the film ("date night": romantic; "with my parents": nothing embarrassing). Keep a "not X" as its own piece in their words ("not horror", "not sad"); never swap it for what you guess they want instead. "X but not too X" is one piece: "a little X" (a limit on both sides); "kinda X" or "a bit of X" is just X, wanted but not the main thing. Never two pieces for the same thing ("comedy" and "funny" are one piece). A reference always keeps where the film comes from: when they name a film, its original language is a piece unless they say otherwise ("like Hera Pheri" keeps "Hindi"; "like Zindagi Na Milegi Dobara" keeps "Hindi"; "like Superbad" keeps nothing, English is the default). If nothing in what they said is about the film yet, or it is only vague praise ("something good", "anything"), return no pieces rather than guessing. Fix typos. When they change their mind, the newer word wins and the old piece goes. "core": the index of the piece they care about most: what the film must mainly be, which is not always their first word ("romantic, but it has to be really funny": funny is the must they stress).`;
    let split = (await ask(`Someone told a film app what they want tonight: "${b.words}"\nSplit it into pieces.\n${SPLIT_RULES}\nReturn JSON: {"pieces": [short strings, at most 4 words each], "core": number}`, SMART)).out;
    const trail: any[] = [{ said: b.words, pieces: split.pieces, core: split.core }];
    for (const turn of (b.turns ?? []) as string[]) {
      split = (await ask(`Someone is choosing a film. What every pick must have so far: ${JSON.stringify(split.pieces)} (core: ${JSON.stringify(split.pieces?.[split.core])})\nThen, answering the app's question, they said: "${turn}"\nReturn the full new list: keep what still holds in order, add what this answer asks for, drop a piece only if they took it back, and say which is the core now.\n${SPLIT_RULES}\nAn answer like "doesn't matter" adds nothing. Return JSON: {"pieces": [short strings], "core": number}`, SMART)).out;
      trail.push({ said: turn, pieces: split.pieces, core: split.core });
    }
    const pieces: string[] = (split.pieces ?? []).map(String).slice(0, 6);
    const mp = `A film app checks each piece of what someone asked for against what it knows about every film.\n${LAYER_ASK}\nThe pieces, each one idea (do not merge or split them now):\n${pieces.map((p, i) => `${i}. ${p}`).join("\n")}\nReturn JSON: {"layers": [{"says": the piece, "checks": [check, ...]} one per piece, same order]}`;
    const layers: any[] = pieces.length ? ((await ask(mp, SMART)).out.layers ?? []).slice(0, 6) : [];
    const rows = await catalogue();
    // 2) nested: how many films are left after each layer, in their order
    let left = rows; const funnel: any[] = [];
    for (const l of layers) { left = left.filter((t) => passLayer(t, l) !== false); funnel.push({ says: l.says, left: left.length }); }
    // 3) layers only the story can decide: Gemini reads the films still in (the best-known 80)
    left = left.sort((a, c) => (c.votes ?? 0) - (a.votes ?? 0));
    const storyL = layers.filter((l) => left.some((t) => passLayer(t, l) === null));
    if (storyL.length) {
      const cand = left.slice(0, 80), keep = new Set<number>();
      const c = (await ask(`For each film, say which have ALL of these clearly (use what you know of the film, not only the summary):\n${storyL.map((l) => "- " + l.says + ": " + l.checks.filter((x: any) => x.story).map((x: any) => x.story).join(" or ")).join("\n")}\n${cand.map((t, i) => `${i}. ${t.title} (${t.year}): ${String(t.overview ?? "").slice(0, 140)}`).join("\n")}\nReturn JSON: {"yes": [numbers]}`, FAST)).out;
      for (const i of (c.yes ?? []).map(Number)) if (cand[i]) keep.add(i);
      left = cand.filter((_, i) => keep.has(i));
      funnel.push({ says: "story read by Gemini", left: left.length });
    }
    // 4) too few: which layer is the bottleneck (the one that, alone lifted, brings back the most)
    let thinnest = null;
    if (left.length < 8 && layers.length > 1) {
      thinnest = layers.map((l) => ({ says: l.says, wouldAdd: rows.filter((t) => passLayer(t, l) === false && layers.every((o) => o === l || passLayer(t, o) !== false)).length }))
        .sort((a, c) => c.wouldAdd - a.wouldAdd)[0];
    }
    // 5) a second, bigger model judges the top 12 picks layer by layer, knowing nothing of the scores
    const top = left.slice(0, 12);
    let judged: any = null;
    if (top.length && layers.length) {
      const j = await askJudge(`Someone asked for: "${[b.words, ...(b.turns ?? [])].join(" … then: ")}". Their layers, each a must:\n${layers.map((l, k) => `L${k}: ${l.says}`).join("\n")}\nFor each film below, judge each layer on its own from what you know of the film: does the film clearly have it? (A layer that says "not X" is met when the film does not have X.)\n${top.map((t, i) => `${i}. ${t.title} (${t.year})`).join("\n")}\nReturn JSON: {${layers.map((_, k) => `"L${k}": [numbers of films that clearly have it]`).join(", ")}}`, JUDGE, ["openai/gpt-oss-120b"]);
      const per = layers.map((_, k) => new Set((j.out[`L${k}`] ?? []).map(Number)));
      judged = { model: j.model, allLayers: top.filter((_, i) => per.every((s) => s.has(i))).length, of: top.length, missed: top.map((t, i) => ({ t: t.title, miss: layers.filter((_, k) => !per[k].has(i)).map((l) => l.says) })).filter((x) => x.miss.length) };
    }
    return { ask: b.ask, log, trail, core: pieces[split.core], pieces, layers, funnel, n: left.length, picks: top.map((t) => `${t.title} (${t.year})`), thinnest, judged, ms: Date.now() - t0 };
  } catch (e) { return { ask: b.ask, log, error: (e as Error).message }; }
}

