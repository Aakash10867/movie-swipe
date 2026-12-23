# Movie Swipe 🍿

Swipe films and series together, see what you both want, and get AI picks that learn your taste.

- **Site:** static HTML/JS on GitHub Pages (`index.html`, `app.js`, `style.css`)
- **Backend:** Supabase project `movie-swipe` (auth, Postgres, realtime) — schema in `supabase/schema.sql`
- **Edge function `deck`:** Gemini recommendations + TMDB lookups (`supabase/functions/deck`)
- **Edge function `labels`:** which of a room's own categories each title is in (many per title): fingerprint match, then one batched Gemini check. A category chip shows only its own cards; ✨ Any is unaffected; swipes never change labels
- **Edge function `title-info`:** the swipe card's two extra screens: `credits` (director, writers and top cast with TMDB photos, for ⓘ Info) and `similar` (the "More like this" deck: TMDB recommendations plus the closest titles already stored, up to 25, earlier swipes included; answers at once with light cards from TMDB's list, finishes details and order in the background, keeps each list a week in `similar_cache`; `mode: "peek"` is the read-only load-ahead). Reuses `deck/meta.ts` and `deck/rank.ts`
- **Data:** TMDB (posters, details, where to stream in India)
- **Edge function `feel`:** how a title feels to watch (Feel on every card): free feeling words, the Bright to Dark × Slow to Fast map with its start, peak and end, a hidden funny score, and the **feel space** (`feel/space.ts`): all eight 1-9 scales at start, peak, end and overall (`feel.space.spots`), scored 5 titles a call at night, turned into eight independent directions (`feel.space.z`) by a formula refitted each morning on the whole catalogue (`server_keys` `feel_space`), plus a trail for each map (`feel.space.trail`). Until 150 titles are scored here the formula comes from the 272 Dec 19 test titles; it is refitted each morning as more are scored. A title opened in Feel with no feel space yet is scored on the tap (`space_now`, one call), its three maps pulsing meanwhile. Feel swipes through four maps like Instagram photos: Feel, Tone (Playful-Earnest × Gentle-Savage), Heart & head (Moving-Dry × Easy-Puzzling) and Story (Fantasy-Real × No romance-Romantic), each with its start ring, trail and dot (cloud from the `feel_space_dots` RPC). Usher asks one direction at a time with tap answers, each shown beside a film you liked (`usher/feel.js` `dirQuestion`). **Second AI** (`feel/second.ts`): Qwen on Groq's free plan (secret `GROQ_API_KEY`, never the Gemini quota) answers the same feel-space question for every scored title, 2 titles every 15 minutes at any hour, about 190 a day (`checkRound`; admin `check`), and counts one part to Gemini's two in all four maps' curves; Gemini's own answers stay in `feel.space.gem` and `feel.place_gem`, the second model's in `feel.space.chk`

Swipe: → want · ← not interested · ↑ watched (then 👍/👎) · ↓ maybe (labels sit on the card edges; arrow keys work on a computer). Tap a card for the full summary. Undo appears for 8 s after each swipe; Usher is the 🎤 in the header. Usher's wall starts empty: what you first say fills it with up to 100 posters (titles already agreed on go first with a small mark: the room's matches in Movie Night, your Want and Maybe list in Just Me; then the closest fits in the app, then fresh ones from outside it; "anything good" fills the rest from taste; "pick from our matches" uses only those), 3 columns, loading one by one. Then each answer, tapped or spoken, moves titles forward or back at once; nothing is removed, titles further back stay on the wall dimmed and can come forward again, and new titles that fit what was learned join along the way (usher/funnel.js; in Movie Night a title moves back only when nobody chose its answer). The questions are written for that wish and your taste, any number of them; when the top 3 clearly lead Usher offers them, and you can keep going. Questions shown and answers are kept in usher_steps.

Room icon: the header shows only the room's icon; tap it for the room sheet (switch rooms, settings), tap the big icon to change it — Emoji, **Ours** (the room's own cut-out stickers, photos and GIFs; ＋ adds, long-press removes), Stickers (Noto animated emoji + GIPHY search). Background removal runs on the phone (@imgly/background-removal).

Secrets on the edge function: `TMDB_TOKEN`, `GEMINI_API_KEY` plus optional `GEMINI_API_KEY_2`…`GEMINI_API_KEY_5` (each from a different Google Cloud project — every Gemini call rotates through them and moves to the next key on a 429; see `supabase/functions/_shared/gemini.ts`), optional `GEMINI_MODEL`; `extras` optionally takes `GIPHY_KEY` for sticker search.

## How things move
- `moves.js` is the app's one set of moves, named by kind: **open/close** (ⓘ details, things appearing in place), **sheet** (every bottom panel slides up; drag the grab bar or title down, or flick, to close; closing always stops a trailer), **grow** (See all and the rows at the bottom of Matches slide open and shut) and **press** (buttons dip under the finger, in `style.css`). Use these instead of new one-off timings.
- The springs come from Motion (motion.dev, MIT), kept in the repo as `vendor/motion.js` (only `animate` + `stagger`, about 31 KB gzipped) so it is on the phone with the app; the public CDN copy is the fallback, then the browser's own animations.
- Load ahead: about a second after a card reaches the top, its More like this list, trailer link and picture, cast, backdrop and first faces are fetched, so ▶ Trailer and ⓘ open ready. The YouTube player only loads on the tap.
- Big-app touches (borrowed from Tinder, Material 3, iOS and NN/g; all calmer or off when the phone asks for reduced motion):
  - **Swipe deck:** a quick flick counts as a swipe even when short; the card leaves at the speed it was thrown; the next card grows as you drag; a tick of feel when you cross the line; a springy snap back.
  - **Feel:** `buzz(kind)` gives the same short tick for the same kind of touch (tick, select, light, confirm, match); never long buzzes.
  - **Press:** posters, chips, faces, search rows and tab icons give a little under the finger, after a short pause so a scroll doesn't flash them.
  - **Posters:** fade in as they arrive (ones already seen show at once); tapping one on Matches, Library or See all flies it into the details panel and back on close (`flyPoster`/`flyBack`).
  - **Lists:** Matches and Library glide into their new order when a mood chip or Move to changes them (`flip`); Library chips fade the new list in; tapping the open tab again scrolls to the top; tabs fade through.
  - **Waiting:** shimmering shapes instead of "Loading…" (cast, More like this, a person's titles, search); a mood that takes a while gets a bar that fills over the usual time.
  - **Notes:** a card above the tab bar that can be swiped away; errors in plain words (`friendly(e)`), with Try again in search; an offline strip at the top.
  - **Match moment:** the title pops, the poster springs up and hearts burst out.
  - **Gestures:** pull down at the top of Matches or Library to refresh; press and hold a poster there for a quick menu (move it, trailer, details).
  - **Settings and tab bar:** on/off switches; drawn tab icons, filled on a soft pill when on (built by `app.js` too, for an older saved `index.html`).
  - **Keyboard:** Android resizes the page (`interactive-widget`); on iPhone panels lift by the keyboard's height (`--kb`).
  - **Wave 4 (the named effects list):** touch ripple on buttons, chips, rows and tab icons (not posters or cards); a tick that draws itself for saved things and in "Moved to" notes; buttons waiting on the network show a spinner (`busyBtn`); keyboard focus rings; skeleton posters instead of spinners while a deck fills; blur-up for big swipe posters not cached yet; sideways rows snap to a poster or face; frosted mood chips and Undo pill; the picked-up swipe card lifts (deeper shadow); removed posters shrink and fade from their spot (`flip`); the details backdrop drifts slower than the text (parallax); the top bar slides away while scrolling down Matches or Library; lists give a little at their bottom end on Android; pull to refresh on Room too; "Our year together" numbers count up; empty Matches and empty search explain themselves.
  - **Left out on purpose:** double-tap to like (a tap already opens the card, so two quick taps would vote by accident), long-press on the swipe card (holding it starts a drag), a shrinking large title (the top bar has no room for one), frosted tab bar (nothing scrolls under it), play/pause morph (trailers use YouTube's own player).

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

## Usher's parts (Dec 24 2026)
Voice (quick, light) → **Sorter** (`usher/sorter.js`; unclear ones go to `usher-brain` "sort") → one specialist. Before anything moves, what they said is an answer, a new wish, a question, a command, small talk or something odd.
- **Finder** `usher-pick`: reads the wish once they've stopped talking, and again if it grows; a new wish mid-questions is read again and what fits joins the wall.
- **Film expert** (`about_title`, `play_trailer` in app.js): facts from the app, never from the voice model's memory.
- **Thinker** `usher-brain` "think": odd requests; one or two rounds of lookups (catalogue, subject, person, facts, similar), then every pick is scored against the request. It never changes anything itself.
- **Library**, **Lost & Found**, **Movie Night**: as before. Only app.js moves the wall.
- **Opening map**: on screen while films load. Tap = where it leaves you, drag = start → end (`MAPS` in `usher/feel.js`). The other four maps join by themselves once 70% of titles have v3 feel scores.
- A genre is banned only when their own words name it (`namedBan`). `tests/usher-sorter.test.mjs` replays things really said: add to it whenever Usher mishears.
