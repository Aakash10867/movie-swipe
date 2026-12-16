import { gfetch, GEMINI_KEYS } from "../_shared/gemini.ts";
// Ranking helpers for the deck function: Gemini embeddings, taste islands (k-means), Thompson sampling, one ranker, MMR.
// Ideas borrowed: two-stage gather-then-rank (YouTube, Netflix), taste islands (Pinterest PinnerSage),
// equal voice per person (Spotify Blend), learning from no's (Stitch Fix), explore/exploit with Thompson sampling.

const GEMINI = GEMINI_KEYS[0] ?? ""; // any configured key; gfetch picks the actual one per call

// ---------- embeddings (same model + fingerprint text as the extras function, so vectors are comparable) ----------
let embedModel: string | null = null;
async function pickEmbedModel() {
  if (embedModel) return embedModel;
  const ids: string[] = [];
  try {
    let page = "";
    do {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}${page ? "&pageToken=" + page : ""}`);
      const d = await r.json();
      for (const m of d.models ?? []) if ((m.supportedGenerationMethods ?? []).includes("embedContent")) ids.push(String(m.name).replace("models/", ""));
      page = d.nextPageToken ?? "";
    } while (page);
  } catch { /* fallback below */ }
  const pref = [/embedding-2/, /embedding-1|embedding-001/, /embedding/];
  for (const re of pref) { const hit = ids.filter((i) => re.test(i) && !/exp|preview/.test(i))[0] ?? ids.find((i) => re.test(i)); if (hit) return (embedModel = hit); }
  return (embedModel = "gemini-embedding-001");
}
export const fingerprintText = (t: any) =>
  `${t.title} (${t.year ?? ""}, ${t.media_type === "tv" ? "series" : "film"}). Genres: ${(t.genres ?? []).join(", ")}.${t.directors?.length ? ` By ${t.directors.slice(0, 2).join(", ")}.` : ""}${t.keywords?.length ? ` Themes: ${t.keywords.slice(0, 12).join(", ")}.` : ""} ${t.overview ?? ""}`.slice(0, 2000);

export function unit(v: number[]) { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); }
export const dot = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
export function parseVec(e: any): number[] | null {
  if (!e) return null;
  if (Array.isArray(e)) return e.map(Number);
  try { return JSON.parse(e); } catch { return null; }
}

// Embeds texts in batches of 20 (paced across the keys by gfetch); returns unit vectors (null where it failed or no key had room).
export async function embed(texts: string[]): Promise<(number[] | null)[]> {
  const out: (number[] | null)[] = texts.map(() => null);
  if (!texts.length || !GEMINI) return out;
  const model = await pickEmbedModel();
  for (let i = 0; i < texts.length; i += 20) {
    const chunk = texts.slice(i, i + 20);
    try {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requests: chunk.map((text) => ({ model: `models/${model}`, content: { parts: [{ text }] }, taskType: "SEMANTIC_SIMILARITY", outputDimensionality: 768 })) }),
      });
      if (!r.ok) { console.error("embed", model, r.status, (await r.text()).slice(0, 400)); if (r.status === 429) break; continue; }
      const d = await r.json();
      (d.embeddings ?? []).forEach((e: any, j: number) => { if (e?.values?.length) out[i + j] = unit(e.values); });
    } catch (e) { console.error("embed", e); }
  }
  return out;
}

// ---------- taste islands: spherical k-means over one person's loved titles ----------
export type Island = { owner: string; centroid: number[]; size: number; members: string[] };
export function kmeans(vecs: { id: string; v: number[] }[], owner: string): Island[] {
  const n = vecs.length;
  if (!n) return [];
  const k = Math.max(1, Math.min(5, Math.floor(n / 8)));
  // k-means++ start
  const cents: number[][] = [vecs[Math.floor(Math.random() * n)].v];
  while (cents.length < k) {
    const d = vecs.map((x) => 1 - Math.max(...cents.map((c) => dot(c, x.v))));
    const sum = d.reduce((a, b) => a + b * b, 0) || 1;
    let r = Math.random() * sum, i = 0;
    for (; i < n - 1; i++) { r -= d[i] * d[i]; if (r <= 0) break; }
    cents.push(vecs[i].v);
  }
  let assign = new Array(n).fill(0);
  for (let it = 0; it < 15; it++) {
    assign = vecs.map((x) => { let b = 0, bs = -2; cents.forEach((c, j) => { const s = dot(c, x.v); if (s > bs) { bs = s; b = j; } }); return b; });
    for (let j = 0; j < k; j++) {
      const m = vecs.filter((_, i) => assign[i] === j);
      if (!m.length) continue;
      const sum = new Array(m[0].v.length).fill(0);
      for (const x of m) for (let d = 0; d < sum.length; d++) sum[d] += x.v[d];
      cents[j] = unit(sum);
    }
  }
  return cents.map((c, j) => ({ owner, centroid: c, size: assign.filter((a) => a === j).length, members: vecs.filter((_, i) => assign[i] === j).map((x) => x.id) }))
    .filter((isl) => isl.size > 0);
}

// Pick islands to gather from: every person gets an equal share, split by island size,
// and an island that recently fed the deck a lot is turned down (so quieter tastes get their turn).
export function sampleIslands(islands: Island[], recent: number[][], howMany: number): Island[] {
  if (!islands.length) return [];
  const owners = [...new Set(islands.map((i) => i.owner))];
  const ownerSize = new Map(owners.map((o) => [o, islands.filter((i) => i.owner === o).reduce((a, i) => a + i.size, 0)]));
  const share = islands.map(() => 0);
  for (const r of recent) { let b = 0, bs = -2; islands.forEach((isl, j) => { const s = dot(isl.centroid, r); if (s > bs) { bs = s; b = j; } }); share[b]++; }
  const tot = recent.length || 1;
  const w = islands.map((isl, j) => (1 / owners.length) * (isl.size / (ownerSize.get(isl.owner) || 1)) / (1 + 3 * share[j] / tot));
  const out: Island[] = [], left = islands.map((_, j) => j);
  while (out.length < howMany && left.length) {
    const sum = left.reduce((a, j) => a + w[j], 0);
    let r = Math.random() * sum, pick = left[0];
    for (const j of left) { r -= w[j]; if (r <= 0) { pick = j; break; } }
    out.push(islands[pick]); left.splice(left.indexOf(pick), 1);
  }
  return out;
}

// ---------- Thompson sampling between two ways of gathering cards ----------
function gamma(a: number): number { // Marsaglia–Tsang, a >= 1
  const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do { const u1 = Math.random(), u2 = Math.random(); x = Math.sqrt(-2 * Math.log(u1 || 1e-9)) * Math.cos(2 * Math.PI * u2); v = 1 + c * x; } while (v <= 0);
    v = v * v * v; const u = Math.random();
    if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
export const betaSample = (hits: number, misses: number) => { const x = gamma(hits + 1), y = gamma(misses + 1); return x / (x + y); };

// ---------- one ranker ----------
export type Ranked = { key: string; vec: number[] | null; arm: "core" | "nearby"; base: number; score?: number };

// like: equal voice per person (each person's closest island), plus closeness to loved titles in this category.
export function scoreAll(cands: Ranked[], o: {
  islands: Island[]; catLoved: number[][]; nos: number[][];
  extra: (c: any) => number; // seen-penalty, quality, AI bonus etc. (already in standard units)
}) {
  const owners = [...new Set(o.islands.map((i) => i.owner))];
  const top3 = (v: number[], set: number[][]) => { if (!set.length) return 0; const s = set.map((x) => dot(v, x)).sort((a, b) => b - a).slice(0, 3); return s.reduce((a, b) => a + b, 0) / s.length; };
  const raw = cands.map((c) => {
    if (!c.vec) return null;
    const isl = owners.length ? owners.reduce((a, ow) => a + Math.max(...o.islands.filter((i) => i.owner === ow).map((i) => dot(c.vec!, i.centroid))), 0) / owners.length : 0;
    const cat = o.catLoved.length >= 3 ? top3(c.vec, o.catLoved) : null;
    const like = cat == null ? isl : 0.6 * cat + 0.4 * isl;
    return { like, no: top3(c.vec, o.nos) };
  });
  const z = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / (xs.length || 1); const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length || 1)) || 1; return (x: number) => (x - m) / sd; };
  const ok = raw.filter(Boolean) as { like: number; no: number }[];
  const zl = z(ok.map((r) => r.like)), zn = z(ok.map((r) => r.no));
  cands.forEach((c, i) => {
    const r = raw[i];
    // a "no" means "not tonight", so it only pulls lightly
    c.score = (r ? zl(r.like) - 0.35 * zn(r.no) : -0.5) + o.extra(c) + c.base;
  });
  return cands;
}

// Maximal marginal relevance: best score first, then each next pick is penalised for being close to what's already picked.
// quotas: how many from each arm; an arm that runs dry is topped up from the other.
export function mmrPick<T extends Ranked>(cands: T[], n: number, quota: { core: number; nearby: number }, lambda = 0.75): T[] {
  const sorted = [...cands].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const rank = new Map(sorted.map((c, i) => [c, 1 - i / Math.max(1, sorted.length - 1)]));
  const out: T[] = [], left = new Set(sorted), q = { ...quota };
  while (out.length < n && left.size) {
    let best: T | null = null, bv = -Infinity;
    const armsOpen = (["core", "nearby"] as const).filter((a) => q[a] > 0 && [...left].some((c) => c.arm === a));
    for (const c of left) {
      if (armsOpen.length && !armsOpen.includes(c.arm)) continue;
      const sim = c.vec ? Math.max(0, ...out.filter((p) => p.vec).map((p) => dot(c.vec!, p.vec!))) : 0.5;
      const v = lambda * (rank.get(c) ?? 0) - (1 - lambda) * sim;
      if (v > bv) { bv = v; best = c; }
    }
    if (!best) break;
    out.push(best); left.delete(best); q[best.arm]--;
  }
  return out;
}
