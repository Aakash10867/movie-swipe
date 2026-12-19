// How it feels: the base words, the map scales and the check films (Dec 18 plan, v2 Dec 19).
// Base words are mirrored in app.js (FEEL_WORDS) and usher/feel.js (WORDS) for the emoji and family of a base tile.
// (The v1 reference ladder per word went with the fixed list; the map scales below are still pinned to films.)

// 30 base feelings in 6 families. Since Dec 19 (v2, owner: "allow it to roam freely") the words on screen are free, written
// per title; each free word is tied to its closest base word and family, which Usher's questions and the check films use.
export const FAMILIES: Record<string, string[]> = {
  joy: ["Funny", "Witty", "Joyful", "Cozy", "Uplifting", "Heartwarming"],
  love: ["Romantic", "Tender", "Steamy", "Yearning"],
  sad: ["Sad", "Bittersweet", "Heartbreaking", "Nostalgic", "Bleak", "Dark"],
  fear: ["Tense", "Suspenseful", "Scary", "Eerie", "Disturbing"],
  rush: ["Thrilling", "Epic", "Wild", "Gritty"],
  mind: ["Dreamy", "Mysterious", "Thought-provoking", "Quirky", "Surreal"],
};
export const WORDS = Object.values(FAMILIES).flat();
export const FAMILY_OF: Record<string, string> = Object.fromEntries(Object.entries(FAMILIES).flatMap(([f, ws]) => ws.map((w) => [w, f])));
// what each family covers, for the writer
export const FAM_TEXT = "joy (fun, warmth, comfort), love (romance, closeness), sad (loss, sorrow, longing for what's gone), fear (dread, suspense), rush (excitement, scale, energy), mind (wonder, puzzles, strangeness)";

// The two map scales, 1 to 9, pinned the same way (v2 axes, Dec 19: owner "Switch the map").
// The first map (heavy x intense) moved together at 0.77 across 312 titles; in a test on 80 titles, mood (colour only)
// and energy (pace only), pinned with films that cross the other scale, moved together at 0.05. Field names stay
// heavy / intense in code and data: heavy now means dark, intense now means energy. Funny is a third, hidden scale for
// Usher ("laughs or serious?"); it follows mood (0.77) but catches bright titles that aren't funny and dark ones that are.
// v3 (Dec 19, owner "Let's do slow and fast... it needs to be independent of bright and dark"): the across scale is pace
// only (Slow to Fast), no adrenaline or tension, so tense slow-burns sit on the slow side. On 110 titles it moved with
// dark at -0.04 (the energy wording: 0.25), and dark itself stayed put (0.98 between runs).
export const AXES = {
  heavy: "dark = its emotional colour, how it leaves you feeling: 1 bright, warm and happy; 9 grim, sad or bleak. Colour only, not speed: a fast, loud title can be bright and a slow, quiet one can be dark. Pins: 1 Paddington 2, 2 Spider-Man: Into the Spider-Verse, 5 The Social Network, 8 Saving Private Ryan, 8 Manchester by the Sea, 9 Grave of the Fireflies",
  intense: "pace = how fast the story and its scenes move: 1 slow (long, quiet scenes, time to sit with people, little happens quickly); 9 fast (scenes cut fast, one event straight after another, constant motion). Pace only: not mood and not tension. A dark title can be fast and a bright one slow; a tense slow-burn thriller is still slow, a cheerful chase comedy is still fast. Pins: 1 Lost in Translation, 2 My Neighbor Totoro, 2 Manchester by the Sea, 3 Prisoners, 5 Knives Out, 8 Spider-Man: Into the Spider-Verse, 8 Uncut Gems, 9 Mad Max: Fury Road",
  funny: "funny = how much it makes you laugh: 1 no laughs at all; 9 laugh-out-loud all the way. Pins: 1 Schindler's List, 1 Mad Max: Fury Road, 4 Knives Out, 7 Paddington 2, 8 Deadpool, 9 Superbad",
};
export const AXES_V = 3;

// Hidden check films with a known answer: one rides along in every batch. any = at least one of these at 2+;
// heavy (dark) / intense (energy) = [min, max] for the end spot (with one step of slack added when checked).
export type Check = { title: string; year: number; kind: "film" | "series"; any: string[]; heavy?: [number, number]; intense?: [number, number] };
export const CHECKS: Check[] = [
  { title: "The Hangover", year: 2009, kind: "film", any: ["Funny", "Wild"], heavy: [1, 4] },
  { title: "Schindler's List", year: 1993, kind: "film", any: ["Sad", "Heartbreaking", "Bleak"], heavy: [7, 9] },
  { title: "Pride & Prejudice", year: 2005, kind: "film", any: ["Romantic", "Yearning"], intense: [1, 6] },
  { title: "John Wick", year: 2014, kind: "film", any: ["Thrilling", "Gritty"], intense: [6, 9] },
  { title: "Ratatouille", year: 2007, kind: "film", any: ["Heartwarming", "Joyful", "Cozy", "Uplifting"], heavy: [1, 4] },
  { title: "The Conjuring", year: 2013, kind: "film", any: ["Scary", "Tense", "Eerie"] },
];
