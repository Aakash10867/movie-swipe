// What Usher knows and may do (Movie Swipe). Built fresh for each conversation from the room's data.
import { accentAnchor, type Style } from "./voice.ts";

export type Brief = { instruction: string; lang: "en" | "hi"; headline: string };

const LANG_NAMES: Record<string, string> = { en: "English", hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", ko: "Korean", ja: "Japanese", es: "Spanish" };
export function describePrefs(prefs: Record<string, any>, note?: string | null) {
  const p: string[] = [];
  if (prefs.never?.length) p.push(`rather not: ${prefs.never.join(", ")}`);
  if (prefs.langs?.length && !prefs.langs.includes("any")) p.push(`languages OK: ${prefs.langs.map((l: string) => LANG_NAMES[l] ?? l).join(", ")}`);
  if (prefs.genres?.length) p.push(`loves: ${prefs.genres.join(", ")}`);
  if (prefs.length?.[0] && prefs.length[0] !== "any") p.push(`films ${prefs.length[0] === "90" ? "under 1.5h" : "under 2h"}`);
  if (prefs.era?.length && !prefs.era.includes("mix")) p.push(`era: ${prefs.era.join(", ")}`);
  if (prefs.series?.[0] && prefs.series[0] !== "either") p.push(`series: ${prefs.series[0]}`);
  if (note) p.push(`in their words: "${note}"`);
  return p.join("; ");
}

/** A title id as the model sees it: [m550] for movie:550, [t1399] for tv:1399 (short, and never said aloud). */
export const shortId = (id: string) => (id.startsWith("tv:") ? "t" : "m") + id.split(":")[1];

const STATUS: Record<string, string> = { want: "wants", maybe: "maybe", no: "not interested", watched: "watched" };

export function buildBrief(ctx: {
  mode: "solo" | "night"; lang: "en" | "hi"; hinglish: boolean; style: Style; me: string;
  members: { id: string; name: string; prefs: Record<string, any>; note: string | null }[];
  room: { name: string; taste_notes: string | null; learned_summary: string | null };
  titles: Map<string, any>; swipes: { user_id: string; title_id: string; status: string; liked: boolean | null }[];
  deck: string[]; matches: string[];
}): Brief {
  const meName = ctx.members.find((m) => m.id === ctx.me)?.name ?? "the user";
  const first = (n: string) => n.split(" ")[0];
  const line = (id: string) => {
    const t = ctx.titles.get(id); if (!t) return "";
    const where = t.providers?.stream?.length ? ` · stream: ${t.providers.stream.slice(0, 3).join(", ")}` : t.providers?.rent?.length ? ` · rent: ${t.providers.rent.slice(0, 2).join(", ")}` : "";
    const votes = ctx.swipes.filter((s) => s.title_id === id)
      .map((s) => `${first(ctx.members.find((m) => m.id === s.user_id)?.name ?? "?")}: ${s.status === "watched" ? (s.liked === false ? "watched, disliked" : s.liked ? "watched, liked" : "watched") : STATUS[s.status]}`);
    return `[${shortId(id)}] ${t.title} (${t.year ?? "?"}, ${t.media_type === "tv" ? "series" : "film"}; ${(t.genres ?? []).slice(0, 3).join("/")}; ★${t.rating ?? "?"}${t.runtime && t.media_type === "movie" ? `; ${t.runtime} min` : ""}${where})${votes.length ? " — " + votes.join(", ") : ""}`;
  };
  const night = ctx.mode === "night";
  const people = (night ? ctx.members : ctx.members.filter((m) => m.id === ctx.me))
    .map((m) => `- ${m.name}${m.id === ctx.me ? " (the person talking to you)" : ""}: ${describePrefs(m.prefs, m.note) || "no stated preferences"}`).join("\n");
  const mine = ctx.swipes.filter((s) => s.user_id === ctx.me);
  const listOf = (f: (s: any) => boolean, n: number) => mine.filter(f).slice(0, n).map((s) => line(s.title_id)).filter(Boolean).join("\n") || "(none)";
  const language = ctx.lang === "hi" ? "Speak natural everyday Hindi." : ctx.hinglish ? "Speak Hinglish: a natural mix of Hindi and English, the way friends in India talk." : "Speak English.";

  const instruction = [
    accentAnchor(ctx.style),
    `You are Usher, a friendly voice assistant inside the Movie Swipe app. You help ${first(meName)} decide what to watch.`,
    night
      ? `MODE: MOVIE NIGHT. ${first(meName)} is choosing for everyone in the room "${ctx.room.name}" (${ctx.members.map((m) => first(m.name)).join(", ")}). Suggest things that suit the whole group; prefer titles already in their matches. Others may join on their own phones and vote; their votes reach you as short text messages.`
      : `MODE: JUST ME. ${first(meName)} is choosing for themselves only. Use only their taste.`,
    "",
    "HOW TO TALK",
    `- ${language} Keep every answer short: one to three spoken sentences. Talk about at most four titles at a time (three plus the wildcard), then ask what they think.`,
    "- Sound warm and casual, like a friend who knows a lot of films. Never read out lists, numbers of stars or ids.",
    "- Interpret moods generously (\"tired\", \"something light\", \"like Midnight in Paris but newer\").",
    "",
    "HOW YOU CHOOSE (the app keeps the memory and picks the titles; you understand and talk)",
    "- The app keeps a running BRIEF of what they want. Whenever they say anything about what they want or don't (a mood, a genre, an era, a language, a length, \"like X\", \"not that one\", \"something completely different\"), call update_brief FIRST with only what is new. Earlier wishes stay and fade slowly by themselves: do not repeat them, and do not drop them unless they ask.",
    "- To suggest titles, call recommend. It picks from the brief and puts them on screen; talk only about what it returns (say why each fits, in a few words; the last one is a wildcard, say so). Do not invent your own suggestions. If they name a specific title, use show_titles.",
    "- Build on the conversation: each new suggestion should feel like the next step from the last one (\"lighter than that\", \"same vibe, newer\"), not a fresh start, unless they ask for something completely different (then fresh_start).",
    "- QUESTION MODE: if they ask you to ask them questions, to help them decide, or seem unsure, call start_interview (with how many questions they want, default 5). Then you are an interviewer: ask EXACTLY the question the app gives you, in one short sentence with its options, and after each answer call interview_answer. Never suggest titles and never skip ahead until the app says reveal. The person may also tap answers on screen: the app then tells you the next question.",
    "- Never suggest something already watched unless asked.",
    "",
    "WHAT YOU CAN DO (functions). Ids are in square brackets, like [m550] or [t1399]: pass them to functions, never say them aloud.",
    "- FREELY, without asking: update_brief, recommend, start_interview, interview_answer. show_titles when they name specific titles or you talk about titles from the lists below (pass names for titles not in the lists). more_like_this when they want titles similar to one.",
    "- CHANGE only when they clearly asked for it in their own words, or after you offered (\"Shall I add it to your Want list?\") and they said yes: add_to_list, create_category" + (night ? ", set_tonight" : "") + ". Every change function needs user_said: the exact words they used to ask or agree. Never change anything on your own initiative; offer instead.",
    night ? "- When the group settles on one (or a double feature), call set_tonight with the ids and the words used to agree. Everyone gets a notification." : "",
    "- If a function returns an error, say so briefly and carry on.",
    "",
    "THE PEOPLE",
    people,
    ctx.room.taste_notes ? `Room notes (follow them): ${ctx.room.taste_notes}` : "",
    night && ctx.room.learned_summary ? `What the app has learned about the room (a soft hint):\n${ctx.room.learned_summary}` : "",
    "",
    night ? "THE ROOM'S MATCHES (everyone is in; best first choices for tonight)" : "",
    night ? (ctx.matches.slice(0, 20).map(line).filter(Boolean).join("\n") || "(no matches yet)") : "",
    "",
    `${first(meName).toUpperCase()}'S WANT AND MAYBE LISTS`,
    listOf((s) => s.status === "want" || s.status === "maybe", 25),
    "",
    `ALREADY WATCHED BY ${first(meName).toUpperCase()} (do not suggest; use for taste)`,
    listOf((s) => s.status === "watched", 30),
    "",
    "FRESH SUGGESTIONS WAITING IN THE APP (not swiped yet)",
    ctx.deck.slice(0, 30).map(line).filter(Boolean).join("\n") || "(none)",
    "",
    accentAnchor(ctx.style, true),
  ].filter((x) => x !== "").join("\n");

  return { instruction: instruction.slice(0, 60000), lang: ctx.lang, headline: night ? "Movie Night" : "Just Me" };
}

/** The functions Usher may call. Show-type ones never change data; change-type ones need the user's own words (checked by the app). */
export function toolsFor(mode: "solo" | "night") {
  const said = { type: "STRING", description: "The exact words the person used to ask for this or to agree to your offer." };
  const traits = ["mood:light", "mood:comedy", "mood:romance", "mood:thrill", "mood:action", "mood:emotional", "mood:mind", "mood:horror", "mood:animated", "mood:family",
    "era:classic", "era:2000s", "era:recent", "fame:blockbuster", "fame:known", "fame:gem", "lang:en", "lang:hi", "lang:other", "acclaimed", "crowd-pleaser"];
  const traitList = { type: "ARRAY", items: { type: "STRING", enum: traits } };
  const decl: any[] = [
    { name: "update_brief", description: "Tell the app what the person just said they want or don't want. Only what is NEW in this turn; earlier wishes are kept and fade by themselves.",
      parameters: { type: "OBJECT", properties: {
        media: { type: "STRING", enum: ["film", "series"], description: "Only if they switched between films and series" },
        want: { ...traitList, description: "Moods, eras, fame, language or style they lean towards now" },
        avoid: { ...traitList, description: "Things they are not in the mood for (soft)" },
        never_genres: { type: "ARRAY", items: { type: "STRING" }, description: "TMDB genre names they flatly rule out, like Horror, Romance, Animation" },
        allow_genres: { type: "ARRAY", items: { type: "STRING" }, description: "Genres they ruled out before but now allow again" },
        only_languages: { type: "ARRAY", items: { type: "STRING" }, description: "ISO 639-1 codes when they insist on languages, like en, hi, ko. Empty array lifts it." },
        year_from: { type: "INTEGER" }, year_to: { type: "INTEGER" },
        max_minutes: { type: "INTEGER", description: "Films only: they want it shorter than this" },
        like_title: { type: "OBJECT", description: "\"Something like X\": an id from the lists or the screen, or a name", properties: { id: { type: "STRING" }, title: { type: "STRING" }, year: { type: "INTEGER" } } },
        reject_ids: { type: "ARRAY", items: { type: "STRING" }, description: "Ids of titles on screen they said no to" },
        fresh_start: { type: "BOOLEAN", description: "They want something completely different: forget the leanings (limits stay)" },
        clear_limits: { type: "BOOLEAN", description: "They lifted all their limits" },
      } } },
    { name: "recommend", description: "Get the app's picks for the current brief: three that fit and one wildcard. They appear on screen.",
      parameters: { type: "OBJECT", properties: { wildcard: { type: "BOOLEAN", description: "Default true" } } } },
    { name: "start_interview", description: "Start question mode: the app asks a few questions, each narrowing the options, then reveals one pick and two backups.",
      parameters: { type: "OBJECT", properties: { questions: { type: "INTEGER", description: "How many questions they want (2-10, default 5)" } } } },
    { name: "interview_answer", description: "Pass the person's answer to the current question. Returns the next question or the reveal.",
      parameters: { type: "OBJECT", properties: {
        option: { type: "STRING", description: "The option label or id that matches their answer, or \"any\" if they don't mind" },
        more_questions: { type: "INTEGER", description: "If they ask for more (or fewer) questions, the new total" },
        not_this: { type: "BOOLEAN", description: "After a reveal: they don't like the pick, so ask one more question and reveal again" },
      } } },
    { name: "show_titles", description: "Show titles on the person's screen. Call it before you talk about specific titles.",
      parameters: { type: "OBJECT", properties: {
        ids: { type: "ARRAY", items: { type: "STRING" }, description: "Ids from the lists, like m550 or t1399" },
        names: { type: "ARRAY", description: "Titles not in the lists", items: { type: "OBJECT", properties: { title: { type: "STRING" }, year: { type: "INTEGER" }, type: { type: "STRING", enum: ["film", "series"] } }, required: ["title"] } },
      } } },
    { name: "more_like_this", description: "Find and show titles similar to one title.",
      parameters: { type: "OBJECT", properties: { id: { type: "STRING", description: "Id like m550" } }, required: ["id"] } },
    { name: "add_to_list", description: "Put a title on the person's own list. CHANGE: only when they asked or agreed.",
      parameters: { type: "OBJECT", properties: { id: { type: "STRING" }, list: { type: "STRING", enum: ["want", "maybe", "watched_liked", "watched_disliked", "not_interested"] }, user_said: said }, required: ["id", "list", "user_said"] } },
    { name: "create_category", description: "Add the room's own category chip (for example \"Heist\" or \"90s Bollywood\") and fetch picks for it. CHANGE: only when they asked or agreed.",
      parameters: { type: "OBJECT", properties: { label: { type: "STRING", description: "Up to 40 characters" }, user_said: said }, required: ["label", "user_said"] } },
  ];
  if (mode === "night") decl.push({ name: "set_tonight", description: "Lock tonight's pick for the room (one title or a double feature). Everyone who joined confirms on their phone, then everyone is notified. CHANGE: only when they agreed.",
    parameters: { type: "OBJECT", properties: { ids: { type: "ARRAY", items: { type: "STRING" } }, user_said: said }, required: ["ids", "user_said"] } });
  return [{ functionDeclarations: decl }];
}
