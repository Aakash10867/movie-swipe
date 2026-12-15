# Movie Swipe 🍿

Swipe films and series together, see what you both want, and get AI picks that learn your taste.

- **Site:** static HTML/JS on GitHub Pages (`index.html`, `app.js`, `style.css`)
- **Backend:** Supabase project `movie-swipe` (auth, Postgres, realtime) — schema in `supabase/schema.sql`
- **Edge function `deck`:** Gemini recommendations + TMDB lookups (`supabase/functions/deck`)
- **Edge function `labels`:** which of a room's own categories each title is in (many per title): fingerprint match, then one batched Gemini check. A category chip shows only its own cards; ✨ Any is unaffected; swipes never change labels
- **Edge function `title-info`:** the swipe card's two extra screens: `credits` (director, writers and top cast with TMDB photos, for ⓘ Info) and `similar` (the "More like this" deck: TMDB recommendations plus the closest titles already stored, up to 25, earlier swipes included; answers at once with light cards from TMDB's list, finishes details and order in the background, keeps each list a week in `similar_cache`; `mode: "peek"` is the read-only load-ahead). Reuses `deck/meta.ts` and `deck/rank.ts`
- **Data:** TMDB (posters, details, where to stream in India)

Swipe: → want · ← not interested · ↑ watched (then 👍/👎) · ↓ maybe (labels sit on the card edges; arrow keys work on a computer). Tap a card for the full summary. Undo appears for 8 s after each swipe; Usher is the 🎤 in the header. Usher's wall starts empty: what you first say fills it with up to 100 posters (titles already agreed on go first with a small mark: the room's matches in Movie Night, your Want and Maybe list in Just Me; then the closest fits in the app, then fresh ones from outside it; "anything good" fills the rest from taste; "pick from our matches" uses only those), 3 columns, loading one by one. Then each answer, tapped or spoken, cuts the wall at once until the best 3 plus a surprise are left (usher/funnel.js; in Movie Night a title goes only when nobody chose its answer).

Room icon: the header shows only the room's icon; tap it for the room sheet (switch rooms, settings), tap the big icon to change it — Emoji, **Ours** (the room's own cut-out stickers, photos and GIFs; ＋ adds, long-press removes), Stickers (Noto animated emoji + GIPHY search). Background removal runs on the phone (@imgly/background-removal).

Secrets on the edge function: `TMDB_TOKEN`, `GEMINI_API_KEY` plus optional `GEMINI_API_KEY_2`…`GEMINI_API_KEY_5` (each from a different Google Cloud project — every Gemini call rotates through them and moves to the next key on a 429; see `supabase/functions/_shared/gemini.ts`), optional `GEMINI_MODEL`; `extras` optionally takes `GIPHY_KEY` for sticker search.

## How things move
- `moves.js` is the app's one set of moves, named by kind: **open/close** (ⓘ details, things appearing in place), **sheet** (every bottom panel slides up; drag the grab bar or title down, or flick, to close; closing always stops a trailer), **grow** (See all and the rows at the bottom of Matches slide open and shut) and **press** (buttons dip under the finger, in `style.css`). Use these instead of new one-off timings.
- The springs come from Motion (motion.dev, MIT), kept in the repo as `vendor/motion.js` (only `animate` + `stagger`, about 31 KB gzipped) so it is on the phone with the app; the public CDN copy is the fallback, then the browser's own animations.
- Load ahead: about a second after a card reaches the top, its More like this list, trailer link and picture, cast, backdrop and first faces are fetched, so ▶ Trailer and ⓘ open ready. The YouTube player only loads on the tap.

## Opening fast
- `index.html` paints the last screen from the phone's storage (the saved cards, `snap`) before any code loads; `app.js` redraws it a moment later and never waits for the sign-in refresh to show it.
- `sw.js` keeps the app's own files on the phone and serves every open from that copy. A few seconds after opening, the page asks it to check GitHub; if any file changed, the whole set is saved as a new copy and used from the next open (a page left in the background reloads onto it when you come back after 5+ minutes). Add any new file the app loads to `FILES` in `sw.js`.
- Ways out: open the app with `?fresh=1`, tap **Stuck? Reload fresh** (shows if the code hasn't started after 12 s), or set `OFF = true` in `sw.js` and push (the kill switch: phones drop the saved copy on their next open).
- The APK shows the logo on the dark background while Chrome starts (splash, `android/app/src/main/res/drawable-xxhdpi/splash.png`).

## Android app
GitHub Actions builds a Trusted Web Activity APK on every change under `android/` and publishes it to the
**apk-latest** release: https://github.com/Aakash10867/movie-swipe/releases/tag/apk-latest

To hide the small address bar in the app, create a repo named `aakash10867.github.io` containing
`.well-known/assetlinks.json` with:
```json
[{"relation":["delegate_permission/common.handle_all_urls"],
  "target":{"namespace":"android_app","package_name":"io.github.aakash10867.movieswipe",
  "sha256_cert_fingerprints":["F7:E3:1D:D9:B6:E4:E8:94:C7:16:83:8C:98:8A:E3:48:82:E7:7B:BD:94:B8:E2:B8:19:A1:76:3B:21:CC:7C:49"]}}]
```
