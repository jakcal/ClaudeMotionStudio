/* VFX slide-stack: scenes or cards as a deck. When the next card arrives it pushes in from one side
   with a spring and a small tilt that straightens, while every card under it steps back into the
   deck: scales down, peeks out on the opposite edge and dims. Cards deeper than `depth` fade away.
   API: const fx = VFX["slide-stack"](cards, { times, dir?, gap?, shrink?, dim?, depth?, enterFirst?, f?, z? })
        fx.seek(t); fx.front(t) -> index of the card in front
   cards: elements stacked in the same place (position:absolute, same box). times[i]: design s when
   card i arrives (times[0] = when the first one enters if enterFirst, else it is there from the start).
   dir: side the next card comes from, "up" (from below, default) | "down" | "left" (from the right) | "right". */
(function () {
  const { seg, step } = VFX.util;
  VFX.register("slide-stack", (cards, o = {}) => {
    const n = cards.length;
    const times = o.times ?? cards.map((_, i) => i);
    const dir = o.dir ?? "up";
    const F = o.f ?? 1.9;
    const Z = o.z ?? 0.8;
    const gap = o.gap ?? 34; // px each deck level peeks out
    const shrink = o.shrink ?? 0.055; // scale lost per deck level
    const dimK = o.dim ?? 0.1; // darkening per deck level
    const depth = o.depth ?? 3;
    const box = cards[0].offsetParent ?? cards[0].parentElement;
    const SW = box.offsetWidth;
    const SH = box.offsetHeight;
    const ax = dir === "left" || dir === "right";
    const sgn = dir === "up" || dir === "left" ? 1 : -1; // + = comes from bottom / right
    // no will-change and no opacity overlay: both made Chromium's raster depend on the previous
    // frame (seek order changed the image). Dimming is a brightness filter, translations whole px.
    // travel: from the card's resting place to just past the stage edge on the entry side
    const travel = cards.map((c) => {
      const x = c.offsetLeft;
      const y = c.offsetTop;
      if (ax) return (sgn > 0 ? SW - x : x + c.offsetWidth) + 40;
      return (sgn > 0 ? SH - y : y + c.offsetHeight) + 40;
    });
    const origin = { up: "50% 0", down: "50% 100%", left: "0 50%", right: "100% 50%" }[dir];
    const enter = (i, t) => (i === 0 && !o.enterFirst ? 1 : step(t - times[i], F, Z));
    return {
      front(t) {
        let k = 0;
        times.forEach((tt, i) => t >= tt && (k = i));
        return k;
      },
      seek(t) {
        cards.forEach((c, i) => {
          const e = enter(i, t);
          let d = 0;
          for (let j = i + 1; j < n; j++) d += Math.max(0, step(t - times[j], F, Z));
          const arrived = i === 0 && !o.enterFirst ? true : t >= times[i];
          const fade = 1 - seg(d, depth - 1, depth);
          // every style is written every seek, hidden or not, so no stale state survives
          c.style.visibility = !arrived || fade <= 0 ? "hidden" : "inherit";
          c.style.zIndex = String(10 + i);
          const off = (1 - e) * travel[i] * sgn; // entry slide
          const peek = -d * gap * sgn; // deck levels peek out on the far edge
          const tilt = (1 - Math.min(1, e)) * 4 * sgn * (ax ? -1 : 1);
          const s = 1 - shrink * d;
          const tx = ax ? off + peek : 0;
          const ty = ax ? 0 : off + peek;
          c.style.transformOrigin = origin;
          c.style.transform = `translate(${Math.round(tx)}px,${Math.round(ty)}px) rotate(${tilt.toFixed(3)}deg) scale(${s.toFixed(4)})`;
          c.style.opacity = fade.toFixed(3);
          const dm = Math.min(0.6, d * dimK);
          c.style.filter = dm < 0.002 ? "" : `brightness(${(1 - dm).toFixed(3)})`;
        });
      },
    };
  });
})();
