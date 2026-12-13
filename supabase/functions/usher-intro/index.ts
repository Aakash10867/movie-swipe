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
async function ttsModels(): Promise<string[]> {
  try {
    const d = await (await gfetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI}`)).json();
    const ids = (d.models ?? []).map((m: any) => String(m.name).replace("models/", "")).filter((i: string) => /tts/i.test(i));
    return ids.sort((a: string, b: string) => Number(/pro/.test(a)) - Number(/pro/.test(b)) || b.localeCompare(a));   // flash before pro, newest first
  } catch { return ["gemini-2.5-flash-preview-tts"]; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    const voice = VOICES.includes(b.voice) ? b.voice : "Kore", lang = b.lang === "hi" ? "hi" : "en";
    const name = FILE(voice, lang);
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: have } = await admin.storage.from("usher").list("", { search: name });
    if ((have ?? []).some((f: any) => f.name === name)) return json({ ok: true, cached: true, name });
    let last = "";
    for (const m of await ttsModels()) {
      const r = await gfetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: WORDS[lang] }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }),
      });
      if (!r.ok) { last = `${m} ${r.status}`; continue; }
      const part = (await r.json()).candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
      if (!part) { last = `${m}: no audio`; continue; }
      const rate = Number(String(part.inlineData.mimeType || "").match(/rate=(\d+)/)?.[1]) || 24000;
      const pcm = Uint8Array.from(atob(part.inlineData.data), (c) => c.charCodeAt(0));
      const secs = pcm.length / 2 / rate;
      if (secs > maxSeconds(WORDS[lang])) { last = `${m}: ${secs.toFixed(1)} s, too long for the line`; continue; }
      const { error } = await admin.storage.from("usher").upload(name, wav(pcm, rate), { contentType: "audio/wav", upsert: true, cacheControl: "604800" });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, made: true, name, model: m });
    }
    return json({ error: "tts failed: " + last }, 502);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
