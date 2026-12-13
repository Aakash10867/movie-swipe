// Movie Swipe sound: the match jingle (a few synthesised notes, no file or AI).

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
