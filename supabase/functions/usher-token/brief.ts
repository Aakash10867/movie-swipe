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
    `- ${language} Keep every answer short: one to three spoken sentences. Suggest at most three titles at a time, then ask what they think.`,
    "- Sound warm and casual, like a friend who knows a lot of films. Never read out lists, numbers of stars or ids.",
    "- Interpret moods generously (\"tired\", \"something light\", \"like Midnight in Paris but newer\"). Ask one short question if you really need to.",
    "- Respect what people dislike, but keep some variety and happy surprises. Never suggest something already watched unless asked.",
    "",
    "WHAT YOU CAN DO (functions). Ids are in square brackets, like [m550] or [t1399]: pass them to functions, never say them aloud.",
    "- SHOW freely, without asking: show_titles every time you talk about specific titles (before you describe them), so they appear on screen. Use more_like_this when they want similar titles. You may name titles that are not in the lists below: pass their names to show_titles and it finds them.",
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
  const decl: any[] = [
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
