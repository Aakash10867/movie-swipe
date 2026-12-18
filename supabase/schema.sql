-- Movie Swipe schema (Supabase / Postgres)

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text,
  avatar_url text,
  created_at timestamptz default now()
);

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null default 'Movie night',
  taste_notes text not null default
'We like: romance with witty dialogue and a real plot that keeps moving; light, charming, magical "what if" premises; easy English (avoid heavy British humour/slang); feel-good endings.
We dislike: tearjerkers, teen/high-school or childish films, slow talky films with little plot, loud slapstick or crude comedy.
Loved: Persuasion (2022), Midnight in Paris (2011), Just Like Heaven (2005).
Did not like: Clueless (1995) - too childish. You''ve Got Mail felt too emotional.',
  created_by uuid references auth.users on delete set null,
  created_at timestamptz default now()
);

create table public.room_members (
  room_id uuid references public.rooms on delete cascade,
  user_id uuid references auth.users on delete cascade,
  joined_at timestamptz default now(),
  primary key (room_id, user_id)
);

-- cached TMDB titles; id = 'movie:123' or 'tv:456'
create table public.titles (
  id text primary key,
  tmdb_id int not null,
  media_type text not null check (media_type in ('movie','tv')),
  title text not null,
  year int,
  overview text,
  poster_path text,
  backdrop_path text,
  rating numeric,
  genres text[],
  runtime int,
  providers jsonb,
  updated_at timestamptz default now()
);

-- what each room's deck contains
create table public.room_deck (
  room_id uuid references public.rooms on delete cascade,
  title_id text references public.titles on delete cascade,
  source text default 'ai',
  reason text,
  added_at timestamptz default now(),
  primary key (room_id, title_id)
);

-- each person's verdict on a title (global per person)
create table public.swipes (
  user_id uuid references auth.users on delete cascade default auth.uid(),
  title_id text references public.titles on delete cascade,
  status text not null check (status in ('want','maybe','no','watched')),
  liked boolean,          -- watched only: true = "Seen, liked it", null = "Seen, meh", false = "Seen, didn't like it"
  unrated boolean not null default false, -- watched, not rated yet ("We watched it" before rating); not meh
  updated_at timestamptz default now(),
  primary key (user_id, title_id)
);

create index on public.room_deck (room_id, added_at desc);
create index on public.swipes (title_id);

-- helpers ---------------------------------------------------------------
create or replace function public.is_member(r uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from room_members where room_id = r and user_id = auth.uid());
$$;

create or replace function public.shares_room(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(
    select 1 from room_members a join room_members b on a.room_id = b.room_id
    where a.user_id = auth.uid() and b.user_id = other);
$$;

create or replace function public.create_room(room_name text default 'Movie night')
returns public.rooms language plpgsql security definer set search_path = public as $$
declare r rooms; c text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  loop
    c := upper(substr(md5(random()::text), 1, 6));
    exit when not exists(select 1 from rooms where code = c);
  end loop;
  insert into rooms(code, name, created_by) values (c, coalesce(nullif(room_name,''),'Movie night'), auth.uid()) returning * into r;
  insert into room_members(room_id, user_id) values (r.id, auth.uid());
  return r;
end $$;

create or replace function public.join_room(room_code text)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare r rooms;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into r from rooms where code = upper(trim(room_code));
  if r.id is null then raise exception 'Room not found'; end if;
  insert into room_members(room_id, user_id) values (r.id, auth.uid()) on conflict do nothing;
  return r;
end $$;

-- auto profile on sign-up
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, name, avatar_url)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email,'@',1)),
          new.raw_user_meta_data->>'avatar_url')
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- RLS -------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.titles enable row level security;
alter table public.room_deck enable row level security;
alter table public.swipes enable row level security;

create policy "own or roommate profiles" on public.profiles for select
  using (id = auth.uid() or public.shares_room(id));
create policy "update own profile" on public.profiles for update using (id = auth.uid());

create policy "members see room" on public.rooms for select using (public.is_member(id));
create policy "members edit room" on public.rooms for update using (public.is_member(id));

create policy "members see members" on public.room_members for select using (public.is_member(room_id));
create policy "leave room" on public.room_members for delete using (user_id = auth.uid());

create policy "signed-in read titles" on public.titles for select to authenticated using (true);

create policy "members see deck" on public.room_deck for select using (public.is_member(room_id));

create policy "see own and roommates swipes" on public.swipes for select
  using (user_id = auth.uid() or public.shares_room(user_id));
create policy "insert own swipes" on public.swipes for insert with check (user_id = auth.uid());
create policy "update own swipes" on public.swipes for update using (user_id = auth.uid());
create policy "delete own swipes" on public.swipes for delete using (user_id = auth.uid());



-- live updates for matches
alter publication supabase_realtime add table public.swipes;

-- tighten grants
revoke execute on function public.create_room(text), public.join_room(text), public.is_member(uuid), public.shares_room(uuid), public.handle_new_user() from public, anon;
revoke execute on function public.handle_new_user() from authenticated;
grant execute on function public.create_room(text), public.join_room(text), public.is_member(uuid), public.shares_room(uuid) to authenticated;

-- titles the room watched together (lets everyone rate it afterwards)
create table public.room_watched (
  room_id uuid references public.rooms on delete cascade,
  title_id text references public.titles on delete cascade,
  marked_by uuid references auth.users on delete set null default auth.uid(),
  watched_at timestamptz default now(),
  primary key (room_id, title_id)
);
alter table public.room_watched enable row level security;
create policy "members see watched" on public.room_watched for select using (public.is_member(room_id));
create policy "members mark watched" on public.room_watched for insert with check (public.is_member(room_id) and marked_by = auth.uid());
-- (Dec 16 2026) a film one person marked seen outside the swipe cards asks the others "watched it together?";
-- together stays false until someone says yes, so "our year together" only counts films watched as a room
alter table public.room_watched add column together boolean not null default true;
create policy "members confirm watched" on public.room_watched for update using (public.is_member(room_id)) with check (public.is_member(room_id));
revoke update on public.room_watched from anon, authenticated;
grant update (together) on public.room_watched to authenticated;
create policy "marker unmarks watched" on public.room_watched for delete using (marked_by = auth.uid());

-- swipe ladder: how many times the same answer was given, and when the title comes back
alter table public.swipes add column rounds int not null default 1, add column resurface_at timestamptz;

-- username sign-in
alter table public.profiles add column username text unique;

-- new rooms start with no taste notes
alter table public.rooms alter column taste_notes set default '';

-- per-person preference answers (question cards)
create table public.user_prefs (
  user_id uuid references auth.users on delete cascade default auth.uid(),
  key text not null,
  answer jsonb,
  answered_at timestamptz,
  skips int not null default 0,
  next_ask_at timestamptz,
  primary key (user_id, key)
);
alter table public.user_prefs enable row level security;
create policy "see own and roommates prefs" on public.user_prefs for select using (user_id = auth.uid() or public.shares_room(user_id));
create policy "insert own prefs" on public.user_prefs for insert with check (user_id = auth.uid());
create policy "update own prefs" on public.user_prefs for update using (user_id = auth.uid());
create policy "delete own prefs" on public.user_prefs for delete using (user_id = auth.uid());
alter table public.profiles add column note text;
alter table public.rooms add column learned_summary text, add column learned_at timestamptz, add column learned_swipes int not null default 0;
alter table public.titles add column original_language text;

-- a room's own categories (＋ chip)
create table public.room_moods (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  label text not null check (char_length(label) between 1 and 40),
  created_by uuid references auth.users on delete set null default auth.uid(),
  created_at timestamptz default now(),
  last_used_at timestamptz default now()
);
alter table public.room_moods enable row level security;
create policy "members see moods" on public.room_moods for select using (public.is_member(room_id));
create policy "members add moods" on public.room_moods for insert with check (public.is_member(room_id));
create policy "members update moods" on public.room_moods for update using (public.is_member(room_id));
create policy "members delete moods" on public.room_moods for delete using (public.is_member(room_id));
alter table public.room_deck add column mood_tag uuid references public.room_moods on delete set null;

-- room creator can remove members
-- (see migration kick_member: security definer, checks rooms.created_by = auth.uid())
create or replace function public.kick_member(room uuid, member uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from rooms where id = room and created_by = auth.uid()) then
    raise exception 'Only the room creator can remove members';
  end if;
  if member = auth.uid() then raise exception 'You can''t remove yourself'; end if;
  delete from room_members where room_id = room and user_id = member;
end $$;
revoke execute on function public.kick_member(uuid, uuid) from public, anon;
grant execute on function public.kick_member(uuid, uuid) to authenticated;

-- push notifications + "More like this" (see migration push_and_embeddings for the functions)
create table public.push_subs (endpoint text primary key, user_id uuid not null references auth.users on delete cascade default auth.uid(), keys jsonb not null, created_at timestamptz default now());
alter table public.push_subs enable row level security;
create policy "own subs" on public.push_subs for all using (user_id = auth.uid()) with check (user_id = auth.uid());
alter table public.profiles add column notify jsonb not null default '{"match": false, "rate": false}';
create table public.server_keys (name text primary key, value jsonb not null, created_at timestamptz default now());
alter table public.server_keys enable row level security;
revoke all on public.server_keys from anon, authenticated;
create extension if not exists vector with schema extensions;
alter table public.titles add column embedding extensions.vector(768);
create index titles_embedding_hnsw on public.titles using hnsw (embedding extensions.vector_cosine_ops);
-- similar_titles(tid, n) and taste_scores(ids): cosine distance with pgvector
-- taste_scores (Dec 16 2026): pulls towards Want, Maybe and "Seen, liked it"; away from Not for me and "Seen, didn't like it"; "Seen, meh" is neutral

-- Usher (voice): usher_sessions + usher_begin/usher_end/usher_ping/usher_cancel (limits copied from Nishpaksh's live_talk);
-- Movie Night: room_tonight (tonight's pick; realtime). See migrations usher_sessions and room_tonight.

-- Evening round-up: pg_cron job 'evening-roundup' at 15:00 UTC (8:30 pm IST) posts {"action":"roundup"} to the extras
-- function with an x-cron shared secret kept in server_keys('cron'). See migration evening_roundup_cron.

-- titles.votes (TMDB vote count) for the fame buckets used by the balanced mix. See migration titles_votes.
alter table public.titles add column if not exists votes integer;

-- similar_titles returns every title column except the embedding (keeps responses small). See migration similar_titles_no_embedding.

-- Usher's intro recordings (migration usher_intro_bucket): made once by the usher-intro function, public read
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('usher', 'usher', true, 2097152, array['audio/wav', 'audio/mp4', 'audio/mpeg'])
on conflict (id) do nothing;

-- leaving and deleting rooms (migration leave_and_delete_room)
-- trigger room_member_removed (after delete on room_members): if the room is now empty it is deleted;
--   if its creator is gone, the longest-standing member becomes creator. Covers leave, kick and account deletion.
-- leave_room(room) -> {deleted, new_creator}; delete_room(room): creator only, cascades deck/matches/moods/watched/tonight.

-- nearby_titles(q text, room uuid, media text, n int): closest catalogue titles (pgvector, HNSW) to a taste vector that aren't
-- in the room's deck yet. Service role only; used by the deck function's "nearby" source. See migration nearby_titles.
-- user_prefs keys "taste:<title id>" hold answers to the once-a-day taste question (["yes"] / ["some"] / ["no"]).

-- grouped match pushes: the app queues a match here; cron job "match-flush" (every 5 min) calls extras flush_matches,
-- which sends one push per swiper once they have stopped swiping for 10 minutes, then clears their rows
create table if not exists public.match_queue (
  room_id uuid not null references public.rooms(id) on delete cascade,
  from_user uuid not null references auth.users(id) on delete cascade,
  title_id text not null,
  created_at timestamptz not null default now(),
  primary key (room_id, from_user, title_id)
);
alter table public.match_queue enable row level security; -- service role only

-- room icons (migration room_icons): rooms.icon jsonb {type: emoji|photo|sticker, v, still?, char?, by, at}; null = default
-- emoji + colour hashed from the room id (roomicon.js). Uploaded photos live in the public 'room-icons' bucket at
-- <room id>/<time>.webp; any member of that room can add, replace or remove them. Sticker search: extras "stickers" (GIPHY_KEY).
-- "Ours" (migration room_stickers): public.room_stickers {room_id, url, kind cutout|photo|gif, added_by, used_at}; members
-- read/add/remove; trigger keeps the 50 most recently used/added per room. Files at room-icons/<room id>/ours/<time>.<ext> (GIF ok, 3 MB).

-- category labels (migrations category_titles, room_deck_label_checked): a title can be in any number of a room's own
-- categories. category_titles(category_id, room_id, title_id, confidence, via) — members read, only the "labels" edge
-- function writes. room_moods gains meaning / embedding / cut_lo / cut_hi / labelled_at (the category's fingerprint and the
-- similarity band for new titles); room_deck.label_checked_at marks rows already matched. label_candidates(q, media, n):
-- nearest catalogue titles to a category (service role only). Swipes never change labels. room_deck.mood_tag is legacy.

-- rank_ids_by_vector(q text, ids text[], n int): the given titles (Usher's agreed list) ordered by closeness to a query
-- vector (Usher's rewritten wish). Service role only; used by usher-pick wall:"near". See migration usher_rank_ids_by_vector.

-- usher_steps: every question Usher showed and every answer (owner, Dec 15 2026: so the questions can be checked later).
-- Each person inserts and reads only their own rows. See migration usher_steps.
create table if not exists public.usher_steps (
  id bigserial primary key,
  reader uuid not null default auth.uid() references auth.users(id) on delete cascade,
  room_id uuid references public.rooms(id) on delete cascade,
  mode text, kind text not null, text text, options text[] default '{}', left_count int, source text,
  at timestamptz not null default now()
);
alter table public.usher_steps enable row level security;
create policy usher_steps_insert on public.usher_steps for insert to authenticated with check (reader = auth.uid());
create policy usher_steps_read on public.usher_steps for select to authenticated using (reader = auth.uid());

-- ===== Dec 16: shared Gemini key pacing + swipe history =====
-- gemini_usage: requests/tokens per key, per model, per minute ('m') and per Google day ('d', Pacific time).
-- gemini_reserve(model, nkeys, start, reqs, toks, rpm, tpm, rpd, dreqs) returns a key index with room (counted at once) or -1;
-- gemini_full(idx, model, daily) marks a key full after Google answered 429. Both service_role only.
create table if not exists public.gemini_usage (
  key_idx int not null, model text not null, win text not null, bucket timestamptz not null,
  reqs int not null default 0, toks int not null default 0,
  primary key (key_idx, model, win, bucket)
);
alter table public.gemini_usage enable row level security;
create or replace function public.gemini_reserve(p_model text, p_nkeys int, p_start int, p_reqs int, p_toks int, p_rpm int, p_tpm int, p_rpd int, p_dreqs int default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  m timestamptz := date_trunc('minute', now());
  d timestamptz := date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles';
  dq int := coalesce(p_dreqs, p_reqs);
  k int; mr int; mt int; dr int;
begin
  perform pg_advisory_xact_lock(hashtext('gemini:' || p_model));
  for i in 0 .. p_nkeys - 1 loop
    k := (p_start + i) % p_nkeys;
    select coalesce(sum(reqs) filter (where win = 'm' and bucket = m), 0), coalesce(sum(toks) filter (where win = 'm' and bucket = m), 0),
           coalesce(sum(reqs) filter (where win = 'd' and bucket = d), 0)
      into mr, mt, dr from gemini_usage where key_idx = k and model = p_model and bucket in (m, d);
    if mr + p_reqs <= p_rpm and (mt + p_toks <= p_tpm or (mr = 0 and mt = 0)) and dr + dq <= p_rpd then
      insert into gemini_usage values (k, p_model, 'm', m, p_reqs, p_toks)
        on conflict (key_idx, model, win, bucket) do update set reqs = gemini_usage.reqs + excluded.reqs, toks = gemini_usage.toks + excluded.toks;
      insert into gemini_usage values (k, p_model, 'd', d, dq, p_toks)
        on conflict (key_idx, model, win, bucket) do update set reqs = gemini_usage.reqs + excluded.reqs, toks = gemini_usage.toks + excluded.toks;
      if random() < 0.02 then delete from gemini_usage where bucket < now() - interval '3 days'; end if;
      return k;
    end if;
  end loop;
  return -1;
end $$;
create or replace function public.gemini_full(p_idx int, p_model text, p_daily boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  w text := case when p_daily then 'd' else 'm' end;
  b timestamptz := case when p_daily then date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' else date_trunc('minute', now()) end;
begin
  insert into gemini_usage values (p_idx, p_model, w, b, 1000000, 0)
    on conflict (key_idx, model, win, bucket) do update set reqs = 1000000;
end $$;
revoke all on function public.gemini_reserve(text, int, int, int, int, int, int, int, int) from public, anon, authenticated;
revoke all on function public.gemini_full(int, text, boolean) from public, anon, authenticated;
grant execute on function public.gemini_reserve(text, int, int, int, int, int, int, int, int) to service_role;
grant execute on function public.gemini_full(int, text, boolean) to service_role;

-- swipe_events: append-only history of every swipe insert/change/delete (swipes keeps only the latest), filled by trigger
create table if not exists public.swipe_events (
  id bigserial primary key,
  user_id uuid not null, title_id text not null, kind text not null,
  status text, liked boolean, unrated boolean, rounds int,
  at timestamptz not null default now()
);
create index if not exists swipe_events_user_at on public.swipe_events (user_id, at desc);
alter table public.swipe_events enable row level security;
create policy "own swipe events" on public.swipe_events for select to authenticated using (user_id = auth.uid());
create or replace function public.log_swipe_event() returns trigger language plpgsql security definer set search_path = public as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  if tg_op = 'UPDATE' and to_jsonb(new) - 'updated_at' = to_jsonb(old) - 'updated_at' then return null; end if;
  insert into swipe_events (user_id, title_id, kind, status, liked, unrated, rounds)
  values ((r->>'user_id')::uuid, r->>'title_id', lower(tg_op), r->>'status', (r->>'liked')::boolean, (r->>'unrated')::boolean, (r->>'rounds')::int);
  return null;
end $$;
revoke all on function public.log_swipe_event() from public, anon, authenticated;
create trigger swipes_log after insert or update or delete on public.swipes for each row execute function public.log_swipe_event();

-- (Dec 16 2026) Gemini models that are down (503 overloaded / 404 retired) are skipped by every function for a while
create table if not exists gemini_down (model text primary key, until timestamptz not null, why text);
alter table gemini_down enable row level security;

create or replace function gemini_down_mark(p_model text, p_seconds int, p_why text) returns int
language sql security definer set search_path = public as $$
  insert into gemini_down values (p_model, now() + make_interval(secs => p_seconds), left(p_why, 300))
    on conflict (model) do update set until = excluded.until, why = excluded.why;
  select 1;
$$;
revoke all on function gemini_down_mark(text, int, text) from public, anon, authenticated;
grant execute on function gemini_down_mark(text, int, text) to service_role;

create or replace function public.gemini_reserve(p_model text, p_nkeys integer, p_start integer, p_reqs integer, p_toks integer, p_rpm integer, p_tpm integer, p_rpd integer, p_dreqs integer default null)
 returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare
  m timestamptz := date_trunc('minute', now());
  d timestamptz := date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles';
  dq int := coalesce(p_dreqs, p_reqs);
  k int; mr int; mt int; dr int;
begin
  if exists (select 1 from gemini_down where model = p_model and until > now()) then return -2; end if; -- model is down: skip it
  perform pg_advisory_xact_lock(hashtext('gemini:' || p_model));
  for i in 0 .. p_nkeys - 1 loop
    k := (p_start + i) % p_nkeys;
    select coalesce(sum(reqs) filter (where win = 'm' and bucket = m), 0), coalesce(sum(toks) filter (where win = 'm' and bucket = m), 0),
           coalesce(sum(reqs) filter (where win = 'd' and bucket = d), 0)
      into mr, mt, dr from gemini_usage where key_idx = k and model = p_model and bucket in (m, d);
    if mr + p_reqs <= p_rpm and (mt + p_toks <= p_tpm or (mr = 0 and mt = 0)) and dr + dq <= p_rpd then
      insert into gemini_usage values (k, p_model, 'm', m, p_reqs, p_toks)
        on conflict (key_idx, model, win, bucket) do update set reqs = gemini_usage.reqs + excluded.reqs, toks = gemini_usage.toks + excluded.toks;
      insert into gemini_usage values (k, p_model, 'd', d, dq, p_toks)
        on conflict (key_idx, model, win, bucket) do update set reqs = gemini_usage.reqs + excluded.reqs, toks = gemini_usage.toks + excluded.toks;
      if random() < 0.02 then delete from gemini_usage where bucket < now() - interval '3 days'; end if;
      return k;
    end if;
  end loop;
  return -1;
end $function$;


-- (Dec 16 2026, owner: "Clear my data" in Room, granular) deletes the caller's own saved data, never another person's.
-- ids: the exact films the app picked (kinds ticked, "only ones nobody else swiped"). wait_ids: the "Waiting on ..." row of
-- the room that's open (same films as Matches); any that someone in another of your rooms already answered are kept.
-- kinds/only_room: the older way of picking, kept for phones still on the older app. Shared room things stay; sign-in,
-- profile name, rooms and settings stay. usher_sessions stays (voice time limit, not history).
create or replace function public.clear_my_data(kinds text[] default '{}', only_room uuid default null,
  clear_prefs boolean default false, clear_usher boolean default false, everything boolean default false, ids text[] default null,
  wait_ids text[] default null)
returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare uid uuid := auth.uid(); gone text[]; kept int := 0; n int := 0;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if only_room is not null and not exists (select 1 from room_members where room_id = only_room and user_id = uid) then
    raise exception 'not in this room';
  end if;
  if everything then kinds := array['want','maybe','no','liked','meh','disliked','unrated']; only_room := null; ids := null; wait_ids := null; clear_prefs := true; clear_usher := true; end if;
  if ids is not null or wait_ids is not null then
    select coalesce(array_agg(s.title_id), '{}') into gone from swipes s where s.user_id = uid and s.title_id = any(coalesce(ids, '{}'));
    if wait_ids is not null then
      select count(*) into kept from swipes s where s.user_id = uid and s.title_id = any(wait_ids) and not (s.title_id = any(gone))
         and exists (select 1 from swipes o join room_members m on m.user_id = o.user_id
                      where o.title_id = s.title_id and o.user_id <> uid
                        and m.room_id in (select room_id from room_members where user_id = uid));
      gone := gone || coalesce((select array_agg(s.title_id) from swipes s where s.user_id = uid and s.title_id = any(wait_ids) and not (s.title_id = any(gone))
         and not exists (select 1 from swipes o join room_members m on m.user_id = o.user_id
                          where o.title_id = s.title_id and o.user_id <> uid
                            and m.room_id in (select room_id from room_members where user_id = uid))), '{}');
    end if;
  else
    select coalesce(array_agg(s.title_id), '{}') into gone from swipes s
     where s.user_id = uid
       and (   (s.status = 'want' and 'want' = any(kinds))
            or (s.status = 'maybe' and 'maybe' = any(kinds))
            or (s.status = 'no' and 'no' = any(kinds))
            or (s.status = 'watched' and s.liked is true and 'liked' = any(kinds))
            or (s.status = 'watched' and s.liked is false and 'disliked' = any(kinds))
            or (s.status = 'watched' and s.liked is null and s.unrated and 'unrated' = any(kinds))
            or (s.status = 'watched' and s.liked is null and not s.unrated and 'meh' = any(kinds)))
       and (only_room is null or not exists (
            select 1 from swipes o join room_members m on m.user_id = o.user_id and m.room_id = only_room
             where o.title_id = s.title_id and o.user_id <> uid));
  end if;
  delete from swipes where user_id = uid and title_id = any(gone);
  get diagnostics n = row_count;
  if everything then
    delete from swipe_events where user_id = uid;
    delete from match_queue where from_user = uid;
  else
    delete from swipe_events where user_id = uid and title_id = any(gone);
    delete from match_queue where from_user = uid and title_id = any(gone);
  end if;
  -- the rooms' saved taste summary was built from these swipes: drop it so the app rebuilds it from what's left
  if n > 0 then
    update rooms set learned_summary = null, learned_at = null, learned_swipes = 0
     where id in (select room_id from room_members where user_id = uid);
  end if;
  if clear_prefs then
    delete from user_prefs where user_id = uid;
    update profiles set note = null where id = uid;
  end if;
  if clear_usher then
    delete from usher_steps where reader = uid;
  end if;
  return jsonb_build_object('swipes', n, 'ids', to_jsonb(gone), 'kept', kept);
end $function$;
revoke all on function public.clear_my_data(text[], uuid, boolean, boolean, boolean, text[], text[]) from public, anon;
grant execute on function public.clear_my_data(text[], uuid, boolean, boolean, boolean, text[], text[]) to authenticated;

-- Clear my data's Waiting row (Dec 16 2026, owner: "so much text", and it should read the same in every room): your Want and
-- "Seen, liked it" films that nobody you share any room with has swiped yet, and those people's first names (capitalised).
create or replace function public.my_waiting() returns jsonb
language sql stable security definer set search_path = public as $$
  with peers as (
    select distinct m.user_id from room_members m
    where m.room_id in (select room_id from room_members where user_id = auth.uid()) and m.user_id <> auth.uid()
  )
  select jsonb_build_object(
    'ids', coalesce((select jsonb_agg(s.title_id) from swipes s
      where s.user_id = auth.uid() and (s.status = 'want' or (s.status = 'watched' and s.liked is true))
        and not exists (select 1 from swipes o where o.title_id = s.title_id and o.user_id in (select user_id from peers))), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(n order by n) from (
      select coalesce(nullif(upper(left(split_part(trim(p.name), ' ', 1), 1)) || substr(split_part(trim(p.name), ' ', 1), 2), ''), 'Partner') n
      from peers left join profiles p on p.id = peers.user_id) x), '[]'::jsonb));
$$;
revoke execute on function public.my_waiting() from public, anon;
grant execute on function public.my_waiting() to authenticated;

-- (Dec 19 2026) send only what changed: server stamp on every swipe write + 60-day list of deleted swipes,
-- so the app asks for changes since its last sync instead of re-downloading every swipe on each open.
alter table public.swipes add column if not exists synced_at timestamptz default clock_timestamp();
create index if not exists swipes_user_synced on public.swipes (user_id, synced_at);
create table if not exists public.swipe_gone (
  user_id uuid not null, title_id text not null, gone_at timestamptz not null default clock_timestamp(),
  primary key (user_id, title_id)
);
create index if not exists swipe_gone_user_at on public.swipe_gone (user_id, gone_at);
alter table public.swipe_gone enable row level security;
create policy "see own and roommates gone swipes" on public.swipe_gone for select using ((user_id = auth.uid()) or shares_room(user_id));
revoke insert, update, delete, truncate, references, trigger on public.swipe_gone from anon, authenticated;
revoke all on public.swipe_gone from anon;
create or replace function public.swipes_stamp() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.synced_at := clock_timestamp();
  if tg_op = 'INSERT' then delete from public.swipe_gone where user_id = new.user_id and title_id = new.title_id; end if;
  return new;
end $$;
create trigger swipes_stamp before insert or update on public.swipes for each row execute function public.swipes_stamp();
create or replace function public.swipes_gone_log() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.swipe_gone (user_id, title_id, gone_at) values (old.user_id, old.title_id, clock_timestamp())
  on conflict (user_id, title_id) do update set gone_at = excluded.gone_at;
  return old;
end $$;
create trigger swipes_gone_log after delete on public.swipes for each row execute function public.swipes_gone_log();
revoke all on function public.swipes_stamp() from public, anon, authenticated;
revoke all on function public.swipes_gone_log() from public, anon, authenticated;
-- daily clean-ups (3 AM IST): cron run history older than 3 days, deleted-swipe list older than 60 days
select cron.schedule('cron-history-trim', '30 21 * * *', $$ delete from cron.job_run_details where end_time < now() - interval '3 days' $$);
select cron.schedule('swipe-gone-trim', '35 21 * * *', $$ delete from public.swipe_gone where gone_at < now() - interval '60 days' $$);
