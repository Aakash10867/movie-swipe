// The feel space, v3 (Dec 23 2026, owner: "I want the dimensions to be pretty intuitive... as much independent as they can
// be", then "Build it"). Pure code (no imports, no network): shared by the feel function and tested with node
// (tests/feel-space.test.mjs).
//
// Eight plain directions, each one idea with one plain word at each end, and each number means exactly its name (no
// correction formula: the v2 formula made "Playful" mean "funnier than its mood", which is why the old names felt off).
// Like Spotify's audio features (valence = happy to sad, energy = calm to intense) and Netflix's tag scales (romance,
// gore, plot resolution), every scale is one idea, rated 1 to 9 against pin films.
// The four maps pair them so the two directions on a map barely move together. Tested Dec 23 on the real Gemini API,
// 128 titles (films and series) asked twice: repeat 0.91-0.98; on each map |r| 0.10 at most:
//   Real-Fantasy x Bright-Dark 0.05 · Slow-Fast x Simple-Complex 0.10 · Not funny-Funny x Not romantic-Romantic 0.06 ·
//   No tears-Tears x Not scary-Scary -0.04.
// Across maps Dark goes with Scary (0.77) and against Funny (-0.63): that's films (most dark films are a bit scary and few
// are funny), so they sit on different maps. Five more scales are asked for the whole watch only, for Usher's asks
// ("nothing violent"): they mostly repeat Dark or Fast (0.71-0.83), so they stay off the maps.

export const SPACE_V = 3;
export const DIRS = ["dark", "fantasy", "pace", "complex", "funny", "romance", "tears", "scary"] as const;
export const EXTRA = ["violent", "tense", "sad", "action", "true"] as const;
// worded and pinned exactly as in the Dec 23 test (the pins are films the model knows well)
export const ASK: Record<string, string> = {
  dark: "Bright to Dark: the overall tone of the story. 1 bright, light-hearted, sunny; 9 dark, grim, bleak. Tone only: a comedy can be dark (In Bruges) and a serious drama can be bright. Not how much violence is shown and not how many laughs. Pins: 1 Paddington 2, 2 Mamma Mia!, 3 Toy Story, 5 Knives Out, 7 Prisoners, 8 No Country for Old Men, 9 Requiem for a Dream",
  fantasy: "Real to Fantasy: how much the story is built on things that cannot exist in real life: superpowers, magic, gods, aliens, monsters, time travel, impossible technology. 1 everything in it could really happen; 9 built on the impossible from start to finish. Not how stylish or far-fetched the plot is: a wild heist that could really happen is still real. Pins: 1 Manchester by the Sea, 1 Knives Out, 2 John Wick, 3 Mission: Impossible - Fallout, 6 Jurassic Park, 7 Inception, 9 Avengers: Endgame, 9 Spirited Away",
  pace: "Slow to Fast: how fast the story and its scenes move. 1 slow (long, quiet scenes, little happens quickly); 9 fast (one event straight after another, constant motion). Pace only: not mood and not tension. Pins: 1 Lost in Translation, 2 My Neighbor Totoro, 2 Manchester by the Sea, 3 Prisoners, 5 Knives Out, 8 Spider-Man: Into the Spider-Verse, 8 Uncut Gems, 9 Mad Max: Fury Road",
  complex: "Simple to Complex: how hard the story is to follow and how much it makes you think: twists, puzzles, layered plots, big ideas. 1 easy to follow with your brain switched off; 9 needs full attention and maybe a rewatch. Not how dark or serious it is. Pins: 1 Superbad, 1 Paddington 2, 2 Mad Max: Fury Road, 3 Toy Story, 5 Knives Out, 8 Arrival, 9 Tenet, 9 Primer",
  funny: "Not funny to Funny: how much it makes you laugh. 1 no laughs at all; 9 laugh-out-loud all the way. Laughs only, not how light or warm it is. Pins: 1 Schindler's List, 1 Mad Max: Fury Road, 2 Coco, 4 Knives Out, 7 Paddington 2, 9 Superbad",
  romance: "Not romantic to Romantic: how much a love story drives it. 1 none at all; 9 the love story is the whole point. Pins: 1 Mad Max: Fury Road, 1 Prisoners, 3 Knives Out, 5 Spider-Man: Into the Spider-Verse, 8 La La Land, 9 Pride & Prejudice (2005)",
  tears: "No tears to Tears: how likely it is to make you cry or choke up (sad or happy tears). Not how dark or how sad the story is in general: a bleak thriller can leave you dry-eyed. Pins: 1 Superbad, 1 Knives Out, 2 Mad Max: Fury Road, 4 Toy Story, 6 La La Land, 8 The Notebook, 9 Coco, 9 Grave of the Fireflies",
  scary: "Not scary to Scary: how much fear, dread or horror it gives you. Fear only, not sadness and not violence. Pins: 1 Paddington 2, 1 La La Land, 2 Knives Out, 4 Jurassic Park, 6 The Silence of the Lambs, 8 The Conjuring, 9 Hereditary",
};
export const ASK_EXTRA: Record<string, string> = {
  violent: "Gentle to Violent: how much violence and gore it shows: fights, killing, blood, injuries. On-screen violence only, not how dark, sad or tense it is. Pins: 1 Paddington 2, 1 La La Land, 2 Manchester by the Sea, 3 Knives Out, 4 Jurassic Park, 7 Mad Max: Fury Road, 8 Kill Bill: Vol. 1, 9 Saving Private Ryan",
  tense: "Relaxed to Tense: how much suspense keeps you on the edge of your seat. 1 relaxed, nothing at stake from moment to moment; 9 nerve-racking the whole way. Pins: 1 Lost in Translation, 1 Mamma Mia!, 3 Paddington 2, 5 Knives Out, 7 Jurassic Park, 9 Uncut Gems, 9 Prisoners",
  sad: "Happy to Sad: how the ending leaves you. 1 happy and glowing; 9 sad, heartbroken or crushed. The ending's aftertaste only. Pins: 1 Paddington 2, 2 Mamma Mia!, 3 Knives Out, 5 The Social Network, 8 Manchester by the Sea, 9 Grave of the Fireflies",
  action: "Little action to Action-packed: how much of it is fights, chases, battles and stunts. Pins: 1 Lost in Translation, 1 Manchester by the Sea, 2 Knives Out, 3 Paddington 2, 6 Jurassic Park, 8 Spider-Man: Into the Spider-Verse, 9 Mad Max: Fury Road",
  true: "Made up to True story: how much it is based on real events or real people. 1 completely invented; 9 a close retelling of real events. Pins: 1 Knives Out, 1 Spirited Away, 3 Titanic (1997), 6 Argo, 8 The Social Network, 9 Schindler's List, 9 Apollo 13",
};
export const MOMENTS = ["start", "peak", "end", "overall"] as const;
export type Spots = Record<(typeof MOMENTS)[number], number[]>;

const r1 = (x: number) => Math.round(x * 10) / 10;
const num9 = (v: unknown) => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? Math.min(9, Math.max(1, n)) : null; };

/** Each map's trail, straight from the plain values (1-9): start, peak, end, and the dot where it leaves you
 *  (40% peak, 40% end, 20% overall, as on the first map since Dec 18). Eight numbers each, in DIRS order. */
export function trailOf(spots: Spots) {
  const dot = spots.peak.map((p, j) => r1(0.4 * p + 0.4 * spots.end[j] + 0.2 * spots.overall[j]));
  return { start: [...spots.start], peak: [...spots.peak], end: [...spots.end], dot };
}

/** One answer from the model (start/peak/end/overall objects keyed by DIRS, the extras in "overall") as a saved feel
 *  space, or null when any of the eight is missing at any moment. Missing extras are left out. */
export function spaceOf(x: any): { v: number; spots: Spots; extra: Record<string, number>; trail: ReturnType<typeof trailOf> } | null {
  const spots = {} as Spots;
  for (const m of MOMENTS) {
    const vs = DIRS.map((k) => num9(x?.[m]?.[k]));
    if (vs.some((v) => v == null)) return null;
    spots[m] = vs.map((v) => r1(v as number));
  }
  const extra: Record<string, number> = {};
  for (const k of EXTRA) { const v = num9(x?.overall?.[k] ?? x?.extra?.[k]); if (v != null) extra[k] = r1(v); }
  return { v: SPACE_V, spots, extra, trail: trailOf(spots) };
}

/** A fresh Gemini reading merged into a saved v3 space (Dec 29 2026, owner: the nightly scoring "needs to keep on going
 *  on... even at a slower pace"). space.gem holds Gemini's own spots and gn how many readings are in it: readings are
 *  averaged up to KEEP (on Dec 19, two readings averaged made the curves steadier: shape .85-.92 -> .89-.98), then each
 *  new one replaces a KEEP-th of the mean, so the scores keep getting refreshed for good. The second AI's spots (chk), when
 *  there, still count one part to Gemini's two. Null when the reading is incomplete (nothing changes). */
export const KEEP = 3;
export function mergeReading(space: any, x: any, w = 1 / 3, at = new Date().toISOString()) {
  const fresh = spaceOf(x); if (!fresh || Number(space?.v) !== SPACE_V) return null;
  const gem: Spots = space.gem ?? space.spots, gn = Math.max(1, Number(space.gn) || 1);
  const k = Math.min(gn, KEEP - 1) + 1;   // the new reading's share is 1/k
  const mix = (a: number[], b: number[]) => a.map((v, j) => r1(v + (b[j] - v) / k));
  const gem2 = {} as Spots; for (const m of MOMENTS) gem2[m] = mix(gem[m], fresh.spots[m]);
  const extra: Record<string, number> = { ...(space.extra ?? {}) };
  for (const [key, v] of Object.entries(fresh.extra)) extra[key] = extra[key] == null ? v : r1(extra[key] + (v - extra[key]) / k);
  const chk = space.chk?.spots as Spots | undefined;
  const spots = {} as Spots;
  for (const m of MOMENTS) spots[m] = chk?.[m]?.length === 8 ? gem2[m].map((g, j) => r1(Math.min(9, Math.max(1, (1 - w) * g + w * chk[m][j])))) : gem2[m];
  return { ...space, spots, extra, trail: trailOf(spots), gem: gem2, gn: Math.min(gn + 1, 99), read_at: at };
}

/** A saved feel space's whole-watch value for one direction or extra, or null. */
export function valueOf(space: any, key: string): number | null {
  if (Number(space?.v) !== SPACE_V) return null;
  const j = (DIRS as readonly string[]).indexOf(key);
  const v = j >= 0 ? space?.spots?.overall?.[j] : space?.extra?.[key];
  return v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v);
}

/** Pearson correlation of two lists (for the checks). */
export function corr(a: number[], b: number[]) {
  const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
  const ma = mean(a), mb = mean(b); let s = 0, sa = 0, sb = 0;
  for (let i = 0; i < a.length; i++) { s += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
  return s / Math.sqrt(sa * sb || 1);
}
