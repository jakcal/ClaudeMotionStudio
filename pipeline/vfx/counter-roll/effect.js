/* VFX counter-roll: odometer number. Every digit is a vertical 0-9 strip that rolls to its target with a
   spring (a small right-to-left cascade), leading digits and their group separators open and close as the
   number grows or shrinks, with a fixed prefix/suffix ("MAD 12,480.00"). Several targets over time.
   API: const fx = VFX["counter-roll"](el, { values:[[t, n], ...], decimals, prefix, suffix, sep, point, stagger, f, z });
        fx.seek(t); fx.valueAt(t) (the eased value, for a bar or a gauge that follows the number)
   el: an empty inline/block element (font, size, colour from the film's CSS; tabular figures forced).
   n >= 0. Times: design s. */
(function () {
  const { clamp, springTo } = VFX.util;
  VFX.css(
    "counter-roll",
    `.vfx-cr{display:inline-flex;align-items:flex-end;white-space:pre;font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1}
.vfx-cr-s{display:inline-block;position:relative;overflow:hidden;height:1.2em;line-height:1.2em;vertical-align:bottom;
-webkit-mask-image:linear-gradient(180deg,transparent 0,#000 18%,#000 82%,transparent);mask-image:linear-gradient(180deg,transparent 0,#000 18%,#000 82%,transparent)}
.vfx-cr-r{position:absolute;left:0;top:0;width:100%;text-align:center;will-change:transform}
.vfx-cr-r span{display:block;height:1.2em}
.vfx-cr-g{display:inline-block;overflow:hidden;vertical-align:bottom;height:1.2em;line-height:1.2em;text-align:center}
.vfx-cr-x{display:inline-block;height:1.2em;line-height:1.2em;vertical-align:bottom}`,
  );
  VFX.register("counter-roll", (el, o = {}) => {
    const vals = (o.values && o.values.length ? o.values : [[0, Number(el.textContent) || 0]]).map(([t, n]) => [t, Math.abs(+n)]);
    const dec = o.decimals ?? 0;
    const sep = o.sep ?? ",";
    const point = o.point ?? ".";
    const st = o.stagger ?? 0.03;
    const f = o.f ?? 2.1;
    const z = o.z ?? 0.78;
    const scaleI = (n) => Math.round(n * Math.pow(10, dec));
    const intLen = (n) => Math.max(1, String(Math.floor(scaleI(n) / Math.pow(10, dec))).length);
    const maxInt = Math.max(...vals.map(([, n]) => intLen(n)));
    el.textContent = "";
    el.classList.add("vfx-cr");
    // measure a digit and the separator at the element's own font
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
    el.appendChild(probe);
    probe.textContent = "0";
    const dw = probe.offsetWidth;
    probe.textContent = sep;
    const sw = probe.offsetWidth;
    el.removeChild(probe);
    const add = (cls, txt) => {
      const s = document.createElement("span");
      if (cls) s.className = cls;
      if (txt != null) s.textContent = txt;
      el.appendChild(s);
      return s;
    };
    if (o.prefix) add("vfx-cr-x vfx-cr-pre", o.prefix);
    const slots = []; // {k: power of ten, strip, box}
    const seps = []; // {j, box}
    const makeDigit = (k) => {
      const box = add("vfx-cr-s");
      box.style.width = `${dw}px`;
      const strip = document.createElement("span");
      strip.className = "vfx-cr-r";
      strip.innerHTML = "0123456789".split("").map((d) => `<span>${d}</span>`).join("");
      box.appendChild(strip);
      slots.push({ k, box, strip });
    };
    for (let j = maxInt - 1; j >= 0; j--) {
      makeDigit(j);
      if (j > 0 && j % 3 === 0 && sep) {
        const g = add("vfx-cr-g", sep);
        seps.push({ j, box: g });
      }
    }
    if (dec > 0) {
      add("vfx-cr-x", point);
      for (let k = -1; k >= -dec; k--) makeDigit(k);
    }
    if (o.suffix) add("vfx-cr-x vfx-cr-suf", o.suffix);

    const digitOf = (n, k) => Math.floor(scaleI(n) / Math.pow(10, k + dec)) % 10;
    slots.forEach((s, i) => {
      // right-hand digits start a beat later: the roll ripples left to right like a mechanical counter
      const d = i * st;
      s.keys = vals.map(([t, n]) => [t + d, digitOf(n, s.k)]);
      s.vis = s.k < 0 ? null : vals.map(([t, n]) => [t, s.k < intLen(n) ? 1 : 0]);
    });
    const visOf = (j, t) => {
      const s = slots.find((x) => x.k === j);
      return s && s.vis ? clamp(springTo(t, s.vis, 2.2, 0.86)) : 1;
    };
    return {
      el,
      valueAt: (t) => springTo(t, vals, f, z),
      seek(t) {
        for (const s of slots) {
          const p = clamp(springTo(t, s.keys, f, z), -0.35, 9.35);
          s.strip.style.transform = `translateY(${(-p * 1.2).toFixed(4)}em)`;
          if (s.vis) {
            const v = visOf(s.k, t);
            s.box.style.width = `${(dw * v).toFixed(2)}px`;
            s.box.style.opacity = v.toFixed(3);
          }
        }
        for (const g of seps) {
          const v = visOf(g.j, t);
          g.box.style.width = `${(sw * v).toFixed(2)}px`;
          g.box.style.opacity = v.toFixed(3);
        }
      },
    };
  });
})();
