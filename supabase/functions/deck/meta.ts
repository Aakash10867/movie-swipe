// Extra TMDB details for a title: seasons, cast & director, franchise (collection) order, age rating, keywords.
// Pure parsing helpers; the deck function does the fetching.

// Age rating, shown Indian-style. India's own rating first, else the US/UK one mapped to its nearest Indian equivalent.
const US_TO_IN: Record<string, string> = {
  G: "U", PG: "UA 7+", "PG-13": "UA 13+", R: "A", "NC-17": "A",
  "TV-Y": "U", "TV-Y7": "U", "TV-G": "U", "TV-PG": "UA 7+", "TV-14": "UA 16+", "TV-MA": "A",
};
const GB_TO_IN: Record<string, string> = { U: "U", PG: "UA 7+", "12": "UA 13+", "12A": "UA 13+", "15": "UA 16+", "18": "A", R18: "A" };
export function certOf(d: any, media: "movie" | "tv"): string | null {
  const list: { c: string; v: string }[] = media === "movie"
    ? (d.release_dates?.results ?? []).map((r: any) => ({ c: r.iso_3166_1, v: (r.release_dates ?? []).map((x: any) => x.certification).find(Boolean) ?? "" }))
    : (d.content_ratings?.results ?? []).map((r: any) => ({ c: r.iso_3166_1, v: r.rating ?? "" }));
  const of = (cc: string) => list.find((x) => x.c === cc && x.v)?.v?.trim();
  const inn = of("IN"); if (inn) return inn.replace(/^U\/A/, "UA");
  const us = of("US"); if (us && US_TO_IN[us]) return US_TO_IN[us];
  const gb = of("GB"); if (gb && GB_TO_IN[gb]) return GB_TO_IN[gb];
  return null;
}

// "Nothing awkward" uses this: an adult rating, or TMDB keywords that point at explicit scenes
const MATURE_KW = new Set(["sex scene", "nudity", "female nudity", "male nudity", "explicit sex", "sexual content", "erotic movie", "erotica",
  "erotic thriller", "softcore", "orgy", "threesome", "bdsm", "sex comedy", "graphic sex", "full frontal nudity", "nude scene"]);
export const isMature = (cert: string | null, keywords: string[]) => cert === "A" || cert === "S" || keywords.some((k) => MATURE_KW.has(k));

export function castOf(d: any, media: "movie" | "tv") {
  const credits = media === "movie" ? d.credits : d.aggregate_credits;
  const cast = (credits?.cast ?? []).slice().sort((a: any, b: any) => (a.order ?? 99) - (b.order ?? 99)).slice(0, 6).map((p: any) => p.name);
  const directors = media === "movie"
    ? (d.credits?.crew ?? []).filter((c: any) => c.job === "Director").map((c: any) => c.name).slice(0, 2)
    : (d.created_by ?? []).map((c: any) => c.name).slice(0, 2);
  return { cast_names: cast, directors };
}

export const keywordsOf = (d: any) => ((d.keywords?.keywords ?? d.keywords?.results ?? []) as any[]).map((k) => String(k.name).toLowerCase()).slice(0, 25);

// series: how many seasons, ended or still running, when the latest season started, when the next episode airs
export function seasonsOf(d: any) {
  const today = new Date().toISOString().slice(0, 10);
  const aired = (d.seasons ?? []).filter((s: any) => s.season_number > 0 && s.air_date && s.air_date <= today);
  return {
    seasons: aired.length || d.number_of_seasons || null,
    show_status: d.status ?? null,
    season_air: aired.length ? aired.map((s: any) => s.air_date).sort().at(-1) : null,
    next_air: d.next_episode_to_air?.air_date ?? null,
  };
}

// franchise: parts in release order (only released ones count)
export type Part = { id: number; title: string; date: string };
export function partsOf(collection: any): Part[] {
  const today = new Date().toISOString().slice(0, 10);
  return (collection?.parts ?? []).filter((p: any) => p.release_date && p.release_date <= today)
    .map((p: any) => ({ id: p.id, title: p.title, date: p.release_date })).sort((a: Part, b: Part) => a.date.localeCompare(b.date));
}
