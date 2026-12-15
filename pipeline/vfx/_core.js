/*VFX:core*/
// Shared helpers for the VFX catalog (pipeline/vfx/<id>/effect.js). Inlined into a film by
// `bun pipeline/render.ts <film> vfx-inline` before the effects. Seek-driven only: every value is a
// pure function of the design time t the film passes in. No clocks, no timers, no Math.random.
(function () {
  if (window.VFX && window.VFX.__core) return;
  const reg = (window.VFX && window.VFX.__reg) || {};
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const seg = (t, a, b) => (b === a ? (t >= b ? 1 : 0) : clamp((t - a) / (b - a)));
  const lerp = (a, b, x) => a + (b - a) * x;
  const io = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const out = (x) => 1 - Math.pow(1 - x, 3);
  const inn = (x) => x * x * x;
  const o5 = (x) => 1 - Math.pow(1 - x, 5);
  const expo = (x) => (x >= 1 ? 1 : x <= 0 ? 0 : 1 - Math.pow(2, -10 * x));
  // closed-form spring step response: 0 -> 1 (overshoots when z < 1). tau = seconds since the change.
  function step(tau, f = 2.2, z = 0.8) {
    if (tau <= 0) return 0;
    const w = 2 * Math.PI * f;
    if (z >= 1) return 1 - Math.exp(-w * tau) * (1 + w * tau);
    const wd = w * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w * tau) * (Math.cos(wd * tau) + ((z * w) / wd) * Math.sin(wd * tau));
  }
  // a value with several targets: keys = [[t, value], ...] sorted; one spring per change, summed
  function springTo(t, keys, f = 2.2, z = 0.8) {
    let v = keys[0][1];
    for (let i = 1; i < keys.length; i++) v += (keys[i][1] - keys[i - 1][1]) * step(t - keys[i][0], f, z);
    return v;
  }
  // eased keyframes: keys = [[t, v], ...] (v a number or an array of numbers), ease per segment
  function keys(t, ks, ease = io) {
    if (t <= ks[0][0]) return ks[0][1];
    for (let i = 1; i < ks.length; i++) {
      if (t <= ks[i][0]) {
        const [a, va] = ks[i - 1];
        const [b, vb] = ks[i];
        const p = ease(seg(t, a, b));
        return Array.isArray(va) ? va.map((x, j) => lerp(x, vb[j], p)) : lerp(va, vb, p);
      }
    }
    return ks[ks.length - 1][1];
  }
  // seeded PRNG (mulberry32): same seed, same sequence, every render
  function prng(seed = 7) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let r = Math.imul(s ^ (s >>> 15), 1 | s);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }
  // smooth deterministic noise in [-1, 1] (sum of sines), for idle drift
  const drift = (t, seed = 1, speed = 1) => (Math.sin(t * 0.73 * speed + seed * 1.7) * 0.6 + Math.sin(t * 1.31 * speed + seed * 3.1) * 0.4);
  // distance from (x, y) to the farthest corner of a W x H box: a flood from there must reach it
  const farCorner = (x, y, W, H) => Math.max(Math.hypot(x, y), Math.hypot(W - x, y), Math.hypot(x, H - y), Math.hypot(W - x, H - y));
  // element box relative to a container, in the container's own (unscaled) px
  function rectIn(el, box) {
    let x = 0;
    let y = 0;
    let n = el;
    while (n && n !== box) {
      x += n.offsetLeft;
      y += n.offsetTop;
      n = n.offsetParent;
    }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight, cx: x + el.offsetWidth / 2, cy: y + el.offsetHeight / 2 };
  }
  const vis = (el, on) => (el.style.visibility = on ? "inherit" : "hidden");
  const css = (id, text) => {
    if (document.getElementById(`vfx-css-${id}`)) return;
    const s = document.createElement("style");
    s.id = `vfx-css-${id}`;
    s.textContent = text;
    document.head.appendChild(s);
  };
  const el = (tag, cls, parent, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  };
  // "*accent word ~ non-breaking": the films' text convention -> [{text, accent}]
  const parseWords = (txt) =>
    String(txt)
      .split(" ")
      .filter(Boolean)
      .map((w) => ({ text: w.replace(/\*/g, "").replace(/~/g, " "), accent: w.startsWith("*") }));
  const register = (id, factory) => {
    reg[id] = factory;
    VFX[id] = factory;
  };
  const VFX = Object.assign(window.VFX || {}, {
    __core: 1,
    __reg: reg,
    util: { clamp, seg, lerp, io, out, inn, o5, expo, step, springTo, keys, prng, drift, farCorner, rectIn, vis, el, parseWords },
    css,
    register,
    list: () => Object.keys(reg),
  });
  window.VFX = VFX;
})();
