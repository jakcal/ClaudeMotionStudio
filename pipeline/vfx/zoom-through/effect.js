/* VFX zoom-through: the camera dives into an element of scene A (log-space zoom, the element's
   centre glides to the stage centre) until it fills the frame; scene B grows out of the inside of
   that element, clipped to its on-screen box and corner radius, then owns the frame. One continuous
   move, no cut: the element becomes the next scene.
   API: const fx = VFX["zoom-through"](stage, { from, target, to, t0, dur?, fill?, fadeAt?, fadeTarget?, radius?, settle? })
        fx.seek(t); fx.at(t) -> { z, x, y } (camera on scene A)
   stage: container of both scenes. from: scene A (full stage, absolute). target: element inside A.
   to: scene B (full stage, absolute, opaque background). Times in design s. */
(function () {
  const { seg, lerp, io, out, step, rectIn } = VFX.util;
  VFX.register("zoom-through", (stage, o = {}) => {
    const W = stage.offsetWidth;
    const H = stage.offsetHeight;
    const A = o.from;
    const B = o.to;
    const T = rectIn(o.target, A);
    const t0 = o.t0 ?? 0;
    const dur = o.dur ?? 1.2;
    const tE = t0 + dur;
    const rad = o.radius ?? (parseFloat(getComputedStyle(o.target).borderTopLeftRadius) || 0);
    // zoom at which the target covers the stage (x fill, a touch more to bury its edges)
    const Z = Math.max(W / T.w, H / T.h) * (o.fill ?? 1.04);
    const lnZ = Math.log(Z);
    const fadeAt = o.fadeAt ?? 0.42; // share of the dive where B starts to show inside the target
    const kids = o.fadeTarget === false ? [] : [...o.target.children];
    A.style.transformOrigin = "0 0";
    B.style.transformOrigin = "0 0";
    // camera: log-space zoom with a slow start and a firm landing; the point to centre moves with the
    // zoom fraction (not on its own ease), so the target stays put on screen while it grows
    const at = (t) => {
      const e = io(seg(t, t0, tE));
      const z = Math.exp(lnZ * e);
      const k = Z > 1 ? (z - 1) / (Z - 1) : e;
      return { z, x: lerp(W / 2, T.cx, Math.pow(k, 0.55)), y: lerp(H / 2, T.cy, Math.pow(k, 0.55)) };
    };
    return {
      at,
      seek(t) {
        const { z, x, y } = at(t);
        const done = t >= tE;
        // target's box on screen
        const sx = (T.x - x) * z + W / 2;
        const sy = (T.y - y) * z + H / 2;
        const sw = T.w * z;
        const sh = T.h * z;
        A.style.visibility = done ? "hidden" : "inherit";
        A.style.transform = z > 1.0001 ? `translate(${(W / 2 - x * z).toFixed(2)}px,${(H / 2 - y * z).toFixed(2)}px) scale(${z.toFixed(5)})` : "none";
        const show = seg(t, t0 + dur * fadeAt, t0 + dur * Math.min(0.95, fadeAt + 0.3));
        // the target's own content clears just ahead of B so the two never read on top of each other
        const clear = io(seg(t, t0 + dur * (fadeAt - 0.12), t0 + dur * (fadeAt + 0.1)));
        kids.forEach((c) => (c.style.opacity = (1 - clear).toFixed(3)));
        if (t < t0 + dur * fadeAt) {
          B.style.visibility = "hidden";
          return;
        }
        B.style.visibility = "inherit";
        // B is laid into the target's screen box ("contain"); it lands a few % over 1 at the end of
        // the dive and springs back to exactly the frame
        const s = Math.min(sw / W, sh / H);
        const kE = Math.min(T.w * Z / W, T.h * Z / H);
        const k = done ? 1 + (kE - 1) * (o.settle === false ? 0 : 1 - step(t - tE, 1.6, 0.85)) : s;
        const bx = done ? (W - W * k) / 2 : sx + (sw - W * s) / 2;
        const by = done ? (H - H * k) / 2 : sy + (sh - H * s) / 2;
        B.style.transform = k < 0.9999 || k > 1.0001 ? `translate(${bx.toFixed(2)}px,${by.toFixed(2)}px) scale(${k.toFixed(5)})` : "none";
        // clip B to the target's screen box (in B's local px), radius fading out as it fills
        const lx = (X) => (X - bx) / k;
        const ly = (Y) => (Y - by) / k;
        const r = (rad * z * (1 - out(seg(t, t0 + dur * 0.7, tE)))) / k;
        B.style.clipPath = done ? "none" : `inset(${ly(sy).toFixed(2)}px ${(W - lx(sx + sw)).toFixed(2)}px ${(H - ly(sy + sh)).toFixed(2)}px ${lx(sx).toFixed(2)}px round ${Math.max(0, r).toFixed(2)}px)`;
        B.style.opacity = out(show).toFixed(3);
      },
    };
  });
})();
