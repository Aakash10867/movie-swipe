// The feel space (Dec 19 2026, owner: "Make them independent", then "This is good, we'll build it").
// Pure code (no imports, no network): shared by the feel function and tested with node (tests/feel-space.test.mjs).
//
// Every scored title gets eight directions. Two are the map's own (Mood = Bright to Dark, Pace = Slow to Fast) and stay
// exactly as the map shows them. Laughs comes from the hidden funny score. Five are new, rated by Gemini on 1-9 scales
// pinned to films (SCALES below): Edge, Heart, Mind, Romance, World.
// The plain scales move together in real films (rough films mostly leave you heavy: 0.69), so a fixed formula turns them
// into the independent set closest to them: the six are first freed of what Mood and Pace already say (least squares),
// then made independent of each other by symmetric (Lowdin) whitening, which changes each one as little as possible.
// Laughs and Edge move most: they become "playful for its mood" and "rougher than its mood" (the dark-comedy signal).
// Tested Dec 19 on 272 titles: on 150 titles the formula never saw, 27 of 28 pairs moved together less than 0.3
// (plain scales: up to 0.83); a fresh third Gemini run put each direction back in the same place at 0.81-0.97.
// The formula is fitted on the whole scored catalogue and kept in server_keys('feel_space'); z is in catalogue
// standard deviations (0 = a typical title).

export const SPACE_V = 2; // v2 (Dec 19, owner: "Build it"): start / peak / end on six directions, so every map has a trail
export const DIRS = ["mood", "pace", "laughs", "edge", "heart", "mind", "romance", "world"] as const;
// the five new scales, worded and pinned as in the Dec 19 test (the pins are films the model knows well)
export const SCALES: Record<string, string> = {
  edge: "how harsh and rough it is along the way: violence, gore, cruelty, crude or savage humour, grim subject matter. 1 gentle and wholesome; 9 brutal or savage. Not how it leaves you: a feel-good film can be very rough and a sad one gentle. Pins: 1 Paddington 2, 1 My Neighbor Totoro, 2 Manchester by the Sea, 4 Knives Out, 5 Superbad, 8 John Wick, 9 Saving Private Ryan",
  heart: "how much it moves you: a lump in the throat, tears (sad or happy), being touched or lifted. Not how dark or how funny: a bright film can move you a lot and a bleak one hardly at all. Pins: 1 John Wick, 1 Superbad, 3 Knives Out, 5 Paddington 2, 8 The Shawshank Redemption, 9 Coco, 9 Schindler's List",
  mind: "how much it makes you think or puzzle: twists, mysteries, ideas, needing full attention. 1 switch your brain off; 9 your head is busy the whole way. Not how dark or tense. Pins: 1 Superbad, 1 Paddington 2, 3 John Wick, 6 Knives Out, 8 Arrival, 9 Inception",
  romance: "how much a love story drives it: 1 none at all; 9 the love story is the whole point. Pins: 1 Mad Max: Fury Road, 1 Prisoners, 3 Knives Out, 5 Spider-Man: Into the Spider-Verse, 8 La La Land, 9 Pride & Prejudice (2005)",
  world: "how far its world is from everyday life: 1 it could happen next door, today; 9 magic, fantasy, space or dreamlike strangeness. Pins: 1 Manchester by the Sea, 2 Knives Out, 4 John Wick, 6 Spider-Man: Into the Spider-Verse, 8 Inception, 9 Spirited Away",
};
export const NEW = Object.keys(SCALES);
// v2 asks all eight scales at three moments and overall, worded exactly as in the Dec 19 trail test (25 titles asked
// twice: each moment back in the same place at 0.79-0.99). Mood and pace are asked for context only: the first map keeps
// its own trail. The six trail directions come back in TRAIL order; "funny" is the asked key for Laughs.
export const ASK: Record<string, string> = {
  mood: "how it leaves you feeling when it ends: 1 light, warm and happy; 9 heavy, sad or bleak. The aftertaste only: not how violent, crude or rough it is along the way (a gory comedy can leave you grinning). Pins: 1 Paddington 2, 2 Spider-Man: Into the Spider-Verse, 3 Superbad, 5 The Social Network, 8 Manchester by the Sea, 9 Grave of the Fireflies",
  pace: "how fast the story and its scenes move: 1 slow (long, quiet scenes, little happens quickly); 9 fast (one event straight after another, constant motion). Pace only: not mood and not tension. Pins: 1 Lost in Translation, 2 My Neighbor Totoro, 2 Manchester by the Sea, 3 Prisoners, 5 Knives Out, 8 Spider-Man: Into the Spider-Verse, 8 Uncut Gems, 9 Mad Max: Fury Road",
  funny: "how much it makes you laugh: 1 no laughs at all; 9 laugh-out-loud all the way. Laughs only, not how light or warm it is. Pins: 1 Schindler's List, 1 Mad Max: Fury Road, 2 Coco, 4 Knives Out, 7 Paddington 2, 9 Superbad",
  ...SCALES,
};
export const TRAIL_KEYS = ["funny", ...NEW]; // laughs, edge, heart, mind, romance, world (DIRS 2-7)
export const MOMENTS = ["start", "peak", "end", "overall"] as const;
export type Spots = Record<(typeof MOMENTS)[number], number[]>;

/** Each map's trail in the independent directions: the map sits where the title's eight directions put it (z), and moves
 *  through the watch by each direction's own change on its plain scale (catalogue SDs), so a change in mood or pace never
 *  drags another map. dot = 40% peak, 40% end, 20% overall, as on the first map. Six numbers each, DIRS 2-7. */
export function trailOf(w: Weights, z: number[], spots: Spots) {
  const at = (m: "start" | "peak" | "end") => spots[m].map((v, j) => z[2 + j] + (v - spots.overall[j]) / w.sd[2 + j]);
  const start = at("start"), peak = at("peak"), end = at("end");
  const dot = peak.map((p, j) => 0.4 * p + 0.4 * end[j] + 0.2 * z[2 + j]);
  const r2 = (a: number[]) => a.map((v) => Math.round(v * 100) / 100);
  return { start: r2(start), peak: r2(peak), end: r2(end), dot: r2(dot) };
}

export type Weights = { v: number; n: number; mu: number[]; sd: number[]; B: number[][]; T: number[][]; at?: string };

const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;

/** Eigen pairs of a small symmetric matrix (Jacobi rotations): values and columns of vectors. */
export function eigSym(A0: number[][]): { values: number[]; vectors: number[][] } {
  const n = A0.length, A = A0.map((r) => [...r]), V = A0.map((_, i) => A0.map((_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(A[p][q]) < 1e-15) continue;
      const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
      for (let k = 0; k < n; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < n; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
    }
  }
  return { values: A.map((r, i) => r[i]), vectors: V };
}
const solve2 = (M: number[][], b: number[]) => { // 2x2 system
  const d = M[0][0] * M[1][1] - M[0][1] * M[1][0] || 1e-12;
  return [(b[0] * M[1][1] - M[0][1] * b[1]) / d, (M[0][0] * b[1] - b[0] * M[1][0]) / d];
};

/** Fit the formula on rows of the 8 plain values, in DIRS order (mood, pace, laughs, edge, heart, mind, romance, world). */
export function fitSpace(rows: number[][]): Weights {
  const n = rows.length, k = 8;
  const mu = Array.from({ length: k }, (_, j) => mean(rows.map((r) => r[j])));
  const sd = Array.from({ length: k }, (_, j) => Math.sqrt(mean(rows.map((r) => (r[j] - mu[j]) ** 2))) || 1);
  const Z = rows.map((r) => r.map((v, j) => (v - mu[j]) / sd[j]));
  // B: the part of each of the six that Mood and Pace explain (2 x 6)
  const AtA = [[0, 0], [0, 0]];
  for (const z of Z) { AtA[0][0] += z[0] * z[0]; AtA[0][1] += z[0] * z[1]; AtA[1][0] += z[1] * z[0]; AtA[1][1] += z[1] * z[1]; }
  const B = [[], []] as number[][];
  for (let j = 2; j < k; j++) {
    const b = [0, 0]; for (const z of Z) { b[0] += z[0] * z[j]; b[1] += z[1] * z[j]; }
    const [b0, b1] = solve2(AtA, b); B[0].push(b0); B[1].push(b1);
  }
  const E = Z.map((z) => z.slice(2).map((v, j) => v - z[0] * B[0][j] - z[1] * B[1][j]));
  const C = Array.from({ length: 6 }, (_, a) => Array.from({ length: 6 }, (_, b) => mean(E.map((e) => e[a] * e[b]))));
  const { values, vectors } = eigSym(C);
  // T = V diag(1/sqrt(w)) V'  (symmetric whitening: the independent set closest to the six)
  const T = Array.from({ length: 6 }, (_, a) => Array.from({ length: 6 }, (_, b) =>
    values.reduce((s, w, m) => s + vectors[a][m] * vectors[b][m] / Math.sqrt(Math.max(w, 1e-6)), 0)));
  return { v: SPACE_V, n, mu, sd, B, T };
}

/** A title's eight independent directions (catalogue standard deviations), from its 8 plain values. */
export function applySpace(w: Weights, x: number[]): number[] {
  const z = x.map((v, j) => (v - w.mu[j]) / w.sd[j]);
  const e = z.slice(2).map((v, j) => v - z[0] * w.B[0][j] - z[1] * w.B[1][j]);
  const o = w.T.map((row) => row.reduce((s, t, b) => s + t * e[b], 0));
  return [z[0], z[1], ...o].map((v) => Math.round(v * 100) / 100);
}

/** The 8 plain values of a saved feel, or null when something is missing. */
export function plainOf(feel: any): number[] | null {
  const dot = feel?.map?.dot ?? feel?.place?.dot, raw = feel?.space?.raw, funny = Number(feel?.funny);
  if (!Array.isArray(dot) || !raw || !Number.isFinite(funny)) return null;
  const vals = [Number(dot[0]), Number(dot[1]), funny, ...NEW.map((k) => Number(raw[k]))];
  return vals.every(Number.isFinite) ? vals : null;
}

/** Pearson correlation of two lists (for the checks). */
export function corr(a: number[], b: number[]) {
  const ma = mean(a), mb = mean(b); let s = 0, sa = 0, sb = 0;
  for (let i = 0; i < a.length; i++) { s += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
  return s / Math.sqrt(sa * sb || 1);
}
