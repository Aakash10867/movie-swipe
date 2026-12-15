// Moves: the app's one set of animations, named by kind, so every screen moves the same way (the way big apps keep a
// "motion system": a few named springs and gestures instead of one-off timings).
//
// Kinds:
// - open / close: things appearing in place (ⓘ details, lists that slide open) and stepping back
// - sheet: a panel sliding up from the bottom; drag its top (or its content when scrolled to the top) down to close
// - grow: a box changing height smoothly (See all, the rows at the bottom of Matches)
// - press: buttons dipping a little under the finger (CSS, style.css "press")
//
// The springs come from Motion (motion.dev), kept on the phone as vendor/motion.js. If it can't load, the browser's
// own Web Animations run the same moves with an ease-out curve. With "reduce motion" on, moves become short fades.

export const SPRING = {
  open: { type: "spring", visualDuration: 0.34, bounce: 0.16 },
  close: { type: "spring", visualDuration: 0.22, bounce: 0 },
  sheet: { type: "spring", visualDuration: 0.4, bounce: 0.08 },
  sheetBack: { type: "spring", visualDuration: 0.3, bounce: 0.12 },
  sheetAway: { type: "spring", visualDuration: 0.26, bounce: 0 },
  grow: { type: "spring", visualDuration: 0.32, bounce: 0 },
};

// ---------- sheet drag maths (pure, tested in tests/moves.test.mjs) ----------
// should a released drag close the sheet? dy = how far it was pulled down (px), v = speed (px/s, + = down), h = sheet height
export function sheetDismiss(dy, v, h) {
  if (dy <= 0) return false;
  if (v > 650 && dy > 10) return true;      // a quick flick down
  if (v < -250) return false;                // thrown back up
  return dy > Math.min(150, h * 0.25);       // pulled a quarter of the way (150 px at most on tall sheets)
}
// pulled up past the top: give a little, then resist (like a rubber band)
export const rubber = (dy) => (dy >= 0 ? dy : -Math.min(28, 4 * Math.sqrt(-dy)));
// finger speed from the last ~100 ms of samples [{ y, t }] (px/s)
export function speed(samples) {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  let first = samples[0];
  for (const s of samples) if (last.t - s.t <= 100) { first = s; break; }
  const dt = last.t - first.t;
  return dt > 0 ? (1000 * (last.y - first.y)) / dt : 0;
}

// ---------- the moves ----------
// getMotion() → the loaded Motion module or null (it loads in the background, so ask at each move)
export function makeMoves(getMotion) {
  const frame = (kf, i) => {
    const f = {}, tr = [];
    if (kf.y) tr.push(`translateY(${kf.y[i]}px)`); if (kf.scale) tr.push(`scale(${kf.scale[i]})`); if (kf.rotate) tr.push(`rotate(${kf.rotate[i]}deg)`);
    if (tr.length) f.transform = tr.join(" "); if (kf.opacity) f.opacity = kf.opacity[i]; if (kf.height) f.height = kf.height[i] + "px"; return f;
  };
  // one element → { finished, stop() }; stop() leaves it where it is
  function move(el, kf, opt = {}) {
    const Motion = getMotion();
    if (Motion) {
      const { step: _s, startDelay, ...o } = opt;
      const c = Motion.animate(el, kf, { ...o, delay: startDelay || 0 });
      return { finished: c.finished.then(() => {}, () => {}), stop: () => { try { c.stop(); } catch {} } };
    }
    const ms = 1000 * (opt.visualDuration || opt.duration || 0.25) * (opt.type === "spring" ? 1.25 : 1);
    const a = el.animate([frame(kf, 0), frame(kf, 1)], { duration: ms, delay: 1000 * (opt.startDelay || 0), easing: "cubic-bezier(.2,.8,.2,1)", fill: "both" });
    const end = () => { try { a.commitStyles(); } catch {} a.cancel(); };
    return { finished: a.finished.then(end, () => {}), stop: end };
  }
  // anim(el | elements, { y, scale, rotate, opacity, height: [from, to] }, opts) → promise that settles when the move ends
  function anim(els, kf, opt = {}) {
    els = (!els ? [] : els instanceof Element ? [els] : [...els]).filter(Boolean); if (!els.length) return Promise.resolve();
    const step = opt.step || 0, start = opt.startDelay || 0, Motion = getMotion();
    if (Motion) {
      const { step: _s, startDelay: _d, ...o } = opt;
      return Motion.animate(els, kf, { ...o, delay: step ? Motion.stagger(step, { startDelay: start }) : start }).finished.catch(() => {});
    }
    return Promise.all(els.map((el, i) => move(el, kf, { ...opt, startDelay: start + i * step }).finished));
  }
  // grow: el's height from `from` px to its natural height now (or `to`), clipped while it moves, then back to auto
  function grow(el, from, to, opt = SPRING.grow) {
    if (!el) return Promise.resolve();
    const end = to ?? el.scrollHeight;
    if (Math.abs(end - from) < 2) return Promise.resolve();
    el.style.overflow = "hidden"; el.style.height = from + "px"; // clipped from this very frame, so nothing flashes
    return move(el, { height: [from, end] }, opt).finished.then(() => { el.style.height = ""; el.style.overflow = ""; });
  }
  // follow: while `box` grows or folds from h0 to h1 px, glide `scroller` from s0 to s1 in step with it (so the page and
  // the list move as one; scrolling ahead of the growth would hit the page's end and stop short)
  function follow(scroller, box, h0, h1, s0, s1, done) {
    if (!scroller || !box || Math.abs(s1 - s0) < 2 || Math.abs(h1 - h0) < 2) return;
    let live = true;
    done.then(() => { live = false; scroller.scrollTop = s1; });
    const tick = () => {
      if (!live) return;
      const p = Math.min(1, Math.max(0, (box.offsetHeight - h0) / (h1 - h0)));
      scroller.scrollTop = s0 + (s1 - s0) * p; requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  return { move, anim, grow, follow };
}

// the sheet's current slide (px down), from its live transform
export const slideOf = (el) => { try { return new DOMMatrix(getComputedStyle(el).transform).m42 || 0; } catch { return 0; } };

// ---------- pull to refresh (pure, tested) ----------
export const PULL_AT = 72;   // px the indicator has to travel before letting go refreshes
// finger travel → indicator travel: follows 1:1 at first, then resists (like Instagram's and Gmail's pull)
export const pullOf = (dy) => (dy <= 0 ? 0 : dy < 60 ? dy * 0.6 : 36 + Math.sqrt(dy - 60) * 4.2);
