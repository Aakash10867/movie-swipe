// Usher's intro recording (Movie Swipe). usher/talk.js plays intro2-<Voice>-<lang>.m4a the moment the person taps, while the
// login, the token and the socket happen behind it; without the file it waits for the socket and has the model say the intro
// live (several seconds of nothing). This makes the file once with Gemini's TTS in the same voice, stores it in the public
// "usher" bucket, and afterwards just says it exists. The bytes are WAV (browsers decode by content, not by name).
// Secrets: GEMINI_API_KEY (+ optional GEMINI_API_KEY_2..5, see _shared/gemini.ts). Called by the app when the Usher panel opens (fire and forget).
import { createClient } from "npm:@supabase/supabase-js@2";
import { gfetch, GEMINI_KEYS } from "../_shared/gemini.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const GEMINI = GEMINI_KEYS[0] ?? ""; // any configured key; gfetch picks the actual one per call
const VOICES = ["Kore", "Orus", "Zephyr", "Autonoe", "Umbriel", "Erinome", "Laomedeia", "Schedar", "Achird", "Sadachbia"];
// Only the words to be spoken go to TTS. The old prompts put the delivery note in front ("Say warmly and casually, in an Indian
// English accent ...: Hi, I'm Usher!") and the model sometimes READ THAT NOTE ALOUD, so the intro opened with the instruction
// itself (Dec 13 2026: 7.6 s file for a ~2.5 s line). The voice and the language of the text are enough; Hindi text comes out Hindi.
const WORDS: Record<string, string> = {
  en: "Hi, I'm Usher! What are you in the mood for?",
  hi: "नमस्ते, मैं Usher हूँ! बताइए, आज क्या देखने का मन है?",
};
// (Dec 16 2026, owner: "pre-recorded audios that play while those are going on") short lines for the first load, played
// by the app only when Usher has been silent a few seconds; no questions in them (an answer would restart the load)
const LOAD: string[] = [
  "Okay, I'm going through everything you've saved first.",
  "Some good ones are turning up already.",
  "Now I'm looking a bit further, past your own list.",
  "I'm reading what each one is actually about, not just the genre.",
  "Hang on, this is coming together nicely.",
  "A few of these really fit what you described.",
  "Almost there, I'm just checking the stories.",
  "Give me a few more seconds, I want to get this right.",
  // 9: (Dec 16 2026, owner) played the moment the first question shows, so it's never silent
  "Here's my first question. Tap an answer, or just tell me.",
];
const LOAD_FILE = (voice: string, lang: string, n: number) => `load1-${voice}-${lang}-${n}.m4a`;
// a guard as well: a clip much longer than its words could take means extra speech crept in, so that model's take is thrown away
const maxSeconds = (text: string) => 1.5 + 0.5 * text.trim().split(/\s+/).length;
// v2: a new file name, so phones stop playing the old recording with the instruction in it
const FILE = (voice: string, lang: string) => `intro2-${voice}-${lang}.m4a`;

function wav(pcm: Uint8Array, rate = 24000) {
  const h = new DataView(new ArrayBuffer(44));
  const s = (o: number, t: string) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  s(0, "RIFF"); h.setUint32(4, 36 + pcm.length, true); s(8, "WAVE"); s(12, "fmt "); h.setUint32(16, 16, true); h.setUint16(20, 1, true);
  h.setUint16(22, 1, true); h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  s(36, "data"); h.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(new Uint8Array(h.buffer), 0); out.set(pcm, 44); return out;
}
// (Dec 16 2026, owner: "a jitter at the end, random noise") Gemini's TTS audio ends with a C2PA content-credentials block
// ("Created by Google Generative AI", SynthID): ~7.7 KB of metadata, not sound. Kept inside a WAV's data it played as 160 ms
// of loud noise. Cut it off where its "C2PA" marker starts (it is followed by its "jumb" box), then fade the last 10 ms.
function cleanPcm(pcm: Uint8Array): Uint8Array {
  let end = pcm.length;
  for (let i = 0; i + 4 <= pcm.length; i++) {
    if (pcm[i] === 0x43 && pcm[i + 1] === 0x32 && pcm[i + 2] === 0x50 && pcm[i + 3] === 0x41) {   // "C2PA"
      const near = new TextDecoder("latin1").decode(pcm.subarray(i, Math.min(pcm.length, i + 64)));
      if (near.includes("jumb")) { end = i - (i % 2); break; }
    }
  }
  const out = pcm.slice(0, end), v = new DataView(out.buffer), n = Math.floor(out.length / 2), f = Math.min(240, n);
  for (let k = 0; k < f; k++) { const j = n - f + k; v.setInt16(j * 2, Math.round(v.getInt16(j * 2, true) * (1 - (k + 1) / f)), true); }
  return out;
}
async function ttsModels(): Promise<string[]> {
  try {
    const d = await (await gfetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}`)).json();
    const ids = (d.models ?? []).map((m: any) => String(m.name).replace("models/", "")).filter((i: string) => /tts/i.test(i));
    return ids.sort((a: string, b: string) => Number(/pro/.test(a)) - Number(/pro/.test(b)) || b.localeCompare(a));   // flash before pro, newest first
  } catch { return ["gemini-2.5-flash-preview-tts"]; }
}

// one line spoken with Gemini's TTS in the given voice, stored in the "usher" bucket as WAV
async function make(admin: any, text: string, voice: string, name: string): Promise<{ ok: boolean; model?: string; error?: string }> {
    let last = "";
    for (const m of await ttsModels()) {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: text }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }),
      });
      if (!r.ok) { last = `${m} ${r.status}`; continue; }
      const part = (await r.json()).candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
      if (!part) { last = `${m}: no audio`; continue; }
      const rate = Number(String(part.inlineData.mimeType || "").match(/rate=(\d+)/)?.[1]) || 24000;
      const pcm = cleanPcm(Uint8Array.from(atob(part.inlineData.data), (c) => c.charCodeAt(0)));
      const secs = pcm.length / 2 / rate;
      if (secs > maxSeconds(text)) { last = `${m}: ${secs.toFixed(1)} s, too long for the line`; continue; }
      const { error } = await admin.storage.from("usher").upload(name, wav(pcm, rate), { contentType: "audio/wav", upsert: true, cacheControl: "604800" });
      if (error) return { ok: false, error: error.message };
      return { ok: true, model: m };
    }
  return { ok: false, error: "tts failed: " + last };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    const voice = VOICES.includes(b.voice) ? b.voice : "Kore", lang = b.lang === "hi" ? "hi" : "en";
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    if (b.kind === "clean") {   // (Dec 16 2026) the stored recordings, same takes, with the metadata tail cut off
      const { data: files } = await admin.storage.from("usher").list("", { limit: 200 });
      const done: string[] = [], failed: string[] = [];
      for (const f of files ?? []) {
        if (!/\.(m4a|wav)$/.test(f.name)) continue;
        const { data: blob, error } = await admin.storage.from("usher").download(f.name);
        if (error || !blob) { failed.push(f.name); continue; }
        const all = new Uint8Array(await blob.arrayBuffer());
        if (String.fromCharCode(...all.subarray(0, 4)) !== "RIFF") { failed.push(f.name + ": not wav"); continue; }
        const rate = new DataView(all.buffer).getUint32(24, true) || 24000;
        const pcm = cleanPcm(all.subarray(44));
        if (pcm.length >= all.length - 44 - 1) { done.push(f.name + ": already clean"); continue; }
        const up = await admin.storage.from("usher").upload(f.name, wav(pcm, rate), { contentType: "audio/wav", upsert: true, cacheControl: "3600" });
        (up.error ? failed : done).push(`${f.name}: ${all.length - 44 - pcm.length} bytes cut`);
      }
      return json({ ok: !failed.length, done, failed });
    }
    if (b.kind === "load") {   // all the load lines that are missing, in English (Usher starts in English)
      const { data: have } = await admin.storage.from("usher").list("", { search: `load1-${voice}-en-` });
      const got = new Set((have ?? []).map((f: any) => f.name)), made: string[] = [], failed: string[] = [];
      for (let n = 1; n <= LOAD.length; n++) {
        const name = LOAD_FILE(voice, "en", n);
        if (got.has(name)) continue;
        const r = await make(admin, LOAD[n - 1], voice, name);
        (r.ok ? made : failed).push(name + (r.ok ? "" : `: ${r.error}`));
      }
      return json({ ok: !failed.length, made, failed });
    }
    const name = FILE(voice, lang);
    const { data: have } = await admin.storage.from("usher").list("", { search: name });
    if ((have ?? []).some((f: any) => f.name === name)) return json({ ok: true, cached: true, name });
    const r = await make(admin, WORDS[lang], voice, name);
    if (r.ok) return json({ ok: true, made: true, name, model: r.model });
    return json({ error: r.error }, 502);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
