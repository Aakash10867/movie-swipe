// Lab (Dec 21 2026, not live): how the layer reading handles an ask, before (live dbcfac2) and after this branch, and which
// titles in the app pass every layer. Admin only (x-cron), removed after the test.
import { createClient } from "npm:@supabase/supabase-js@2";
import { askJson } from "../supabase/functions/_shared/ask.ts";
import * as now from "../supabase/functions/usher-pick/layers.ts";
import * as before from "https://raw.githubusercontent.com/Aakash10867/movie-swipe/dbcfac2/supabase/functions/usher-pick/layers.ts";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ORDER = ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.6-flash", "gemini-3.1-flash-lite"];
const ask = (p: string) => askJson(p, { gemini: ORDER, timeout: 12000, budget: 30000, temperature: 0.3 });
async function one(L: any, notes: string[], media: "movie" | "tv") {
  const r = await L.readLayers(notes, media, ask);
  if (!r) return { error: "no model" };
  const cat = await now.catalogue(media);
  const pass = cat.filter((t: any) => L.passAll(t, r.layers)).sort((a: any, c: any) => (c.votes ?? 0) - (a.votes ?? 0));
  const ids = pass.slice(0, 15).map((t: any) => t.id);
  const { data } = ids.length ? await admin.from("titles").select("id,title,year").in("id", ids) : { data: [] };
  const by = new Map((data ?? []).map((t: any) => [t.id, `${t.title} (${t.year})`]));
  return { pieces: r.pieces, raw: JSON.stringify(r.raw ?? null).slice(0, 1500), layers: r.layers.map((l: any) => `${l.says}: ${JSON.stringify(l.checks)}`), core: r.core, n: pass.length, top: ids.map((id: string) => by.get(id)) };
}
Deno.serve(async (req) => {
  const { data: sec } = await admin.from("server_keys").select("value").eq("name", "cron").maybeSingle();
  if (!sec?.value?.secret || req.headers.get("x-cron") !== sec.value.secret) return new Response("forbidden", { status: 403 });
  const b = await req.json();
  const notes = [`CORE ASK: ${b.words}`, ...(b.turns ?? []).map((x: string) => `NOW: ${x}`)], media = b.media === "tv" ? "tv" : "movie";
  const out: any = { ask: b.ask };
  try { out.after = await one(now, notes, media); } catch (e) { out.after = { error: String(e) }; }
  if (b.before) try { out.before = await one(before, notes, media); } catch (e) { out.before = { error: String(e) }; }
  return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
});
