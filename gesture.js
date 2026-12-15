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

// ---------- throws (Tinder-style): a quick short flick counts, and the card leaves at the finger's speed ----------
export const COMMIT = 100;        // px: a slow drag this far counts as a swipe
export const FLICK = 650;         // px/s: a flick at least this fast counts from FLICK_MIN px
export const FLICK_MIN = 32;
// the direction a released card should go (or null = spring back). dx/dy = how far it was dragged, vx/vy = finger speed
// (px/s) over the last ~100 ms. A flick must head the same way as the drag, so a wobble back doesn't throw it.
export function throwDir(dx, dy, vx = 0, vy = 0) {
  const far = dirOf(dx, dy, COMMIT); if (far) {
    // dragged far but thrown hard back towards the middle: let it come back
    const back = { right: -vx, left: vx, up: vy, down: -vy }[far];
    return back > FLICK ? null : far;
  }
  const d = dirOf(dx, dy, FLICK_MIN); if (!d) return null;
  const v = { right: vx, left: -vx, up: -vy, down: vy }[d];
  return v >= FLICK ? d : null;
}
// how long the throw takes (s): the faster the finger, the quicker it leaves (0.16 to 0.32 s for ~600 px)
export function throwTime(v, dist = 600) {
  const s = Math.abs(v) > 300 ? dist / Math.abs(v) : 0.32;
  return Math.min(0.32, Math.max(0.16, s));
}
// how far towards "counts" a drag is (0..1), for growing the next card and the stamp
export const progress = (dx, dy) => Math.min(1, Math.max(Math.abs(dx), Math.abs(dy)) / COMMIT);
// finger speed in x and y from [{x, y, t}] samples, over the last ~100 ms (px/s)
export function speed2(samples) {
  if (samples.length < 2) return { vx: 0, vy: 0 };
  const last = samples[samples.length - 1];
  let first = samples[0];
  for (const s of samples) if (last.t - s.t <= 100) { first = s; break; }
  const dt = last.t - first.t;
  return dt > 0 ? { vx: (1000 * (last.x - first.x)) / dt, vy: (1000 * (last.y - first.y)) / dt } : { vx: 0, vy: 0 };
}
