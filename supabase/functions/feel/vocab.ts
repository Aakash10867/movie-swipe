// How it feels: the fixed word list, the reference ladder and the check films (Dec 18 plan).
// Shared by the feel function and mirrored in app.js (FEEL_WORDS) for the emoji and family colour of each tile.

// 30 feelings in 6 families. The list stays fixed; only the few that stand out show on a title.
export const FAMILIES: Record<string, string[]> = {
  joy: ["Funny", "Witty", "Joyful", "Cozy", "Uplifting", "Heartwarming"],
  love: ["Romantic", "Tender", "Steamy", "Yearning"],
  sad: ["Sad", "Bittersweet", "Heartbreaking", "Nostalgic", "Bleak", "Dark"],
  fear: ["Tense", "Suspenseful", "Scary", "Eerie", "Disturbing"],
  rush: ["Thrilling", "Epic", "Wild", "Gritty"],
  mind: ["Dreamy", "Mysterious", "Thought-provoking", "Quirky", "Surreal"],
};
export const WORDS = Object.values(FAMILIES).flat();

// One reference film per level (1 = a touch, 2 = clearly, 3 = very). They stay inside the prompt, never on screen.
export const LADDER: Record<string, [string, string, string]> = {
  Funny: ["Jurassic Park", "Ocean's Eleven", "Superbad"],
  Witty: ["Spider-Man: Homecoming", "Knives Out", "The Grand Budapest Hotel"],
  Joyful: ["The Devil Wears Prada", "Mamma Mia!", "Singin' in the Rain"],
  Cozy: ["Notting Hill", "Chef", "Paddington 2"],
  Uplifting: ["Moneyball", "The Martian", "Hidden Figures"],
  Heartwarming: ["Toy Story", "The Intouchables", "Wonder"],
  Romantic: ["Spider-Man (2002)", "Crazy Rich Asians", "Before Sunrise"],
  Tender: ["Little Women (2019)", "Lost in Translation", "Call Me by Your Name"],
  Steamy: ["Titanic", "Crazy, Stupid, Love", "Fifty Shades of Grey"],
  Yearning: ["Notting Hill", "The Great Gatsby (2013)", "In the Mood for Love"],
  Sad: ["Inside Out", "Marley & Me", "Grave of the Fireflies"],
  Bittersweet: ["Toy Story 3", "Up", "La La Land"],
  Heartbreaking: ["Up", "The Notebook", "Manchester by the Sea"],
  Nostalgic: ["Spider-Man: No Way Home", "Super 8", "Stand by Me"],
  Bleak: ["The Dark Knight", "No Country for Old Men", "Requiem for a Dream"],
  Dark: ["Harry Potter and the Deathly Hallows: Part 2", "The Dark Knight", "Se7en"],
  Tense: ["Jurassic Park", "The Bourne Identity", "Uncut Gems"],
  Suspenseful: ["Knives Out", "Gone Girl", "Rear Window"],
  Scary: ["Jurassic Park", "A Quiet Place", "Hereditary"],
  Eerie: ["Arrival", "The Others", "The Shining"],
  Disturbing: ["Gone Girl", "Joker", "Requiem for a Dream"],
  Thrilling: ["Ocean's Eleven", "The Dark Knight", "Mad Max: Fury Road"],
  Epic: ["The Martian", "Gladiator", "The Lord of the Rings: The Return of the King"],
  Wild: ["Guardians of the Galaxy", "The Wolf of Wall Street", "Everything Everywhere All at Once"],
  Gritty: ["Casino Royale", "The Departed", "City of God"],
  Dreamy: ["The Secret Life of Walter Mitty", "Her", "Spirited Away"],
  Mysterious: ["Sherlock Holmes (2009)", "Knives Out", "Mulholland Drive"],
  "Thought-provoking": ["Inside Out", "The Truman Show", "Arrival"],
  Quirky: ["Paddington", "Little Miss Sunshine", "The Royal Tenenbaums"],
  Surreal: ["Inception", "Eternal Sunshine of the Spotless Mind", "Mulholland Drive"],
};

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
