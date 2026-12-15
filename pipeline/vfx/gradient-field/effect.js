/* VFX gradient-field: a living background: soft blobs in brand colours drifting on seeded paths, an optional
   dotted grid fading to the edges, and a film grain drawn once (seeded canvas). The grain is static by default:
   a grain that changes every frame turns the whole picture into noise the encoder can't compress (one film came
   out at 28 Mbit/s). grainFps > 0 makes it shimmer at that rate; keep it low and the grain faint if you do. Every layer is painted once and only moved (transform), so it is cheap and frame-exact.
   API: const fx = VFX["gradient-field"](el, { colors, seed, base, grain, grainFps, grid, count, size, amp, speed, intensity, blend, vignette });
        fx.seek(t)
   el: the background container (e.g. a full-stage div behind the content). Layers are inserted first, at
   z-index 0; give the film content above it z-index >= 1. Times: design s. */
(function () {
  const { prng, drift, clamp } = VFX.util;
  VFX.css(
    "gradient-field",
    `.vfx-gf{overflow:hidden}
.vfx-gf-l{position:absolute;left:0;top:0;pointer-events:none;z-index:0;will-change:transform}
.vfx-gf-b{border-radius:50%}`,
  );
  const rgba = (c, a) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(c);
    if (!m) return c;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };
  VFX.register("gradient-field", (el, o = {}) => {
    const colors = o.colors && o.colors.length ? o.colors : ["#ff6a2a", "#a78bfa", "#38bdf8"];
    const rnd = prng(o.seed ?? 3);
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    el.classList.add("vfx-gf");
    if (o.base) el.style.background = o.base;
    const W = el.offsetWidth;
    const H = el.offsetHeight;
    const M = Math.max(W, H);
    const speed = o.speed ?? 0.35;
    const amp = o.amp ?? 0.16;
    const inten = o.intensity ?? 0.85;
    const first = el.firstChild;
    const layer = (cls) => {
      const d = document.createElement("div");
      d.className = `vfx-gf-l ${cls || ""}`;
      el.insertBefore(d, first);
      return d;
    };
    // blobs: seeded size, home position and drift phase
    const n = o.count ?? Math.max(3, colors.length + 1);
    const blobs = [];
    for (let i = 0; i < n; i++) {
      const c = colors[i % colors.length];
      const s = M * (o.size ?? 0.75) * (0.75 + 0.5 * rnd());
      const b = layer("vfx-gf-b");
      b.style.width = b.style.height = `${s.toFixed(1)}px`;
      b.style.background = `radial-gradient(circle at 50% 50%,${rgba(c, 1)} 0,${rgba(c, 0.55)} 28%,${rgba(c, 0.18)} 50%,${rgba(c, 0)} 70%)`;
      b.style.opacity = inten.toFixed(3);
      if (o.blend) b.style.mixBlendMode = o.blend;
      blobs.push({ el: b, s, x: W * (-0.1 + 1.2 * rnd()), y: H * (-0.1 + 1.2 * rnd()), p: rnd() * 40, q: rnd() * 40, k: 0.7 + 0.6 * rnd() });
    }
    // dotted grid, faded towards the edges
    let grid = null;
    if (o.grid !== false && o.grid != null) {
      const g = typeof o.grid === "object" ? o.grid : {};
      const step = g.size ?? 40;
      const dot = g.dot ?? 1.6;
      grid = layer();
      grid.style.cssText += `;left:${-step}px;top:${-step}px;width:${W + step * 2}px;height:${H + step * 2}px;background-image:radial-gradient(${g.color ?? "rgba(255,255,255,.22)"} ${dot}px,transparent ${dot + 0.4}px);background-size:${step}px ${step}px;` +
        `-webkit-mask-image:radial-gradient(ellipse 65% 60% at 50% 50%,#000 30%,transparent 100%);mask-image:radial-gradient(ellipse 65% 60% at 50% 50%,#000 30%,transparent 100%)`;
      grid.step = step;
    }
    // vignette (static)
    if (o.vignette !== false) {
      const v = layer();
      v.style.cssText += `;width:${W}px;height:${H}px;background:radial-gradient(ellipse 80% 75% at 50% 50%,rgba(0,0,0,0) 55%,rgba(0,0,0,${o.vignette ?? 0.35}) 100%)`;
    }
    // grain: one 256 px seeded tile, drawn once, tiled, offset per 1/12 s step
    let grain = null;
    const ga = o.grain ?? 0.07;
    if (ga > 0) {
      const T = 256;
      const cv = document.createElement("canvas");
      cv.width = cv.height = T;
      const cx = cv.getContext("2d");
      const img = cx.createImageData(T, T);
      const gr = prng((o.seed ?? 3) * 7919 + 1);
      for (let i = 0; i < T * T; i++) {
        const v = gr() < 0.5 ? 0 : 255;
        img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
        img.data[i * 4 + 3] = Math.round(gr() * 255);
      }
      cx.putImageData(img, 0, 0);
      grain = layer();
      grain.style.cssText += `;left:${-T}px;top:${-T}px;width:${W + T * 2}px;height:${H + T * 2}px;background-image:url(${cv.toDataURL()});background-size:${T}px ${T}px;opacity:${clamp(ga, 0, 1)}`;
      grain.T = T;
    }
    return {
      el,
      seek(t) {
        for (const b of blobs) {
          const x = b.x + drift(t, b.p, speed * b.k) * b.s * amp * 1.4 - b.s / 2;
          const y = b.y + drift(t, b.q, speed * b.k * 0.9) * b.s * amp - b.s / 2;
          b.el.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)`;
        }
        if (grid) {
          const gx = drift(t, 9.1, 0.25) * grid.step * 0.3;
          const gy = drift(t, 2.7, 0.22) * grid.step * 0.3;
          grid.style.transform = `translate(${gx.toFixed(2)}px,${gy.toFixed(2)}px)`;
        }
        if (grain && (o.grainFps ?? 0) > 0) {
          const f = Math.floor(t * o.grainFps);
          const h = Math.imul(f + 1, 2654435761) >>> 0;
          grain.style.transform = `translate(${h % grain.T}px,${(h >>> 8) % grain.T}px)`;
        }
      },
    };
  });
})();
