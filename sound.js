// Movie Swipe sound: the match jingle (a few synthesised notes, no file or AI) and mood music (Lyria RealTime).
// Mood music: the browser opens a socket to our `music` edge function, which relays Lyria RealTime, and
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

// One socket = one "session" with its own gain node. Edge functions can't hold a socket for long, so every
// ROLL ms a fresh session starts in the background and crossfades in once its first audio is buffered.
const ROLL = 110_000, FADE = 2.5, VOL = 1;
// master chain: sessions → compressor (evens out quiet/loud passages) → makeup gain (louder overall) → speakers
let master = null;
function out() {
  if (master) return master.input;
  const a = ac(), comp = a.createDynamicsCompressor(), gain = a.createGain();
  comp.threshold.value = -24; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.01; comp.release.value = 0.25;
  gain.gain.value = 1.8; comp.connect(gain).connect(a.destination);
  master = { input: comp, gain };
  return comp;
}
// quieter while Usher is listening/talking, back to full afterwards
export function duck(on) {
  if (!master) return;
  const a = ac(); master.gain.gain.cancelScheduledValues(a.currentTime);
  master.gain.gain.setValueAtTime(master.gain.gain.value, a.currentTime);
  master.gain.gain.linearRampToValueAtTime(on ? 0.15 : 1.8, a.currentTime + 0.6);
}
let cur = null, mood = null, label = null, wanted = false, onState = () => {}, getUrl = null, rollTimer = null;

export function musicOn() { return wanted; }

function config(m) {
  return { bpm: m === "action" ? 120 : m === "romance" || m === "emotional" ? 72 : 90, density: 0.4, brightness: 0.5, temperature: 1.1 };
}

function open(isRoll) {
  const a = ac(), s = { gain: a.createGain(), next: 0, playing: false, ws: null };
  s.gain.gain.value = 0; s.gain.connect(out());
  s.ws = new WebSocket(getUrl());
  s.ws.onopen = () => s.ws.send(JSON.stringify({ setup: {} }));
  s.ws.onmessage = async (ev) => {
    const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
    if (msg.setupComplete) {
      s.ws.send(JSON.stringify({ clientContent: { weightedPrompts: promptsFor(mood, label) } }));
      s.ws.send(JSON.stringify({ musicGenerationConfig: config(mood) }));
      s.ws.send(JSON.stringify({ playbackControl: "PLAY" }));
      return;
    }
    for (const c of msg.serverContent?.audioChunks ?? []) play(s, c.data);
    if (msg.filteredPrompt) console.warn("music prompt filtered", msg.filteredPrompt);
  };
  s.ws.onclose = (e) => {
    s.ws = null;
    if (s !== cur || !wanted) return;
    // the live session dropped (not a planned roll): try once to start a fresh one, else give up
    if (!s.playing) { wanted = false; clearTimeout(rollTimer); onState("error", e.reason || "Couldn't reach the music service"); }
    else open(true);
  };
  if (!isRoll) cur = s;
  s.isRoll = isRoll;
  return s;
}

function play(s, b64) {
  const a = ac(), bin = atob(b64), n = bin.length >> 2; // 2 channels × 2 bytes, 48 kHz
  if (!n || (s !== cur && !s.isRoll)) return;
  const buf = a.createBuffer(2, n, 48000), L = buf.getChannelData(0), R = buf.getChannelData(1);
  const dv = new DataView(new ArrayBuffer(bin.length)); for (let i = 0; i < bin.length; i++) dv.setUint8(i, bin.charCodeAt(i));
  for (let i = 0; i < n; i++) { L[i] = dv.getInt16(i * 4, true) / 32768; R[i] = dv.getInt16(i * 4 + 2, true) / 32768; }
  const src = a.createBufferSource(); src.buffer = buf; src.connect(s.gain);
  if (s.next < a.currentTime + 0.05) s.next = a.currentTime + 1.5; // first chunk or after a stall: rebuild ~1.5 s of buffer
  src.start(s.next); s.next += buf.duration;
  if (!s.playing) { s.playing = true; takeOver(s); }
}

function takeOver(s) {
  const a = ac(), t = a.currentTime + 1.5;
  const old = cur !== s ? cur : null;
  cur = s; s.isRoll = false;
  s.gain.gain.setValueAtTime(0, t); s.gain.gain.linearRampToValueAtTime(VOL, t + (old ? FADE : 3));
  if (old) {
    old.gain.gain.cancelScheduledValues(a.currentTime); old.gain.gain.setValueAtTime(old.gain.gain.value, t);
    old.gain.gain.linearRampToValueAtTime(0, t + FADE);
    setTimeout(() => { try { old.ws?.close(); } catch {} old.gain.disconnect(); }, (1.5 + FADE + 0.5) * 1000);
  }
  onState("playing");
  clearTimeout(rollTimer); rollTimer = setTimeout(() => wanted && open(true), ROLL);
}

export async function startMusic(urlFn, m, lbl, stateCb) {
  onState = stateCb || onState; getUrl = urlFn; mood = m; label = lbl;
  if (wanted) return setMood(m, lbl);
  wanted = true;
  const a = ac(); if (a.state === "suspended") await a.resume();
  onState("loading");
  open(false);
}

export function setMood(m, lbl) {
  mood = m; label = lbl;
  if (cur?.ws?.readyState === 1) cur.ws.send(JSON.stringify({ clientContent: { weightedPrompts: promptsFor(m, lbl) } }));
}

export function stopMusic() {
  wanted = false; clearTimeout(rollTimer);
  const a = ctx, s = cur; cur = null;
  if (s && a) {
    s.gain.gain.cancelScheduledValues(a.currentTime); s.gain.gain.setValueAtTime(s.gain.gain.value, a.currentTime);
    s.gain.gain.linearRampToValueAtTime(0, a.currentTime + 0.8);
    setTimeout(() => { try { s.ws?.close(); } catch {} s.gain.disconnect(); }, 900);
  }
  onState("off");
}
