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

// the two map scales, 1 to 9, pinned the same way
export const AXES = {
  heavy: "1 Paddington 2, 3 The Devil Wears Prada, 5 The Dark Knight, 7 The Pursuit of Happyness, 9 Grave of the Fireflies",
  intense: "1 Lost in Translation, 3 Little Women (2019), 5 Knives Out, 7 Gone Girl, 9 Mad Max: Fury Road",
};

// Hidden check films with a known answer: one rides along in every batch. any = at least one of these at 2+;
// heavy / intense = [min, max] for the end spot (with one step of slack added when checked).
export type Check = { title: string; year: number; kind: "film" | "series"; any: string[]; heavy?: [number, number]; intense?: [number, number] };
export const CHECKS: Check[] = [
  { title: "The Hangover", year: 2009, kind: "film", any: ["Funny", "Wild"], heavy: [1, 4] },
  { title: "Schindler's List", year: 1993, kind: "film", any: ["Sad", "Heartbreaking", "Bleak"], heavy: [7, 9] },
  { title: "Pride & Prejudice", year: 2005, kind: "film", any: ["Romantic", "Yearning"], intense: [1, 6] },
  { title: "John Wick", year: 2014, kind: "film", any: ["Thrilling", "Gritty"], intense: [6, 9] },
  { title: "Ratatouille", year: 2007, kind: "film", any: ["Heartwarming", "Joyful", "Cozy", "Uplifting"], heavy: [1, 4] },
  { title: "The Conjuring", year: 2013, kind: "film", any: ["Scary", "Tense", "Eerie"], intense: [6, 9] },
];
