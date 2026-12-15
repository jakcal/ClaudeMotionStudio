/* VFX layout-grid: a wall of mini screens. Cells cascade in diagonally (rise + scale on a spring), idle with
   a small independent drift, then one cell zooms to fill the safe zone (focus) while the others shrink,
   dim and push away from it; optionally it returns to the grid at focus.t1.
   Default grid by shape: 16:9 3x2, 1:1 2x2, 4:5 2x2, 9:16 2x3 (override with cols / rows, e.g. 3x3).
   API: const L = VFX["layout-grid"](stage, { W, H, cols?, rows?, t0?, stagger?, gap?, focus?: { index, t, t1? } });
        L.slots.cells[i] (rounded mini screens, row-major, fill them at cell size); L.frames[i] (the
        transformed cell boxes); L.cellSize {w, h};
        L.seek(t) */
(function () {
  const { clamp, lerp, step, drift, el } = VFX.util;
  VFX.css(
    "layout-grid",
    `.vfx-gr-root{position:absolute;inset:0;overflow:hidden}
.vfx-gr-cell{position:absolute;left:0;top:0;overflow:hidden;box-sizing:border-box;background:#fff;transform-origin:50% 50%}
.vfx-gr-slot{position:absolute;inset:0;overflow:hidden}
.vfx-gr-dim{position:absolute;inset:0;pointer-events:none}`,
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
  VFX.register("layout-grid", (stage, o = {}) => {
    const W = o.W ?? stage.offsetWidth;
    const H = o.H ?? stage.offsetHeight;
    const z = safe(W, H);
    const s = z.s;
    const ar = W / H;
    const cols = o.cols ?? (ar > 1.4 ? 3 : 2);
    const rows = o.rows ?? (ar > 1.4 ? 2 : ar < 0.7 ? 3 : 2);
    const t0 = o.t0 ?? 0;
    const st = o.stagger ?? 0.09;
    const gap = (o.gap ?? 28) * s;
    const focus = o.focus ?? null;
    const aw = W - z.l - z.r;
    const ah = H - z.t - z.b;
    const cw = (aw - gap * (cols - 1)) / cols;
    const ch = (ah - gap * (rows - 1)) / rows;
    const scx = z.l + aw / 2;
    const scy = z.t + ah / 2;

    const root = el("div", "vfx-gr-root", stage);
    const ground = o.ground ?? "rgba(128,128,128,.004)";
    root.style.backgroundImage = `linear-gradient(${ground},${ground})`;
    const frames = [];
    const cells = [];
    const dims = [];
    const pos = [];
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const cell = el("div", "vfx-gr-cell", root);
        Object.assign(cell.style, {
          width: px(cw),
          height: px(ch),
          borderRadius: px(26 * s),
          boxShadow: `0 0 0 ${px(2 * s)} rgba(20,22,26,.07),0 ${px(30 * s)} ${px(70 * s)} ${px(-26 * s)} rgba(15,17,25,.4)`,
        });
        const slot = el("div", "vfx-gr-slot", cell);
        dims.push(el("div", "vfx-gr-dim", cell)); // shade over the slot while another cell has the focus
        frames.push(cell);
        cells.push(slot);
        const x = z.l + c * (cw + gap);
        const y = z.t + r * (ch + gap);
        pos.push({ x, y, cx: x + cw / 2, cy: y + ch / 2, d: (r + c) * st, r, c });
      }
    const fi = focus ? clamp(Math.round(focus.index), 0, cells.length - 1) : -1;
    const zoom = Math.min(aw / cw, ah / ch);

    return {
      root,
      frames,
      cellSize: { w: cw, h: ch },
      slots: { cells },
      seek(t) {
        root.style.backgroundPosition = `${Math.round(t * 1000) % 7}px 0`; // full repaint: frames independent of seek order
        const idle = t - t0;
        let f = 0;
        if (focus) {
          f = step(t - focus.t, 1.05, 0.82);
          if (focus.t1 != null) f -= step(t - focus.t1, 1.05, 0.82);
        }
        const fk = clamp(f);
        const fp = fi >= 0 ? pos[fi] : null;
        frames.forEach((cell, i) => {
          const P = pos[i];
          const dim = dims[i];
          const p = step(t - t0 - P.d, 1.7, 0.76);
          const k = clamp(p);
          let x = P.x + drift(idle, 3 + i * 1.7, 0.5) * 4 * s * k;
          let y = P.y + (1 - p) * 120 * s + drift(idle, 9 + i * 2.3, 0.45) * 4 * s * k;
          let sc = lerp(0.82, 1, p);
          let op = clamp(p * 2.2);
          let shade = 0;
          let zi = 1;
          if (fp) {
            if (i === fi) {
              // move to the safe-zone centre and grow to fill it
              x += (scx - P.cx) * f;
              y += (scy - P.cy) * f;
              sc *= 1 + (zoom - 1) * f;
              zi = 3;
            } else {
              // recede: shrink, dim, push away from the focused cell
              const vx = P.cx - fp.cx;
              const vy = P.cy - fp.cy;
              const n = Math.hypot(vx, vy) || 1;
              x += (vx / n) * 90 * s * f;
              y += (vy / n) * 90 * s * f;
              sc *= 1 - 0.14 * f;
              // dim with an overlay, not opacity: a cell coming back from opacity < 1 rasterises
              // differently in Chromium, so the frame would depend on the seek order
              shade = 0.62 * fk;
            }
          }
          cell.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${sc.toFixed(4)})`;
          cell.style.opacity = op.toFixed(3);
          cell.style.zIndex = zi;
          dim.style.background = `rgba(16,17,20,${shade.toFixed(3)})`;
        });
      },
    };
  });
})();
