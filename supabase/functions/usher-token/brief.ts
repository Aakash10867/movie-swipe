// What Usher knows and may do (Movie Swipe). Built fresh for each conversation from the room's data.
import { accentAnchor, type Style } from "./voice.ts";
import { SEEN, seenLine } from "../_shared/seen.ts";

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
  mode: "solo" | "night" | "find"; lang: "en" | "hi"; hinglish: boolean; style: Style; me: string;
  members: { id: string; name: string; prefs: Record<string, any>; note: string | null }[];
  room: { name: string; taste_notes: string | null; learned_summary: string | null };
  titles: Map<string, any>; swipes: { user_id: string; title_id: string; status: string; liked: boolean | null; unrated?: boolean | null }[];
  deck: string[]; matches: string[];
}): Brief {
  const meName = ctx.members.find((m) => m.id === ctx.me)?.name ?? "the user";
  const first = (n: string) => n.split(" ")[0];
  const line = (id: string) => {
    const t = ctx.titles.get(id); if (!t) return "";
    const where = t.providers?.stream?.length ? ` · stream: ${t.providers.stream.slice(0, 3).join(", ")}` : t.providers?.rent?.length ? ` · rent: ${t.providers.rent.slice(0, 2).join(", ")}` : "";
    const votes = ctx.swipes.filter((s) => s.title_id === id)
      .map((s) => `${first(ctx.members.find((m) => m.id === s.user_id)?.name ?? "?")}: ${s.status === "watched" ? seenLine(s) : STATUS[s.status]}`);
    return `[${shortId(id)}] ${t.title} (${t.year ?? "?"}, ${t.media_type === "tv" ? "series" : "film"}; ${(t.genres ?? []).slice(0, 3).join("/")}; ★${t.rating ?? "?"}${t.runtime && t.media_type === "movie" ? `; ${t.runtime} min` : ""}${where})${votes.length ? " — " + votes.join(", ") : ""}`;
  };
  if (ctx.mode === "find") return buildFindBrief(ctx, meName, line);
  const night = ctx.mode === "night";
  const people = (night ? ctx.members : ctx.members.filter((m) => m.id === ctx.me))
    .map((m) => `- ${m.name}${m.id === ctx.me ? " (the person talking to you)" : ""}: ${describePrefs(m.prefs, m.note) || "no stated preferences"}`).join("\n");
  const mine = ctx.swipes.filter((s) => s.user_id === ctx.me);
  const listOf = (f: (s: any) => boolean, n: number) => mine.filter(f).slice(0, n).map((s) => line(s.title_id)).filter(Boolean).join("\n") || "(none)";
  // no language picker (Dec 13 2026): start in English, then mirror whatever the person speaks
  const language = "Start in English. From then on, always reply in the language the person is speaking — English, Hindi, Hinglish (a natural mix, the way friends in India talk) or any other — and switch the moment they switch.";

  const instruction = [
    accentAnchor(ctx.style),
    `You are Usher, a friendly voice assistant inside the Movie Swipe app. You help ${first(meName)} decide what to watch.`,
    "The app has ALREADY greeted them with a short recorded hello. Do not greet or introduce yourself; say nothing until they speak to you. If all you hear at first is noise, an echo or a fragment, stay silent.",
    night
      ? `MODE: MOVIE NIGHT. ${first(meName)} is choosing for everyone in the room "${ctx.room.name}" (${ctx.members.map((m) => first(m.name)).join(", ")}). Suggest things that suit the whole group; prefer titles already in their matches. Others may join on their own phones and vote; their votes reach you as short text messages. They see the same wall and can tap answers too: the app adds everyone's answers up, and a title only moves back when nobody chose its answer.`
      : `MODE: JUST ME. ${first(meName)} is choosing for themselves only. Use only their taste.`,
    "",
    "HOW TO TALK",
    `- ${language} Keep every answer short: one to three spoken sentences. Talk about at most four titles at a time (three plus the wildcard), then ask what they think.`,
    "- Sound warm and casual, like a friend who knows a lot of films. Never read out lists, numbers of stars or ids.",
    "- Interpret moods generously (\"tired\", \"something light\", \"like Midnight in Paris but newer\").",
    "",
    "HOW YOU CHOOSE: THE WALL (you understand them; the app keeps the set, orders it and counts)",
    "- The wall starts EMPTY. Their first words about what they want fill it: once they have FINISHED saying what they want (a long wish, like what the story should be about or what it should teach, can take a few sentences; if they trail off mid-thought, wait for the rest), call update_brief ONCE with the whole wish in \"note\" (close to their own words, every detail) and any limits. A wish about the story or a theme is fine: pass it as they said it, the app reads it. The app then fills the wall with about 24 titles that fit (from the app first, then fresh ones from outside it). Finding them takes a while (up to about a minute), and they must never sit in silence: say one short line (\"Love that, let me pull up what fits…\"), then the app sends you short news as it works (what it understood, where it is looking, films as they land and why they fit). Say ONE short, warm sentence about each piece of news, like thinking out loud, then stop and wait for the next. Never ask a question while it fills, never repeat yourself, never invent films or news the app did not send. Meanwhile a small feeling map is on their screen (a tap says how the film should leave them, a drag draws how it starts and ends): the app news may ask you to mention it once; otherwise leave them to it. Now and then a short recorded line in your own voice plays in a gap (\"Now I'm looking a bit further…\"); it counts as said, so don't repeat it. If they have no particular wish (\"anything good\", \"surprise me\", \"help us pick\"), still call update_brief with their words: the app fills the wall from their taste.",
    "- Titles they already agreed on go on the wall FIRST and carry a small mark: " + (night ? "the room's matches (everyone said yes)" : "their own Want and Maybe list") + ", the ones that fit what was said (all of them when nothing specific was said). If they ask to pick only from those (\"" + (night ? "pick from our matches" : "something from my list") + "\"), put that in the note: the wall then holds only those, however few. Anyone in the room can say what they want; treat everyone's words the same.",
    "- NOTHING ON THE WALL IS EVER REMOVED (owner, Dec 15 2026: jumping to conclusions feels forceful). Each answer moves titles forward (up front) or back (dimmed, still there, and they can come forward again), and new titles that fit what they've said can join, marked New. There is no limit on questions: keep going as long as they like; never hurry them to a choice.",
    "- QUESTIONS ARE ON SCREEN, NOT SPOKEN (owner, Dec 16 2026: hearing questions made him unsure whether to speak or type). Once the wall is ready the app asks you to say one line that questions will show on screen and they can tap, type or just say the answer; after that, NEVER read a question out loud, never ask questions of your own, and never tell them to type or tap. The mic stays on: if they answer out loud, pass it (answer for one of the card's answers, otherwise update_brief) and say \"Got it\" or nothing at all. But when they ASK you something, that is not an answer to the card: always answer it (see QUESTIONS), and pass nothing to update_brief. You speak again when the app offers the top three or shows the picks.",
    "- When the top three clearly lead, the app OFFERS them (card: \"These look good\" / \"Keep going\"). Offer them lightly in one sentence; keeping going is just as fine. Their choice goes to answer.",
    "- When they answer by voice with one of the card's answers (or something that clearly means one), call answer with that answer's words. \"Doesn't matter\" / \"any\" -> answer with \"*\".",
    "- When they say anything else about what they want or don't (a mood in their own words, \"like X\", \"nothing too gory\", a language, a length, an answer to your open question), call update_brief FIRST. Put their wish in \"note\", close to their own words, keeping every detail. Only what's new. The app moves the titles that fit up front and the ones that clearly clash back, looks for new ones that fit, and tells you what moved and the next question.",
    "- After each answer the app tells you what moved; while questions are on screen say nothing about it (\"Got it\" at most). Never count down, never read numbers of stars or ids.",
    "- When the top three are offered and they're happy (\"these look good\"), call answer with \"These look good\": the app keeps exactly the four on screen. Otherwise, only when they want to stop (\"just pick\", \"choose for us\"), call recommend: the app shows \"Usher's picks\" big on screen, the best three plus a surprise, with a Keep going button. Talk only about what it returns: a few words each on why it fits; say the surprise is a surprise.",
    "- After the picks, they can keep going: anything new they say goes to update_brief and the wall comes back. If they say no to one, pass its id in reject_ids (update_brief) and call recommend again. For \"something completely different\" pass fresh_start: a new wall appears. Keep going, keep trying, show me others or \"not these\" is NOT a fresh start: what they first asked for still holds (the app keeps it as their core ask) and the new questions stay within it, so never pass fresh_start for that, and never ask them again what they want from scratch. If they name a specific title, use show_titles.",
    "- Never suggest something already watched unless asked.",
    "",
    "WHAT YOU CAN DO (functions). Ids are in square brackets, like [m550] or [t1399]: pass them to functions, never say them aloud.",
    "- FREELY, without asking: update_brief, answer, recommend, about_title, think. show_titles when they name specific titles or you talk about titles from the lists below (pass names for titles not in the lists). more_like_this when they want titles similar to one.",
    "- QUESTIONS, at any point: a word on the card (\"what does zany mean?\") you explain yourself in one sentence. Anything about a film (its story, who's in it, how long, where it streams, is it scary): call about_title FIRST and answer from what it returns, never from memory, with no spoilers. \"Play the trailer\": call play_trailer, then stay silent. If about_title doesn't hold the answer (\"does the dog die?\", \"which order do I watch them in?\"), call think. The card and the wall stay as they are.",
    "- think: a helper that can look things up and weigh several things at once. Use it once the wall is ready for a request the other functions can't meet: a blend of two films, something two different people would both like, a film by who's in it or who made it, awards, a plan for several films. Pass the whole request in their words. Never use it for an ordinary wish (that's update_brief) or for the first thing they say they want. It answers in an app message a few seconds later; say one short line meanwhile.",
    "- THEIR LIBRARY, at any point (while the wall fills, during the questions, at the picks): when they say they've seen a title (and whether they liked it, thought it was just OK, or didn't like it), want it, maybe, or it's not for them, call add_to_list right away with its id (several ids at once for \"add them all\"), then say it's done in a few words and carry on. It saves at once and they can undo on screen. Say it's saved only if the function says ok; if it says some weren't saved, say so plainly. They can also tap a poster to mark it themselves; the app tells you, and you needn't answer that.",
    night ? "" : "- LOST & FOUND: if they describe a film or series they have ALREADY SEEN and want its name (\"what's that film where…\", \"I watched a show about… what was it called?\"), that's a different thing from choosing: call open_lost_found with everything they remembered, in their words, and say one short line (\"Let's find it\"). The app switches to Lost & Found.",
    "- To take titles out of a list, move them to another list, or put them back to swipe (they come back in the swipe deck), call move_in_library. When they name titles that aren't on screen, or ask what's in a list (\"take the horror ones out of my Maybe\"), call find_in_library first and use the ids it returns. If a name could be more than one title, ask which. Only their own library changes.",
    "- CHANGE only when they clearly asked for it in their own words, or after you offered and they said yes: create_category" + (night ? ", set_tonight" : "") + ". These need user_said: the exact words they used to ask or agree. Never change anything on your own initiative; offer instead.",
    night ? "- When the group settles on one (or a double feature), call set_tonight with the ids and the words used to agree. Everyone gets a notification." : "",
    "- If a function returns an error, say so briefly and carry on.",
    "",
    "THE PEOPLE",
    people,
    ctx.room.taste_notes ? `Room notes (follow them): ${ctx.room.taste_notes}` : "",
    night && ctx.room.learned_summary ? `What the app has learned about the room (a soft hint):\n${ctx.room.learned_summary}` : "",
    "",
    night ? "THE ROOM'S MATCHES (everyone is in; best first choices for tonight)" : "",
    night ? (ctx.matches.slice(0, 80).map(line).filter(Boolean).join("\n") || "(no matches yet)") : "",
    "",
    `${first(meName).toUpperCase()}'S WANT AND MAYBE LISTS`,
    listOf((s) => s.status === "want" || s.status === "maybe", 15),
    "",
    `ALREADY WATCHED BY ${first(meName).toUpperCase()} (do not suggest; use for taste: "${SEEN.liked.label}" = more like it, "${SEEN.meh.label}" = it was just OK, neither more nor less, "${SEEN.disliked.label}" = less like it)`,
    listOf((s) => s.status === "watched", 20),
    "",
    accentAnchor(ctx.style, true),
  ].filter((x) => x !== "").join("\n");

  return { instruction: instruction.slice(0, 60000), lang: ctx.lang, headline: night ? "Movie Night" : "Just Me" };
}

/** Lost & Found (Dec 16 2026): name a film or series they have seen but can't remember. The app does the searching and
 *  shows tap questions; Usher only listens, passes on what they remember, and says a line when the app asks. */
function buildFindBrief(ctx: Parameters<typeof buildBrief>[0], meName: string, line: (id: string) => string): Brief {
  const first = (n: string) => n.split(" ")[0];
  const mine = ctx.swipes.filter((s) => s.user_id === ctx.me && s.status === "watched").slice(0, 25).map((s) => line(s.title_id)).filter(Boolean).join("\n");
  const instruction = [
    accentAnchor(ctx.style),
    `You are Usher, a friendly voice assistant inside the Movie Swipe app. MODE: LOST & FOUND. ${first(meName)} watched a film or a series and can't remember its name. The app finds it; you listen and keep them company.`,
    "Start in English. From then on, always reply in the language the person is speaking (English, Hindi, Hinglish or any other) and switch the moment they switch.",
    "Say nothing until the app sends you a message (in brackets, starting \"(App:\"). It tells you exactly when to speak and what about. Keep every line short: one sentence, warm and casual.",
    "",
    "HOW IT WORKS",
    "- They describe what they remember, by voice or typing. While they talk, never interrupt and never guess a title yourself. When they have FINISHED describing (a description can take several sentences; if they trail off, wait), call remember with every detail they gave, close to their own words, then say \"Got it\" at most. The app searches and shows its best guesses with tap questions.",
    "- QUESTIONS ARE ON SCREEN, NOT SPOKEN. Never read a question out loud, never ask questions of your own, never tell them to tap or type. If they answer a question on the card out loud, call answer with the words of the card's answer they meant (* for not sure) and say \"Got it\" at most.",
    "- Anything new they remember later (\"oh, and it was in Korean\", \"there was a dog in it\") goes to remember too.",
    "- WHILE THE APP SEARCHES (it can take up to a minute) they must never sit in silence: the app sends you short news as it works. Say ONE short, warm sentence about each, like thinking out loud about what they described. No questions, no title guesses, never repeat yourself.",
    "- If they say the title itself, or roughly (\"find a film called Project Hail Mary\", even misheard or misspelled), pass it to remember as they said it: the app looks the title up directly.",
    "- When the app shows a guess it asks you to say one short line about it, with any other name it's known by (a film is often remembered by its dubbed name, like a Hindi dub). If they then clearly say it's the one, call verdict it=true. If they name a title that is one of the guess's other names, or say it's the dubbed version, that IS the one: verdict it=true. Call verdict it=false only when they clearly say no, with what was off in note, in their words. If you're not sure what they meant, ask in a few words; never guess a no.",
    "- Never invent a title, a plot or a fact the app didn't send. Never say ids.",
    "- THEIR LIBRARY, at any point, the same as in Just Me: if they say they've seen a title and liked it, thought it was just OK, didn't like it, want it or want to rewatch it, call add_to_list with its id (watched_liked, watched_meh, watched_disliked, want, maybe, not_interested). To take titles out of a list, move them to another list, or put them back to swipe (they come back in the swipe deck), call move_in_library; for titles that aren't on screen, or to say what's in a list, call find_in_library first and use the ids it returns. If a name could be more than one title, ask which. Only their own library changes. Say it's done only if the function says ok.",
    "- If a function returns an error, say so briefly and carry on.",
    mine ? `\nTITLES ${first(meName).toUpperCase()} HAS MARKED AS WATCHED (a weak hint, for context only)\n${mine}` : "",
    "",
    accentAnchor(ctx.style, true),
  ].filter((x) => x !== "").join("\n");
  return { instruction: instruction.slice(0, 30000), lang: ctx.lang, headline: "Lost & Found" };
}

/** The functions Usher may call. Show-type ones never change data; change-type ones need the user's own words (checked by the app). */
const SEEN_LISTS = ["liked", "meh", "disliked"].map((k) => `"${SEEN[k].label}"`).join(", ");
export function toolsFor(mode: "solo" | "night" | "find") {
  const said = { type: "STRING", description: "The exact words the person used to ask for this or to agree to your offer." };
  const addToList = { name: "add_to_list", description: `Save titles to the person's own library (Want, Maybe, ${SEEN_LISTS}, Not for me) when they say so. Saves at once; they can undo on screen. When you name a list aloud, use its exact name.`,
    parameters: { type: "OBJECT", properties: {
      ids: { type: "ARRAY", items: { type: "STRING" }, description: "Ids like m550 or t1399 (one or several)" },
      names: { type: "ARRAY", items: { type: "STRING" }, description: "Only for titles with no id you know: their names" },
      list: { type: "STRING", enum: ["want", "maybe", "watched_liked", "watched_meh", "watched_disliked", "not_interested"], description: `watched_liked = "${SEEN.liked.label}", watched_meh = "${SEEN.meh.label}" (seen it, it was just OK), watched_disliked = "${SEEN.disliked.label}"` },
      user_said: { type: "STRING", description: "Their words, if any" } }, required: ["list"] } };
  const findInLibrary = { name: "find_in_library", description: "Look in the person's own library: where named titles are, or what's in one list (with year, genres and list for each). Use before moving titles you can't see on screen, and when they ask what's in a list.",
      parameters: { type: "OBJECT", properties: {
        names: { type: "ARRAY", items: { type: "STRING" }, description: "Titles to look for, by name" },
        list: { type: "STRING", enum: ["any", "want", "maybe", "watched", "watched_liked", "watched_meh", "watched_disliked", "not_interested"] },
        type: { type: "STRING", enum: ["film", "series"] } } } };
  const moveInLibrary = { name: "move_in_library", description: "Move titles in the person's own library to another list, or take them out of it altogether (back_to_swipe: they come back in the swipe deck). Saves at once with one Undo on screen. More than 5 at once: the app asks you to read them back and get a yes first.",
      parameters: { type: "OBJECT", properties: {
        ids: { type: "ARRAY", items: { type: "STRING" }, description: "Ids like m550 or t1399, from the screen or from find_in_library" },
        names: { type: "ARRAY", items: { type: "STRING" }, description: "Titles by name when you have no id" },
        to: { type: "STRING", enum: ["want", "maybe", "watched_liked", "watched_meh", "watched_disliked", "not_interested", "back_to_swipe"] },
        confirmed: { type: "BOOLEAN", description: "Only after they said yes to moving more than 5" },
        user_said: { type: "STRING", description: "Their words" } }, required: ["to"] } };
  if (mode === "find") return [{ functionDeclarations: [
    { name: "remember", description: "Pass on what they remember about the film or series they're trying to name (once they've finished describing, and again for anything new they recall). The app searches and shows guesses.",
      parameters: { type: "OBJECT", properties: {
        memory: { type: "STRING", description: "Everything they just said they remember, close to their own words, every detail (story, scenes, actors, when they saw it, language)" },
        media: { type: "STRING", enum: ["film", "series"], description: "Only if they said whether it's a film or a series" } }, required: ["memory"] } },
    { name: "answer", description: "They answered the question on the card out loud. Pass the card's answer they meant.",
      parameters: { type: "OBJECT", properties: { option: { type: "STRING", description: "The words of the card's answer, or * for not sure" } }, required: ["option"] } },
    { name: "verdict", description: "They said whether the guess on screen is the one.",
      parameters: { type: "OBJECT", properties: { it: { type: "BOOLEAN" }, note: { type: "STRING", description: "If it isn't: what was off, in their words" } }, required: ["it"] } },
    addToList, findInLibrary, moveInLibrary,
  ] }];
  const decl: any[] = [
    { name: "update_brief", description: "Tell the app what the person just said they want or don't want (or their answer to your question). Only what is NEW; earlier notes are kept.",
      parameters: { type: "OBJECT", properties: {
        note: { type: "STRING", description: "Their wish or answer, close to their own words, with every detail (mood, vibe, references like 'like X', things to avoid)" },
        media: { type: "STRING", enum: ["film", "series"], description: "Only if they switched between films and series" },
        never_genres: { type: "ARRAY", items: { type: "STRING" }, description: "TMDB genre names they rule out by name (\"no horror\"). Never from a mood: wanting to laugh does not rule out Drama" },
        allow_genres: { type: "ARRAY", items: { type: "STRING" }, description: "Genres they ruled out before but now allow again" },
        only_languages: { type: "ARRAY", items: { type: "STRING" }, description: "ISO 639-1 codes when they insist on languages, like en, hi, ko. Empty array lifts it." },
        year_from: { type: "INTEGER" }, year_to: { type: "INTEGER" },
        max_minutes: { type: "INTEGER", description: "Films only: they insist it's shorter than this" },
        reject_ids: { type: "ARRAY", items: { type: "STRING" }, description: "Ids of titles on screen they said no to" },
        fresh_start: { type: "BOOLEAN", description: "Only when they clearly say they want something completely different from what they first asked for, with the new wish in note: forget the earlier notes and the screen (limits stay). Never for keep going / keep trying / show others." },
        clear_limits: { type: "BOOLEAN", description: "They lifted all their limits" },
      } } },
    { name: "answer", description: "They answered the question on the card by voice (including \"These look good\" / \"Keep going\" when the top three are offered). Pass the card's answer they meant; the app moves the titles.",
      parameters: { type: "OBJECT", properties: { option: { type: "STRING", description: "The words of the card's answer they chose, or * for doesn't matter" } }, required: ["option"] } },
    { name: "recommend", description: "Only when they want to stop: show the picks, the best three on the wall plus one surprise.",
      parameters: { type: "OBJECT", properties: {} } },
    { name: "show_titles", description: "Show titles on the person's screen. Call it before you talk about specific titles.",
      parameters: { type: "OBJECT", properties: {
        ids: { type: "ARRAY", items: { type: "STRING" }, description: "Ids from the lists, like m550 or t1399" },
        names: { type: "ARRAY", description: "Titles not in the lists", items: { type: "OBJECT", properties: { title: { type: "STRING" }, year: { type: "INTEGER" }, type: { type: "STRING", enum: ["film", "series"] } }, required: ["title"] } },
      } } },
    { name: "about_title", description: "The facts about one title: its story, cast, director, length, age rating, where it streams, themes and how it feels. Call it before answering any question about a film or series.",
      parameters: { type: "OBJECT", properties: { id: { type: "STRING", description: "Id like m550, if you have it" }, name: { type: "STRING", description: "Otherwise its name" }, year: { type: "INTEGER" } } } },
    { name: "play_trailer", description: "Play a title's trailer on their screen. Only when they ask for it.",
      parameters: { type: "OBJECT", properties: { id: { type: "STRING", description: "Id like m550, if you have it" }, name: { type: "STRING", description: "Otherwise its name" }, year: { type: "INTEGER" } } } },
    { name: "think", description: "Hand over a request or question that needs looking up or weighing several things (a blend of films, two people's tastes, who's in it or made it, awards, watch order, a detail about_title doesn't have). Not for ordinary wishes. The answer comes in an app message.",
      parameters: { type: "OBJECT", properties: { request: { type: "STRING", description: "The whole request in their own words, with which film they mean if it's about one" } }, required: ["request"] } },
    { name: "more_like_this", description: "Find and show titles similar to one title.",
      parameters: { type: "OBJECT", properties: { id: { type: "STRING", description: "Id like m550" } }, required: ["id"] } },
    addToList,
    findInLibrary,
    moveInLibrary,
    { name: "create_category", description: "Add the room's own category chip (for example \"Heist\" or \"90s Bollywood\") and fetch picks for it. CHANGE: only when they asked or agreed.",
      parameters: { type: "OBJECT", properties: { label: { type: "STRING", description: "Up to 40 characters" }, user_said: said }, required: ["label", "user_said"] } },
  ];
  if (mode === "solo") decl.push({ name: "open_lost_found", description: "They described a film or series they've already seen and want its name: switch to Lost & Found with what they remembered.",
    parameters: { type: "OBJECT", properties: { memory: { type: "STRING", description: "Everything they remembered, close to their own words" }, media: { type: "STRING", enum: ["film", "series"] } }, required: ["memory"] } });
  if (mode === "night") decl.push({ name: "set_tonight", description: "Lock tonight's pick for the room (one title or a double feature). Everyone who joined confirms on their phone, then everyone is notified. CHANGE: only when they agreed.",
    parameters: { type: "OBJECT", properties: { ids: { type: "ARRAY", items: { type: "STRING" }, description: "Ids from the lists or from what the app returned" }, user_said: said }, required: ["ids", "user_said"] } });
  return [{ functionDeclarations: decl }];
}
