// Mood-music relay: the browser opens a WebSocket here (?jwt=<supabase session>), and this function opens
// Lyria RealTime with the server's key and passes messages both ways. Google refuses one-use tokens for music,
// so the key stays here. Edge functions have a wall-clock limit, so the app rolls to a fresh socket every ~2 min.
import { createClient } from "npm:@supabase/supabase-js@2";

const KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const MODEL = Deno.env.get("MUSIC_MODEL") || "lyria-realtime-exp";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("websocket only", { status: 426 });
  const jwt = new URL(req.url).searchParams.get("jwt") ?? "";
  const { data: { user } } = await sb.auth.getUser(jwt);
  if (!user) return new Response("not signed in", { status: 401 });

  const { socket: client, response } = Deno.upgradeWebSocket(req);
  const up = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateMusic?key=${KEY}`);
  const pending: string[] = [];
  let ready = false;
  up.onopen = () => up.send(JSON.stringify({ setup: { model: `models/${MODEL}` } }));
  up.onmessage = async (e) => {
    const s = typeof e.data === "string" ? e.data : await new Response(e.data).text();
    if (!ready && s.includes("setupComplete")) { ready = true; pending.splice(0).forEach((m) => up.send(m)); }
    if (client.readyState === 1) client.send(s);
  };
  up.onclose = (e) => { try { client.close(1000, e.reason?.slice(0, 120) || "upstream closed"); } catch {} };
  up.onerror = () => { try { client.close(1011, "music service error"); } catch {} };
  client.onmessage = (e) => {
    const s = String(e.data);
    if (s.includes('"setup"')) return; // the server picks the model
    if (ready) up.send(s); else pending.push(s);
  };
  client.onclose = () => { try { up.close(); } catch {} };
  return response;
});
