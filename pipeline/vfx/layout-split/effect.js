/* VFX layout-split: split-screen scaffold. Landscape (16:9, 1:1): a text column on one side, the visual on
   the other. Portrait (9:16, 4:5): the visual on top, a text panel at the bottom. The panel slides in from
   its edge on a spring, an accent divider springs along the seam, the text rises, the visual settles from
   a slight zoom, then everything idles with a small drift.
   API: const L = VFX["layout-split"](stage, { W, H, side?, ratio?, t0?, ground?, panel?, ink?, accent? });
        L.slots.text, L.slots.visual (empty positioned flex boxes, content centred); L.seek(t)
   side: landscape "left" | "right" = where the text column goes; portrait "bottom" (default) | "top". */
(function () {
  const { clamp, lerp, step, drift, el } = VFX.util;
  VFX.css(
    "layout-split",
    `.vfx-sp-root{position:absolute;inset:0;overflow:hidden}
.vfx-sp-vis,.vfx-sp-pan{position:absolute;overflow:hidden}
.vfx-sp-slot{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center}
.vfx-sp-visual{align-items:center}
.vfx-sp-div{position:absolute;border-radius:99px}
.vfx-sp-tick{position:absolute;border-radius:99px;box-shadow:0 6px 18px rgba(0,0,0,.25)}`,
  );
  function safe(W, H) {
    const s = Math.min(W, H) / 1080;
    const r = H / W;
    if (r > 1.6) return { s, l: 72 * s, t: 300 * s, r: 140 * s, b: 350 * s };
    if (r > 1.1) return { s, l: 60 * s, t: 60 * s, r: 60 * s, b: 120 * s };
    if (r > 0.8) return { s, l: 60 * s, t: 60 * s, r: 60 * s, b: 60 * s };
    return { s, l: 96 * s, t: 64 * s, r: 96 * s, b: 140 * s };
  }
  const px = (v) => `${v.toFixed(1)}px`;
  VFX.register("layout-split", (stage, o = {}) => {
    const W = o.W ?? stage.offsetWidth;
    const H = o.H ?? stage.offsetHeight;
    const z = safe(W, H);
    const s = z.s;
    const land = W / H >= 0.95;
    const side = o.side ?? (land ? "left" : "bottom");
    const ratio = clamp(o.ratio ?? (land ? 0.42 : 0.4), 0.2, 0.8);
    const t0 = o.t0 ?? 0;
    const ground = o.ground ?? "#ece8df";
    const panel = o.panel ?? "#15171b";
    const ink = o.ink ?? "#f6f3ec";
    const accent = o.accent ?? "#ff6a2a";

    const root = el("div", "vfx-sp-root", stage);
    root.style.backgroundImage = `linear-gradient(${ground},${ground})`;
    const vis = el("div", "vfx-sp-vis", root);
    const pan = el("div", "vfx-sp-pan", root);
    pan.style.background = panel;
    pan.style.color = ink;
    const div = el("div", "vfx-sp-div", root);
    div.style.background = accent;
    const tick = el("div", "vfx-sp-tick", root);
    tick.style.background = accent;
    const text = el("div", "vfx-sp-slot vfx-sp-text", pan);
    const visual = el("div", "vfx-sp-slot vfx-sp-visual", vis);

    // geometry: the seam position along the split axis, panel box, slot boxes (stage px)
    const g = {};
    const box = (e, x, y, w, h) => Object.assign(e.style, { left: px(x), top: px(y), width: px(w), height: px(h) });
    const thick = 10 * s;
    if (land) {
      const pw = W * ratio;
      const left = side !== "right";
      const px0 = left ? 0 : W - pw;
      box(pan, px0, 0, pw, H);
      box(vis, left ? pw : 0, 0, W - pw, H);
      const inner = 64 * s;
      // text slot coordinates are relative to the panel
      box(text, left ? z.l : inner, z.t, pw - (left ? z.l + inner : inner + z.r), H - z.t - z.b);
      box(visual, left ? inner : z.l, z.t, W - pw - (left ? inner + z.r : z.l + inner), H - z.t - z.b);
      box(div, (left ? pw : W - pw) - thick / 2, -thick, thick, H + 2 * thick);
      box(tick, (left ? pw : W - pw) - thick * 1.6, H * 0.5 - 70 * s, thick * 3.2, 140 * s);
      Object.assign(g, { land, from: left ? -1 : 1, axis: "X" });
    } else {
      const ph = H * ratio;
      const bottom = side !== "top";
      const py0 = bottom ? H - ph : 0;
      box(pan, 0, py0, W, ph);
      box(vis, 0, bottom ? 0 : ph, W, H - ph);
      const inner = 56 * s;
      if (bottom) {
        box(text, z.l, inner, W - z.l - z.r, ph - inner - z.b);
        box(visual, z.l, z.t, W - z.l - z.r, H - ph - z.t - inner);
      } else {
        // text on top: the panel holds the safe top band, the visual sits low
        box(text, z.l, z.t, W - z.l - z.r, ph - z.t - inner);
        box(visual, z.l, inner, W - z.l - z.r, H - ph - inner - z.b);
      }
      box(div, -thick, (bottom ? H - ph : ph) - thick / 2, W + 2 * thick, thick);
      box(tick, W * 0.5 - 70 * s, (bottom ? H - ph : ph) - thick * 1.6, 140 * s, thick * 3.2);
      Object.assign(g, { land, from: bottom ? 1 : -1, axis: "Y" });
    }
    div.style.transformOrigin = land ? "50% 0" : g.from < 0 ? "100% 50%" : "0 50%";

    return {
      root,
      slots: { text, visual },
      seek(t) {
        // repaint the whole root every seek: Chromium's partial raster otherwise keeps sub-pixel edges of
        // the previous frame, so a frame would depend on the seek order (invisible: a solid gradient shift)
        root.style.backgroundPosition = `${Math.round(t * 1000) % 7}px 0`;
        const pIn = step(t - t0, 1.5, 0.8); // panel slide
        const pDiv = Math.min(1.06, step(t - t0 - 0.12, 1.7, 0.74));
        const pTx = step(t - t0 - 0.38, 1.9, 0.8);
        const pVis = step(t - t0 - 0.18, 1.3, 0.82);
        const idle = t - t0;
        // panel slides from its outer edge
        pan.style.transform = `translate${g.axis}(${((1 - pIn) * 100 * g.from).toFixed(2)}%)`;
        // divider grows along the seam, then breathes a little
        const breathe = 1 + 0.08 * drift(idle, 3, 0.9) * clamp(pDiv);
        div.style.transform = g.land ? `scaleY(${pDiv.toFixed(4)}) scaleX(${breathe.toFixed(3)})` : `scaleX(${pDiv.toFixed(4)}) scaleY(${breathe.toFixed(3)})`;
        div.style.opacity = clamp(pDiv * 3).toFixed(3);
        // small pill riding the seam, slides along it with the drift
        const along = drift(idle, 7, 0.6) * 40 * s;
        const tp = step(t - t0 - 0.5, 2, 0.76);
        tick.style.transform = `translate${g.land ? "Y" : "X"}(${along.toFixed(1)}px) scale(${tp.toFixed(3)})`;
        tick.style.opacity = clamp(tp * 2).toFixed(3);
        // text rises
        const ty = (1 - pTx) * 70 * s + drift(idle, 11, 0.5) * 3 * s;
        text.style.transform = `translateY(${ty.toFixed(1)}px)`;
        text.style.opacity = clamp(pTx * 1.6).toFixed(3);
        // visual settles from a slight zoom and drifts
        const sc = lerp(1.08, 1, pVis) + 0.006 * drift(idle, 5, 0.7);
        const dx = drift(idle, 13, 0.55) * 6 * s;
        const dy = drift(idle, 17, 0.5) * 6 * s;
        visual.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) scale(${sc.toFixed(4)})`;
        visual.style.opacity = clamp(pVis * 1.4).toFixed(3);
      },
    };
  });
})();
