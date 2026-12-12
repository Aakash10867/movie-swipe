# Movie Swipe 🍿

Swipe films and series together, see what you both want, and get AI picks that learn your taste.

- **Site:** static HTML/JS on GitHub Pages (`index.html`, `app.js`, `style.css`)
- **Backend:** Supabase project `movie-swipe` (auth, Postgres, realtime) — schema in `supabase/schema.sql`
- **Edge function `deck`:** Gemini recommendations + TMDB lookups (`supabase/functions/deck`)
- **Data:** TMDB (posters, details, where to stream in India)

Swipe: → want · ← not interested · ↑ watched (then 👍/👎) · ↓ maybe. Tap a card for the full summary.

Secrets on the edge function: `TMDB_TOKEN`, `GEMINI_API_KEY` (optional `GEMINI_MODEL`).
