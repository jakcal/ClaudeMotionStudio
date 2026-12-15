/* VFX flood: colour flood out of a source element. A disc grows from the source's centre (starting
   at the source's own size) until it clears the farthest stage corner (farCorner x 1.05) in ~0.33 s,
   holds full-frame while the film swaps what is underneath, then (optional) contracts into a target
   element, morphing from a disc into the target's box and radius. The film hides/shows scenes using
   fx.covered(t); the target is hidden while the flood lands on it and shown when it has landed.
   API: const fx = VFX.flood(stage, { source, target?, color, t0, dur?, hold?, back?, z? })
        fx.seek(t); fx.covered(t) -> bool (stage fully covered); fx.el (the disc, add content to it)
   Times in design s: grow t0..t0+dur, cover until t0+dur+hold, contract over `back` s. */
(function () {
  const { seg, lerp, o5, io, step, farCorner, rectIn, el: mk } = VFX.util;
  VFX.css("flood", `.vfx-fl{position:absolute;left:0;top:0;pointer-events:none;will-change:transform;transform-origin:0 0}`);
  VFX.register("flood", (stage, o = {}) => {
    const W = stage.offsetWidth;
    const H = stage.offsetHeight;
    const t0 = o.t0 ?? 0;
    const dur = o.dur ?? 0.33;
    const hold = o.hold ?? 0.5;
    const back = o.back ?? 0.55;
    const s = o.source ? rectIn(o.source, stage) : { cx: W / 2, cy: H / 2, w: 0, h: 0 };
    const tg = o.target ? rectIn(o.target, stage) : null;
    const tRad = tg ? (o.targetRadius ?? (parseFloat(getComputedStyle(o.target).borderTopLeftRadius) || 0)) : 0;
    const color = o.color ?? (o.source ? getComputedStyle(o.source).backgroundColor : "#0f172a");
    const r0 = Math.min(s.w, s.h) / 2;
    const R = farCorner(s.cx, s.cy, W, H) * 1.05;
    const Rt = tg ? farCorner(tg.cx, tg.cy, W, H) * 1.05 : 0;
    const disc = mk("div", "vfx-fl", stage);
    disc.style.background = color;
    disc.style.zIndex = o.z ?? 60;
    const tGrow = t0 + dur;
    const tBack = tGrow + hold;
    const tEnd = tBack + back;
    const rMin = tg ? Math.hypot(tg.w, tg.h) / 2 : 0; // disc that just circumscribes the target
    // box at t: [x, y, w, h, radius]
    const box = (t) => {
      if (!tg || t < tBack) {
        // grow: fast out of the source, soft landing past the farthest corner
        const r = lerp(r0, R, o5(seg(t, t0, tGrow)));
        return [s.cx - r, s.cy - r, 2 * r, 2 * r, r];
      }
      // contract around the target in log space, then a spring turns the disc into the target's box
      const q = seg(t, tBack, tEnd);
      const r = Math.exp(lerp(Math.log(Rt), Math.log(rMin), io(q)));
      const m = Math.min(1.03, step(t - (tBack + back * 0.6), 2.4, 0.78));
      const w = lerp(2 * r, tg.w, m);
      const h = lerp(2 * r, tg.h, m);
      const rad = Math.max(0, lerp(r, tRad, Math.min(1, m)));
      return [tg.cx - w / 2, tg.cy - h / 2, w, h, rad];
    };
    const settle = tEnd + 0.22; // disc fades off the landed target over this tail
    return {
      el: disc,
      covered(t) {
        if (t < tGrow) return false;
        if (!tg || t < tBack) return true;
        const [x, y, w, h] = box(t);
        return farCorner(x + w / 2 - 0, y + h / 2, W, H) <= w / 2;
      },
      seek(t) {
        const on = t >= t0 && (tg ? t < settle : true);
        disc.style.display = on ? "block" : "none";
        if (o.target) o.target.style.visibility = tg && t >= tBack && t < tEnd - 0.04 ? "hidden" : "inherit";
        disc.style.opacity = tg ? (1 - seg(t, tEnd, settle)).toFixed(3) : "1";
        if (!on) return;
        const [x, y, w, h, rad] = box(t);
        disc.style.width = `${w.toFixed(2)}px`;
        disc.style.height = `${h.toFixed(2)}px`;
        disc.style.borderRadius = `${rad.toFixed(2)}px`;
        disc.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)`;
      },
    };
  });
})();
