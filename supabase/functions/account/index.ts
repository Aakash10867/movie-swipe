// Movie Swipe "account" function: username-only sign-in and account deletion.
// login:  { action: "login", username } -> { session }  (creates the account the first time)
// delete: { action: "delete" } with the user's Authorization header -> deletes the account and all its data
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const DOMAIN = "users.movie-swipe.app";

// password is derived server-side from the username, so it never leaves the server
async function passwordFor(username: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("movie-swipe:" + username));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json();
    const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

    if (body.action === "login") {
      const username = String(body.username ?? "").trim().toLowerCase();
      if (!/^[a-z0-9_.]{3,20}$/.test(username)) {
        return json({ error: "Use 3–20 letters, numbers, dots or underscores." }, 400);
      }
      const email = `${username}@${DOMAIN}`;
      const password = await passwordFor(username);
      const anon = createClient(URL_, ANON, { auth: { persistSession: false } });
      let { data, error } = await anon.auth.signInWithPassword({ email, password });
      let created = false;
      if (error) {
        const { error: cErr } = await admin.auth.admin.createUser({
          email, password, email_confirm: true,
          user_metadata: { name: username, username },
        });
        if (cErr && !/already|registered|exists/i.test(cErr.message)) return json({ error: cErr.message }, 500);
        created = !cErr;
        ({ data, error } = await anon.auth.signInWithPassword({ email, password }));
        if (error) return json({ error: error.message }, 500);
      }
      return json({ session: data.session, created });
    }

    if (body.action === "delete") {
      const auth = req.headers.get("Authorization") ?? "";
      const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data: { user } } = await userClient.auth.getUser();
      if (!user) return json({ error: "not signed in" }, 401);
      // swipes, room memberships and profile are removed by ON DELETE CASCADE
      const { error } = await admin.auth.admin.deleteUser(user.id);
      if (error) return json({ error: error.message }, 500);
      // drop rooms that are now empty
      const { data: rooms } = await admin.from("rooms").select("id, room_members(user_id)");
      const empty = (rooms ?? []).filter((r: any) => !r.room_members?.length).map((r: any) => r.id);
      if (empty.length) await admin.from("rooms").delete().in("id", empty);
      return json({ deleted: true });
    }

    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
