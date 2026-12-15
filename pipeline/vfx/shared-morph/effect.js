/* VFX shared-morph: shared-element handoff. Element A's box (position, size, corner radius, colour,
   shadow) springs into element B's box along a slight arc; A's content rides inside the moving shape
   and fades out under its own mask, B's content fades and settles in. FLIP-style: both boxes are
   measured with rectIn at factory time; nothing is cloned, the real A and B are moved and clipped.
   API: const fx = VFX["shared-morph"](from, to, { t0, dur?, stage?, radius?, arc?, z? }); fx.seek(t)
        fx.progress(t) -> spring 0..1
   from / to: positioned elements (absolute/relative) whose own background, radius and shadow ARE
   the shape. B is hidden before the morph, A after. radius: [fromPx, toPx] (default: computed). */
(function () {
  const { seg, lerp, io, out, step, rectIn, el: mk } = VFX.util;
  VFX.css(
    "shared-morph",
    `.vfx-sm-shell{position:absolute;left:0;top:0;pointer-events:none}
.vfx-sm-bare{background:transparent!important;box-shadow:none!important;border-color:transparent!important}`,
  );
  const rgba = (c) => {
    const m = String(c).match(/[\d.]+/g) || [0, 0, 0, 0];
    return [+m[0], +m[1], +m[2], m[3] == null ? 1 : +m[3]];
  };
  VFX.register("shared-morph", (A, B, o = {}) => {
    const stage = o.stage ?? A.offsetParent ?? A.parentElement;
    const t0 = o.t0 ?? 0;
    const dur = o.dur ?? 0.8;
    const f = (o.f ?? 1.25) / dur; // spring frequency so it settles in about dur
    const zr = o.z ?? 0.8;
    const ra = rectIn(A, stage);
    const rb = rectIn(B, stage);
    const csA = getComputedStyle(A);
    const csB = getComputedStyle(B);
    const ca = rgba(csA.backgroundColor);
    const cb = rgba(csB.backgroundColor);
    const radA = o.radius?.[0] ?? (parseFloat(csA.borderTopLeftRadius) || 0);
    const radB = o.radius?.[1] ?? (parseFloat(csB.borderTopLeftRadius) || 0);
    const zi = o.zIndex ?? 40;
    const shA = mk("div", "vfx-sm-shell", stage);
    const shB = mk("div", "vfx-sm-shell", stage);
    shA.style.background = `rgba(${ca.join(",")})`;
    shB.style.background = `rgba(${cb.join(",")})`;
    shA.style.boxShadow = csA.boxShadow === "none" ? "" : csA.boxShadow;
    shB.style.boxShadow = csB.boxShadow === "none" ? "" : csB.boxShadow;
    shA.style.zIndex = zi;
    shB.style.zIndex = zi;
    const keep = { A: A.style.zIndex, B: B.style.zIndex };
    const dist = Math.hypot(rb.cx - ra.cx, rb.cy - ra.cy);
    const nx = dist ? -(rb.cy - ra.cy) / dist : 0;
    const ny = dist ? (rb.cx - ra.cx) / dist : 0;
    const arc = (o.arc ?? 0.1) * dist;
    const tEnd = t0 + dur * 1.35;
    const prog = (t) => step(t - t0, f, zr);
    // place a real element E (rect r) so its centre rides the shell, clipped to the shell box
    const ride = (E, r, box, k, op) => {
      const [x, y, w, h, rad] = box;
      const dx = x + w / 2 - r.cx;
      const dy = y + h / 2 - r.cy;
      const lx = (X) => (X - (r.cx + dx)) / k + r.w / 2;
      const ly = (Y) => (Y - (r.cy + dy)) / k + r.h / 2;
      const l = lx(x);
      const rr = r.w - lx(x + w);
      const tp = ly(y);
      const bt = r.h - ly(y + h);
      E.style.transform = `translate(${dx.toFixed(2)}px,${dy.toFixed(2)}px) scale(${k.toFixed(4)})`;
      E.style.clipPath = `inset(${tp.toFixed(2)}px ${rr.toFixed(2)}px ${bt.toFixed(2)}px ${l.toFixed(2)}px round ${(rad / k).toFixed(2)}px)`;
      E.style.opacity = op.toFixed(3);
      E.style.zIndex = zi + 1;
    };
    const reset = (E, z) => {
      E.classList.remove("vfx-sm-bare");
      E.style.transform = "";
      E.style.clipPath = "";
      E.style.opacity = "";
      E.style.zIndex = z;
    };
    return {
      shells: [shA, shB],
      progress: prog,
      seek(t) {
        const before = t < t0;
        const after = t >= tEnd;
        if (before || after) {
          shA.style.display = shB.style.display = "none";
          reset(A, keep.A);
          reset(B, keep.B);
          A.style.visibility = before ? "inherit" : "hidden";
          B.style.visibility = before ? "hidden" : "inherit";
          return;
        }
        const p = prog(t);
        const pc = Math.max(0, Math.min(1, p));
        const bow = Math.sin(Math.PI * pc) * arc;
        const cx = lerp(ra.cx, rb.cx, p) + nx * bow;
        const cy = lerp(ra.cy, rb.cy, p) + ny * bow;
        const w = Math.max(1, lerp(ra.w, rb.w, p));
        const h = Math.max(1, lerp(ra.h, rb.h, p));
        const rad = Math.max(0, Math.min(w / 2, h / 2, lerp(radA, radB, pc)));
        const box = [cx - w / 2, cy - h / 2, w, h, rad];
        for (const s of [shA, shB]) {
          s.style.display = "block";
          s.style.width = `${w.toFixed(2)}px`;
          s.style.height = `${h.toFixed(2)}px`;
          s.style.borderRadius = `${rad.toFixed(2)}px`;
          s.style.transform = `translate(${box[0].toFixed(2)}px,${box[1].toFixed(2)}px)`;
        }
        // colour and shadow hand over with the box (spring progress), A's glow leaves once B is opaque
        const cB = io(seg(pc, 0.04, 0.7));
        shB.style.opacity = cB.toFixed(3);
        shA.style.opacity = (1 - seg(cB, 0.8, 1)).toFixed(3);
        A.style.visibility = "inherit";
        B.style.visibility = "inherit";
        A.classList.add("vfx-sm-bare");
        B.classList.add("vfx-sm-bare");
        // A's content leaves early (it would be squashed), B's arrives once the box is close
        const outA = out(seg(t, t0, t0 + dur * 0.24));
        const inB = out(seg(t, t0 + dur * 0.2, t0 + dur * 0.62));
        ride(A, ra, box, 1 - 0.06 * outA, 1 - outA);
        ride(B, rb, box, 0.95 + 0.05 * Math.min(1, p), inB);
      },
    };
  });
})();
