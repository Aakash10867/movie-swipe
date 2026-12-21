// Lab (Dec 21 2026, not live): runs Usher's first wall the way the app does (near, then fresh up to 24) with the real
// usher-pick code, optionally pretending Gemini (or everything) fails, and says which model answered each call.
import { createClient } from "npm:@supabase/supabase-js@2";
import { pick, simulate } from "../supabase/functions/usher-pick/pick.ts";
import { recent } from "../supabase/functions/_shared/ask.ts";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const call = async (body: any) => (await pick(body)).json();
export async function runWall(b: any) {
  simulate(b.simulate); recent.length = 0;
  const t0 = Date.now();
  const notes = [`CORE ASK (what they came for; it still holds, every NOW line is within it): ${b.words}`, ...(b.turns ?? []).map((x: string) => `NOW: ${x}`)];
  const base = { media_type: b.media || "movie", notes, limits: "", langs: [] };
  const near = await call({ ...base, wall: "near", small: true, agreed: [] }), nearMs = Date.now() - t0;
  const ids: string[] = (near.ids ?? []).map((x: any) => x.id);
  let fresh: any = { cands: [] };
  if (near.need && !near.busy && ids.length < 24) {
    const { data: have } = await admin.from("titles").select("title,year").in("id", ids);
    fresh = await call({ ...base, wall: "fresh", need: 24 - ids.length, avoid: (have ?? []).map((t: any) => `${t.title} (${t.year})`), kind: near.kind, look_for: near.look_for, core_need: near.need });
  }
  const { data: nt } = ids.length ? await admin.from("titles").select("id,title,year,genres,funny:feel->funny,map:feel->map").in("id", ids) : { data: [] };
  const byId = new Map((nt ?? []).map((t: any) => [t.id, t]));
  const answered: Record<string, number> = {}, failed: Record<string, number> = {};
  for (const t of recent.flat()) { if (t.kind === "ok") answered[t.model] = (answered[t.model] ?? 0) + 1; else failed[t.kind] = (failed[t.kind] ?? 0) + 1; }
  simulate(undefined);
  return { ask: b.ask, simulate: b.simulate ?? null, busy: !!(near.busy || fresh.busy), layers: near.need?.layers?.map((l: any) => `${l.says}: ${JSON.stringify(l.checks)}`), core: near.need?.core, thin: near.thin, nearMs: nearMs,
    near: ids.map((id) => { const t: any = byId.get(id); return t ? `${t.title} (${t.year}) f${t.funny} p${t.map?.dot?.[1]}` : id; }),
    fresh: (fresh.cands ?? []).map((c: any) => `${c.title} (${c.year})`), answered, failed, calls: recent.length, ms: Date.now() - t0 };
}
