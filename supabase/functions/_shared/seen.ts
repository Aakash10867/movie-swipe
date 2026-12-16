// The same words as gesture.js SEEN (the app's one set of labels for the three seen-it answers); a test keeps them equal.
// Stored as status "watched" + liked true / null / false; unrated = "We watched it" before anyone rated it.
export const SEEN: Record<string, { icon: string; label: string }> = {
  liked: { icon: "👍", label: "Seen, liked it" },
  meh: { icon: "😐", label: "Seen, meh" },
  disliked: { icon: "👎", label: "Seen, didn't like it" },
};
export const UNRATED = { icon: "👁", label: "Seen, not rated yet" };
export function verdictOf(s: { status?: string; liked?: boolean | null; unrated?: boolean | null } | null | undefined) {
  if (!s || s.status !== "watched") return null;
  return s.liked === true ? "liked" : s.liked === false ? "disliked" : s.unrated ? "unrated" : "meh";
}
// one line for an AI prompt: the app's own label, plus what it means
export function seenLine(s: any): string {
  const v = verdictOf(s);
  return v === "liked" ? "Seen, liked it" : v === "disliked" ? "Seen, didn't like it" : v === "meh" ? "Seen, meh (it was just OK)" : v === "unrated" ? "Seen, not rated yet" : "";
}
