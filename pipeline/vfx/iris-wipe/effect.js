/* VFX iris-wipe: camera-iris transition. N metal blades (default 6) close on scene A, rotating as
   the aperture shrinks; at full close A is swapped for B and the blades open on it. Scene A pushes in
   slightly as the iris closes, B settles from a small push as it opens. blades: 0 = round iris.
   API: const fx = VFX["iris-wipe"](stage, { from, to, t0, dur?, cx?, cy?, at?, blades?, color?, edge?, hold? })
        fx.seek(t); fx.progress(t) -> 0..1 (0.5 = closed); fx.closed(t) -> bool
   stage: the container both scenes sit in (absolute, same size). from/to: scene elements.
   cx, cy: aperture centre in stage px (default: centre of `at` element, else stage centre). */
(function () {
  const { seg, lerp, io, o5, inn, farCorner, rectIn, el: mk } = VFX.util;
  VFX.css(
    "iris-wipe",
    `.vfx-iw{position:absolute;left:0;top:0;pointer-events:none;z-index:50;overflow:hidden}`,
  );
  const NS = "http://www.w3.org/2000/svg";
  VFX.register("iris-wipe", (stage, o = {}) => {
    const W = stage.offsetWidth;
    const H = stage.offsetHeight;
    const A = o.from;
    const B = o.to;
    const t0 = o.t0 ?? 0;
    const dur = o.dur ?? 1;
    const hold = o.hold ?? 0.06; // fully closed this long between the halves
    const n = o.blades ?? 6;
    const color = o.color ?? "#141417";
    const edge = o.edge ?? "rgba(255,255,255,.22)";
    let cx = o.cx;
    let cy = o.cy;
    if ((cx == null || cy == null) && o.at) {
      const r = rectIn(o.at, stage);
      cx ??= r.cx;
      cy ??= r.cy;
    }
    cx ??= W / 2;
    cy ??= H / 2;
    // open aperture clears the farthest corner (a polygon's inner edge sits at r * cos(pi / n))
    const R0 = (farCorner(cx, cy, W, H) * 1.06) / (n >= 3 ? Math.cos(Math.PI / n) : 1);
    const L = (W + H) * 3; // blade length: always past the stage
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "vfx-iw");
    svg.setAttribute("width", W);
    svg.setAttribute("height", H);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const defs = document.createElementNS(NS, "defs");
    defs.innerHTML = `<radialGradient id="vfx-iw-g${t0 * 1000 | 0}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${R0}">
<stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".25"/></radialGradient>`;
    svg.appendChild(defs);
    const gid = `vfx-iw-g${t0 * 1000 | 0}`;
    const blades = [];
    const sheens = [];
    if (n >= 3) {
      for (let i = 0; i < n; i++) {
        const g = document.createElementNS(NS, "g");
        const p = document.createElementNS(NS, "polygon");
        p.setAttribute("fill", color);
        p.setAttribute("stroke", edge);
        p.setAttribute("stroke-width", "2.5");
        p.setAttribute("stroke-linejoin", "round");
        const s = document.createElementNS(NS, "polygon");
        s.setAttribute("fill", `url(#${gid})`);
        s.setAttribute("opacity", (0.6 + 0.4 * ((i * 3) % n) / n).toFixed(2));
        g.appendChild(p);
        g.appendChild(s);
        svg.appendChild(g);
        blades.push(p);
        sheens.push(s);
      }
    } else {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("fill", color);
      p.setAttribute("fill-rule", "evenodd");
      const ring = document.createElementNS(NS, "circle");
      ring.setAttribute("fill", "none");
      ring.setAttribute("stroke", edge);
      ring.setAttribute("stroke-width", "3");
      svg.appendChild(p);
      svg.appendChild(ring);
      blades.push(p, ring);
    }
    stage.appendChild(svg);
    // scenes stay on their own layer for good: a layer Chromium promotes only while scaled would
    // change text antialiasing with seek order (not deterministic)
    if (o.push !== false) [A, B].forEach((s) => (s.style.willChange = "transform"));
    const mid = t0 + dur / 2;
    // aperture 0..1 (1 = open). Close accelerates in (io), open snaps out (o5) like a shutter.
    const aperture = (t) => {
      if (t < t0 || t > t0 + dur + hold) return 1;
      if (t <= mid) return 1 - io(seg(t, t0, mid));
      if (t <= mid + hold) return 0;
      return o5(seg(t, mid + hold, t0 + dur + hold));
    };
    const pts = (arr) => arr.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    return {
      el: svg,
      progress: (t) => (t < t0 ? 0 : t > t0 + dur + hold ? 1 : t <= mid ? 0.5 * io(seg(t, t0, mid)) : 0.5 + 0.5 * seg(t, mid + hold, t0 + dur + hold)),
      closed: (t) => t >= mid && t <= t0 + dur + hold,
      seek(t) {
        const a = aperture(t);
        const swapped = t >= mid;
        A.style.opacity = swapped ? "0" : "1";
        B.style.opacity = swapped ? "1" : "0";
        // camera: A pushes into the closing iris, B settles out of it
        const P = o.push === false ? 0 : 0.07;
        const pushA = 1 + P * inn(seg(t, t0, mid));
        const pushB = 1 + P * (1 - o5(seg(t, mid + hold, t0 + dur + hold + 0.25)));
        const ox = `${cx}px ${cy}px`;
        A.style.transformOrigin = ox;
        B.style.transformOrigin = ox;
        A.style.transform = `scale(${pushA.toFixed(4)})`;
        B.style.transform = `scale(${(swapped ? pushB : 1).toFixed(4)})`;
        if (a >= 1) {
          if (svg.parentNode) svg.remove();
          return;
        }
        if (!svg.parentNode) stage.appendChild(svg);
        const r = a * R0;
        if (n >= 3) {
          // blades turn ~60 deg over the full stroke, like a real diaphragm
          const rot = (1 - a) * (Math.PI / 3) * (o.turn ?? 1) + (o.angle ?? -Math.PI / 2);
          const V = [];
          for (let i = 0; i < n; i++) {
            const th = rot + (i * 2 * Math.PI) / n;
            V.push([cx + r * Math.cos(th), cy + r * Math.sin(th)]);
          }
          for (let i = 0; i < n; i++) {
            const v = V[i];
            const w = V[(i + 1) % n];
            let ex = w[0] - v[0];
            let ey = w[1] - v[1];
            const el = Math.hypot(ex, ey) || 1;
            if (r < 0.5) {
              const th = rot + ((i + 0.5) * 2 * Math.PI) / n + Math.PI / 2;
              ex = Math.cos(th);
              ey = Math.sin(th);
            } else {
              ex /= el;
              ey /= el;
            }
            const nx = ey; // outward normal (vertices run clockwise on screen)
            const ny = -ex;
            const poly = pts([v, [v[0] + ex * L, v[1] + ey * L], [v[0] + ex * L + nx * L, v[1] + ey * L + ny * L], [v[0] + nx * L, v[1] + ny * L]]);
            blades[i].setAttribute("points", poly);
            sheens[i].setAttribute("points", poly);
          }
        } else {
          const big = `M${-L},${-L}H${W + L}V${H + L}H${-L}Z`;
          const c = r < 0.5 ? "" : `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
          blades[0].setAttribute("d", big + c);
          blades[1].setAttribute("cx", cx);
          blades[1].setAttribute("cy", cy);
          blades[1].setAttribute("r", Math.max(0, r));
          blades[1].setAttribute("opacity", r < 1 ? 0 : 1);
        }
      },
    };
  });
})();
