// Movie Swipe "topics": what each person has been into lately, as a short list of themes.
// Method: weighted log-odds with an informative Dirichlet prior (Monroe, Colaresi & Quinn, "Fightin' Words", 2008) —
// the standard way to find the words that set one group of documents apart from another. Here the two groups are a
// person's yes-swipes and no-swipes, the "words" are a title's TMDB themes and genres, and the prior is how common
// each theme is across every title the room has seen (so "friendship", which is everywhere, doesn't top the list).
// Plain maths, no AI; shared shape with mix.js.

// TMDB keywords that describe production, not taste
const STOP = new Set(["based on novel or book", "based on comic", "based on manga", "based on young adult novel", "sequel", "prequel", "remake",
  "live action remake", "duringcreditsstinger", "aftercreditsstinger", "woman director", "independent film", "3d", "short film", "duplicate",
  "shot", "relationship", "love", "friendship", "family", "man", "woman", "aftercredits stinger", "based on play or musical", "anthology",
  "based on video game", "spin off", "reboot", "soundtrack", "miniseries", "tv movie", "remake of foreign film", "lgbt", "gay theme", "lesbian"]);

// TMDB's tone tags, folded into a few mood words people actually say
const TONE = {
  enthusiastic: "feel-good", joyful: "feel-good", cheerful: "feel-good", hopeful: "feel-good", lighthearted: "feel-good", "feel-good": "feel-good",
  amused: "funny", hilarious: "funny", witty: "funny", absurd: "funny", playful: "funny",
  inspirational: "inspiring", inspiring: "inspiring", admiring: "inspiring", empowering: "inspiring",
  suspenseful: "suspense", tense: "suspense", intense: "suspense", ominous: "dark", grim: "dark", bleak: "dark", dark: "dark",
  romantic: "romantic", tender: "romantic", sentimental: "emotional", melancholy: "emotional", sad: "emotional", "heartfelt": "emotional",
  nostalgic: "nostalgic", whimsical: "whimsical", magical: "whimsical", "thought-provoking": "thought-provoking", "philosophical": "thought-provoking",
  exhilarated: "thrilling", exciting: "thrilling", awestruck: "epic", epic: "epic", "mind-bending": "mind-bending",
};
export const topicName = (s) => { const k = String(s).toLowerCase().trim(); return TONE[k] || k; };
// a title's themes: its genres plus the TMDB keywords that read like a taste (no places, no production notes)
export function topicsOf(t) {
  const kw = (t.keywords || []).map(topicName).filter((k) => k.length >= 3 && k.length <= 28 && !k.includes(",") && !k.includes("(") && !STOP.has(k));
  return [...new Set([...(t.genres || []).map(topicName), ...kw])];
}
// a chip someone typed ("heist") also matches longer TMDB themes ("heist movie", "bank heist")
export const hasTopic = (t, topic) => topicsOf(t).some((k) => k === topic || (topic.length >= 4 && k.includes(topic)));

// how much a swipe counts: a "no" means "not tonight", so it pulls lightly; older swipes fade (half-life 90 days)
function weightOf(s) {
  const fade = Math.pow(0.5, Math.max(0, (Date.now() - new Date(s.updated_at || Date.now()).getTime()) / 864e5) / 90);
  if (s.status === "want") return [1 * fade, 0];
  if (s.status === "maybe") return [0.5 * fade, 0];
  // "Seen, meh" (and not rated yet) is neutral: it was just OK, so it says nothing about the topic
  if (s.status === "watched") return s.liked === false ? [0, 1 * fade] : s.liked ? [1 * fade, 0] : [0, 0];
  if (s.status === "no") return [0, 0.5 * fade];
  return [0, 0];
}

// swipes: one person's swipe rows; titleOf(id) → title; catalogue: every title the room has seen (the prior)
// returns [{ topic, z, n }] best first: z = how strongly this sets their yeses apart, n = titles they said yes to with it
export function learnTopics(swipes, titleOf, catalogue, { alpha0 = 30, minN = 2, max = 8 } = {}) {
  const prior = new Map(); let pTot = 0;
  for (const t of catalogue) for (const k of topicsOf(t)) { prior.set(k, (prior.get(k) || 0) + 1); pTot++; }
  const yes = new Map(), no = new Map(), n = new Map(); let nYes = 0, nNo = 0;
  for (const s of swipes) {
    const t = titleOf(s.title_id); if (!t) continue;
    const [wy, wn] = weightOf(s); if (!wy && !wn) continue;
    for (const k of topicsOf(t)) {
      if (wy) { yes.set(k, (yes.get(k) || 0) + wy); nYes += wy; n.set(k, (n.get(k) || 0) + 1); }
      if (wn) { no.set(k, (no.get(k) || 0) + wn); nNo += wn; }
    }
  }
  if (!nYes || !pTot) return [];
  const out = [];
  for (const [k, y] of yes) {
    if ((n.get(k) || 0) < minN) continue;
    const a = alpha0 * ((prior.get(k) || 1) / pTot), b = no.get(k) || 0;
    const d = Math.log((y + a) / (nYes + alpha0 - y - a)) - Math.log((b + a) / (nNo + alpha0 - b - a));
    const z = d / Math.sqrt(1 / (y + a) + 1 / (b + a));
    if (z > 0.5) out.push({ topic: k, z, n: n.get(k) });
  }
  return out.sort((p, q) => q.z - p.z).slice(0, max);
}

// "heists, time loops and comedy"
export const listText = (xs) => xs.length <= 1 ? (xs[0] || "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;
