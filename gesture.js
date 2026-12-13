// Which way a card is being swiped, from the drag vector alone (a "marking menu": the direction picks the
// option, so nobody has to reach the top corners). Left/right/down keep their old 45° boundaries; the up
// cone is split three ways: straight up = "meh" (the widest, easiest slice), leaning right = liked it,
// leaning left = not for me (right = yes, left = no, same as the rest of the deck).
export const MEH_DEG = 18; // within ±18° of straight up → meh

export function dirOf(dx, dy, th) {
  if (Math.abs(dx) >= Math.abs(dy)) return dx > th ? "right" : dx < -th ? "left" : null;
  return dy < -th ? "up" : dy > th ? "down" : null;
}

// "liked" | "meh" | "nope" for an upward drag; null otherwise
export function seenVerdict(dx, dy, th = 0) {
  if (dirOf(dx, dy, th) !== "up") return null;
  const deg = Math.atan2(dx, -dy) * 180 / Math.PI; // 0 = straight up, + = leaning right
  return Math.abs(deg) <= MEH_DEG ? "meh" : deg > 0 ? "liked" : "nope";
}

// verdict → the stored `liked` value (true / false / null = seen, no opinion)
export const VERDICT_LIKED = { liked: true, nope: false, meh: null };
