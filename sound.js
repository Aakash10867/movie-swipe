// Movie Swipe sound: the match jingle (a few synthesised notes, no file or AI) and mood music (Lyria RealTime).
// Mood music: the server hands out a one-use token; the browser opens its own BidiGenerateMusic socket and
// plays the 48 kHz stereo 16-bit PCM chunks back to back through Web Audio, with ~1.5 s of buffer for jitter.

let ctx = null;
const ac = () => (ctx ??= new (window.AudioContext || window.webkitAudioContext)());

// ---------- match jingle: a soft rising major arpeggio with a little bell on top ----------
export function jingle() {
  try {
    const a = ac(); if (a.state === "suspended") a.resume();
    const t0 = a.currentTime + 0.02, out = a.createGain(); out.gain.value = 0.18; out.connect(a.destination);
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = a.createOscillator(), g = a.createGain(), t = t0 + i * 0.09;
      o.type = i === 3 ? "sine" : "triangle"; o.frequency.value = f;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + (i === 3 ? 0.9 : 0.35));
      o.connect(g).connect(out); o.start(t); o.stop(t + 1);
    });
  } catch { /* no audio on this device: stay silent */ }
}

// ---------- mood music ----------
const MOOD_SOUND = {
  any: ["Chill", "Lo-fi hip hop", "Warm Rhodes piano"],
  light: ["Upbeat", "Whimsical", "Ukulele", "Bright"],
  comedy: ["Funky", "Playful pizzicato strings", "Upbeat"],
  romance: ["Dreamy", "Soft piano", "Romantic strings"],
  thrill: ["Ominous", "Pulsing synth bass", "Tense"],
  action: ["Driving drums", "Epic", "Energetic synthwave"],
  emotional: ["Emotional", "Melancholic", "Cello"],
  mind: ["Psychedelic", "Ethereal", "Swirling phasers"],
  horror: ["Dark ambient", "Unsettling", "Drones"],
  animated: ["Whimsical", "Glockenspiel", "Orchestral"],
  family: ["Bright", "Acoustic guitar", "Happy"],
  short: ["Chill", "Lo-fi hip hop"],
};
const promptsFor = (mood, label) => {
  const words = MOOD_SOUND[mood] ?? [String(label || "Chill").slice(0, 60), "Cinematic", "Chill"];
  return words.map((text, i) => ({ text, weight: i === 0 ? 1 : 0.6 }));
};

let ws = null, gain = null, next = 0, mood = null, wanted = false, onState = () => {};

export function musicOn() { return wanted; }

export async function startMusic(getToken, m, label, stateCb) {
  onState = stateCb || onState; wanted = true; mood = m;
  if (ws) return setMood(m, label);
  const a = ac(); if (a.state === "suspended") await a.resume();
  gain = a.createGain(); gain.gain.value = 0; gain.connect(a.destination);
  gain.gain.linearRampToValueAtTime(0.22, a.currentTime + 3); // fade in, kept quiet under the UI
  onState("loading");
  let tok;
  try { tok = await getToken(); } catch (e) { wanted = false; onState("error", e.message); return; }
  if (!wanted) return;
  const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateMusic?access_token=${encodeURIComponent(tok.token)}`;
  ws = new WebSocket(url);
  next = 0;
  ws.onopen = () => ws.send(JSON.stringify({ setup: { model: `models/${tok.model}` } }));
  ws.onmessage = async (ev) => {
    const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
    if (msg.setupComplete) {
      ws.send(JSON.stringify({ clientContent: { weightedPrompts: promptsFor(m, label) } }));
      ws.send(JSON.stringify({ musicGenerationConfig: { bpm: m === "action" ? 120 : m === "romance" || m === "emotional" ? 72 : 90, density: 0.4, brightness: 0.5, temperature: 1.1 } }));
      ws.send(JSON.stringify({ playbackControl: "PLAY" }));
      return;
    }
    for (const c of msg.serverContent?.audioChunks ?? []) play(c.data);
    if (msg.filteredPrompt) console.warn("music prompt filtered", msg.filteredPrompt);
  };
  ws.onerror = () => onState("error", "Couldn't reach the music service");
  ws.onclose = (e) => { ws = null; if (wanted) { wanted = false; onState("error", e.reason || "Music stopped"); } else onState("off"); };
}

function play(b64) {
  const a = ac(), bin = atob(b64), n = bin.length >> 2; // 2 channels × 2 bytes
  if (!n) return;
  const buf = a.createBuffer(2, n, 48000), L = buf.getChannelData(0), R = buf.getChannelData(1);
  const dv = new DataView(new ArrayBuffer(bin.length)); for (let i = 0; i < bin.length; i++) dv.setUint8(i, bin.charCodeAt(i));
  for (let i = 0; i < n; i++) { L[i] = dv.getInt16(i * 4, true) / 32768; R[i] = dv.getInt16(i * 4 + 2, true) / 32768; }
  const s = a.createBufferSource(); s.buffer = buf; s.connect(gain);
  if (next < a.currentTime + 0.05) { next = a.currentTime + 1.5; onState("playing"); } // first chunk or after a stall: rebuild the buffer
  s.start(next); next += buf.duration;
}

export function setMood(m, label) {
  mood = m;
  if (ws?.readyState === 1) ws.send(JSON.stringify({ clientContent: { weightedPrompts: promptsFor(m, label) } }));
}

export function stopMusic() {
  wanted = false;
  const a = ctx;
  if (gain && a) { gain.gain.cancelScheduledValues(a.currentTime); gain.gain.setValueAtTime(gain.gain.value, a.currentTime); gain.gain.linearRampToValueAtTime(0, a.currentTime + 0.8); }
  const w = ws; ws = null;
  setTimeout(() => { try { w?.send(JSON.stringify({ playbackControl: "STOP" })); w?.close(); } catch {} }, 850);
  onState("off");
}
