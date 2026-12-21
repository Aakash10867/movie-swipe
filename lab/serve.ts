// Lab entry (not live): admin only, the same x-cron secret as the feel function. Deployed as usher-lab for tests and removed after.
import { createClient } from "npm:@supabase/supabase-js@2";
import { run } from "./natural.ts";
import { runWall } from "./wall.ts";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
Deno.serve(async (req) => {
  const { data: sec } = await admin.from("server_keys").select("value").eq("name", "cron").maybeSingle();
  if (!sec?.value?.secret || req.headers.get("x-cron") !== sec.value.secret) return new Response("forbidden", { status: 403 });
  const b = await req.json();
  try { return new Response(JSON.stringify(b.lab === "wall" ? await runWall(b) : await run(b)), { headers: { "Content-Type": "application/json" } }); }
  catch (e) { return new Response(JSON.stringify({ ask: b.ask, error: String((e as Error)?.message ?? e) }), { status: 500 }); }
});
