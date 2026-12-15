/* VFX masked-rise: kinetic headline. Each word rises out of a mask (translateY 105% -> 0) with a
   stagger and a small rotation; *accent words take the accent colour with a moving gradient; optional exit.
   API: const fx = VFX["masked-rise"](el, { text, t0, t1?, stagger?, dur?, accent?, accent2? }); fx.seek(t)
   el: an empty block element (font, size, colour and position come from the film's CSS). Times: design s. */
(function () {
  const { seg, out, inn, step, parseWords } = VFX.util;
  VFX.css(
    "masked-rise",
    `.vfx-mr-w{display:inline-block;overflow:hidden;vertical-align:top;padding:0 .04em .08em;margin:0 -.04em -.08em}
.vfx-mr-w>span{display:inline-block;will-change:transform}
.vfx-mr-acc{background:linear-gradient(90deg,var(--vfx-acc),var(--vfx-acc2),var(--vfx-acc));background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent}`,
  );
  VFX.register("masked-rise", (el, o = {}) => {
    const t0 = o.t0 ?? 0;
    const t1 = o.t1 ?? null; // exit start (null = stays)
    const st = o.stagger ?? 0.055;
    const dur = o.dur ?? 0.42;
    if (o.accent) el.style.setProperty("--vfx-acc", o.accent);
    el.style.setProperty("--vfx-acc2", o.accent2 ?? o.accent ?? "currentColor");
    if (!o.accent) el.style.setProperty("--vfx-acc", "currentColor");
    const words = parseWords(o.text ?? el.textContent);
    el.innerHTML = words.map((w) => `<span class="vfx-mr-w"><span${w.accent ? ' class="vfx-mr-acc"' : ""}>${w.text}</span></span>`).join(" ");
    const spans = [...el.querySelectorAll(".vfx-mr-w>span")];
    return {
      words: spans,
      seek(t) {
        spans.forEach((s, i) => {
          const a = t0 + i * st;
          const p = o.spring ? Math.min(1.08, step(t - a, 2.4, 0.74)) : out(seg(t, a, a + dur));
          let y = (1 - p) * 105;
          const r = (1 - p) * 4;
          if (t1 != null) y -= inn(seg(t, t1 + i * 0.03, t1 + i * 0.03 + 0.28)) * 110;
          s.style.transform = `translateY(${y.toFixed(2)}%) rotate(${r.toFixed(2)}deg)`;
          if (s.classList.contains("vfx-mr-acc")) s.style.backgroundPosition = `${((t - a) * 40) % 200}% 0`;
        });
      },
    };
  });
})();
