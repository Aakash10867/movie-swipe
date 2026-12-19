// The second AI (Dec 19 2026). Owner: wrong curves "can't be left to the user", so a second model checks every title.
// Gemma was too busy to rely on (2 of 24 tries answered), so the second model is Qwen on Groq: another company's model,
// on Groq's free plan, so it never touches the Gemini quota. It answers the same feel-space question (eight scales at
// start, peak, end and overall) and its answer counts one part to Gemini's two in the title's curves on all four maps.
// Test on 52 of the 97 test films against an outside reading (Dec 19): feel-space curves, ending error 0.77 -> 0.56 points
// (of 9), start-to-end moves r 0.75 -> 0.80, endings off by 3+ 2 -> 1; first map, error 0.78 -> 0.80, moves 0.76 -> 0.79,
// misses 2 -> 1. Groq's other free model (gpt-oss-120b) was faster but weaker and made the mix worse. Pure helpers, no I/O.
export const CHECK_V = 1;
export const CHECK_W = 1 / 3; // the second model's share
export const CHECK_MODEL = "qwen/qwen3.8-27b";
const MOMENTS = ["start", "peak", "end", "overall"] as const;
type M = (typeof MOMENTS)[number];
type Spot = [number, number];
type Place = { start: Spot; peak: Spot; end: Spot; dot: Spot };

const r1 = (x: number) => Math.round(x * 10) / 10;
const c9 = (x: number) => r1(Math.min(9, Math.max(1, x)));
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n >= 1 && n <= 9 ? n : null; };

/** The second model's answer for one title, as numbers: keys[] at each moment. Null if any value is missing. */
export function readAnswer(x: any, keys: readonly string[]): Record<M, number[]> | null {
  const out = {} as Record<M, number[]>;
  for (const m of MOMENTS) {
    const vs = keys.map((k) => num(x?.[m]?.[k]));
    if (vs.some((v) => v == null)) return null;
    out[m] = vs as number[];
  }
  return out;
}

/** Gemini's spots and the second model's, mixed: (1 - w) Gemini + w second, at every moment and scale. */
export function blendSpots(gem: Record<M, number[]>, chk: Record<M, number[]>, w = CHECK_W): Record<M, number[]> {
  const out = {} as Record<M, number[]>;
  for (const m of MOMENTS) out[m] = gem[m].map((g, j) => c9((1 - w) * g + w * chk[m][j]));
  return out;
}

/** The first map (Bright-Dark, Slow-Fast). place is Gemini's own placement; map is place after the side-by-side refit,
 *  which shifts every spot of a title by the same amount. The mixed placement keeps that shift. mp is the second model's
 *  [mood, pace] at each moment (mood is the same Bright-Dark reading, 1 light to 9 heavy). */
export function blendMap(gemPlace: Place, place: Place, map: Place | null, mp: Record<M, number[]>, w = CHECK_W) {
  const mix = (g: Spot, c: number[]): Spot => [c9((1 - w) * g[0] + w * c[0]), c9((1 - w) * g[1] + w * c[1])];
  const chkDot: Spot = [0.4 * mp.peak[0] + 0.4 * mp.end[0] + 0.2 * mp.overall[0], 0.4 * mp.peak[1] + 0.4 * mp.end[1] + 0.2 * mp.overall[1]];
  const next: Place = { start: mix(gemPlace.start, mp.start), peak: mix(gemPlace.peak, mp.peak), end: mix(gemPlace.end, mp.end), dot: mix(gemPlace.dot, chkDot) };
  const d0 = map ? map.dot[0] - place.dot[0] : 0, d1 = map ? map.dot[1] - place.dot[1] : 0;
  const mv = (s: Spot): Spot => [c9(s[0] + d0), c9(s[1] + d1)];
  return { place: next, map: { start: mv(next.start), peak: mv(next.peak), end: mv(next.end), dot: mv(next.dot) } };
}
