// Room icons — the small tile that stands for a room in the header, the room sheet and the room list.
// A room's icon is rooms.icon: { type: "emoji" | "photo" | "cutout" | "gif" | "sticker", v, still?, char?, by, at } or null.
// null gets a default that never changes for that room: an emoji and a colour picked by hashing the room id
// (the way Slack and Google give every workspace/account a stable colour before you choose one).

// FNV-1a: a tiny, well-spread string hash, so the same room always lands on the same default
export function hash(s) {
  let h = 0x811c9dc5;
  for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

export const DEFAULT_EMOJI = ["🍿", "🎬", "🛋️", "🌙", "🍕", "🎞️", "✨", "🎟️", "📺", "🌮", "🧃", "🫶"];
// soft tile colours (Material/Slack-like mid tones that sit well on the dark header)
export const TILES = ["#5b4fe0", "#d9467a", "#1f9e89", "#e0772f", "#3a7bd5", "#9b51e0", "#c0392b", "#2d9c5a", "#b8860b", "#6d5dfc"];

export const defaultEmoji = (roomId) => DEFAULT_EMOJI[hash(roomId) % DEFAULT_EMOJI.length];
export const tileColor = (roomId) => TILES[hash("c" + roomId) % TILES.length];

// first visible character of a name (emoji-safe via Intl.Segmenter where the browser has it)
export function initial(name) {
  const s = String(name || "?").trim() || "?";
  try { return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)][0].segment.toUpperCase(); }
  catch { return [...s][0].toUpperCase(); }
}

// Google's Noto animated emoji (free, no key): fonts.gstatic.com/s/e/notoemoji/latest/<code>/512.webp
// Hand-picked for a movie-night app; codes checked against the library's catalogue.
export const NOTO = ["1f37f", "1f3ac", "1f4fa", "1f39f_fe0f", "1f389", "1f973", "1f929", "1f60e", "1f602", "1f923", "1f60d",
  "2764_fe0f", "1f495", "1f496", "1f48b", "1f525", "2728", "2b50", "1f47b", "1f480", "1f47d", "1f916", "1f921", "1f913",
  "1f92f", "1f634", "1f984", "1f680", "1f308", "1f43c", "1f98b", "1f355", "1f382", "1f375", "2615", "1f377", "1f942", "1f37b",
  "1f451", "1f48e", "1f52e", "1f388", "1f3c6", "1f4b8"];
export const notoChar = (code) => String.fromCodePoint(...code.split("_").map((h) => parseInt(h, 16)));
export const notoUrl = (code) => `https://fonts.gstatic.com/s/e/notoemoji/latest/${code}/512.webp`;

// what to draw: { kind: "emoji" | "img", v, still, bg }
export function resolve(room) {
  const ic = room?.icon, bg = tileColor(room?.id || "");
  if (ic?.type === "emoji" && ic.v) return { kind: "emoji", v: ic.v, bg };
  // photo: opaque square · cutout: transparent still (sits on the tile colour) · gif: animated as-is · sticker: plays once, then still
  if (["photo", "cutout", "gif", "sticker"].includes(ic?.type) && /^(https:\/\/|blob:)/.test(ic.v || ""))
    return { kind: "img", v: ic.v, still: ic.still || "", sticker: ic.type === "sticker", clear: ic.type !== "photo", bg };
  return { kind: "emoji", v: defaultEmoji(room?.id || ""), bg };
}

// "Preety changed the icon · 2h ago"
export function ago(iso, now = Date.now()) {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (!isFinite(s)) return "";
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  if (s < 86400 * 30) return Math.floor(s / 86400) + "d ago";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// the ▾ hint beside the header icon: full for the first 15 opens, fades out by 20, then gone for good
export const hintOpacity = (opens) => (opens < 15 ? 1 : opens < 20 ? (20 - opens) / 5 : 0);

// tight box around the visible (non-transparent) pixels of RGBA data — used to trim a cut-out before centring it
export function alphaBox(data, w, h, min = 12) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] > min) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
