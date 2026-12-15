/* VFX word-swap: a fixed sentence with one live slot. The slot's word swaps through a list: the old
   word masks up and out, the new one springs up from below, and the slot's width springs to the new
   word so the sentence re-flows smoothly around it. Optional soft accent pill behind the slot.
   API: const fx = VFX["word-swap"](el, { text, words, times?, every?, t0?, accent?, pill?, hold? }); fx.seek(t)
   el: a block element (font, size, colour, alignment from the film's CSS). text: the sentence with "{}"
   where the slot goes (default: el's text, slot appended). *word = accent, ~ = nbsp, | = line break.
   Put the slot at a line end (or alone on its line) so its width changes never re-wrap the sentence.
   times[i] = design s when words[i] arrives (default t0 + i * every). The last word stays. */
(function () {
  const { seg, inn, step, springTo, parseWords, el: mk } = VFX.util;
  VFX.css(
    "word-swap",
    `.vfx-ws-slot{display:inline-block;position:relative;vertical-align:top;white-space:nowrap;overflow:hidden;padding:0 0 .1em;margin:0 0 -.1em}
.vfx-ws-w{position:absolute;left:0;top:0;white-space:nowrap;will-change:transform}
.vfx-ws-acc{color:var(--vfx-acc)}
.vfx-ws-pill{position:absolute;left:0;top:.06em;bottom:.04em;border-radius:.22em;background:var(--vfx-acc);opacity:.12;pointer-events:none}
.vfx-ws-in{display:inline-block;position:relative}
.vfx-ws-fw{display:inline-block}`,
  );
  VFX.register("word-swap", (el, o = {}) => {
    const words = o.words ?? ["word"];
    const t0 = o.t0 ?? 0;
    const every = o.every ?? 1;
    const times = o.times ?? words.map((_, i) => t0 + i * every);
    const accent = o.accent ?? "currentColor";
    const pad = o.pill ? 0.14 : 0; // em of side padding inside the pill
    el.style.setProperty("--vfx-acc", accent);
    const raw = o.text ?? el.textContent.trim();
    const tpl = raw.includes("{}") ? raw : `${raw} {}`;
    const [pre, post] = tpl.split("{}");
    const html = (s) =>
      parseWords(s.replace(/\|/g, " | "))
        .map((w) => (w.text === "|" ? "<br>" : `<span class="vfx-ws-fw${w.accent ? " vfx-ws-acc" : ""}">${w.text}</span>`))
        .join(" ")
        .replace(/ ?<br> ?/g, "<br>");
    el.innerHTML = "";
    const lead = pre.trim() ? html(pre) + (pre.endsWith(" ") ? " " : "") : "";
    const tail = post.trim() ? (post.startsWith(" ") ? " " : "") + html(post) : "";
    el.insertAdjacentHTML("beforeend", lead);
    const slot = mk("span", "vfx-ws-slot", el);
    el.insertAdjacentHTML("beforeend", tail);
    const pill = o.pill ? mk("span", "vfx-ws-pill", slot) : null;
    const spans = words.map((w) => mk("span", "vfx-ws-w vfx-ws-acc", slot, w.replace(/~/g, "&nbsp;")));
    const fs = parseFloat(getComputedStyle(el).fontSize) || 16;
    const padPx = pad * fs;
    const widths = spans.map((s) => s.offsetWidth + 2 * padPx);
    const h = Math.max(...spans.map((s) => s.offsetHeight));
    slot.style.height = `${h}px`;
    spans.forEach((s) => (s.style.left = `${padPx}px`));
    const wKeys = times.map((tt, i) => [tt, widths[i]]);
    const F = o.f ?? 2.1;
    const Z = o.z ?? 0.78;
    return {
      slot,
      words: spans,
      // index of the word on screen at t (the latest that has arrived)
      index(t) {
        let k = 0;
        times.forEach((tt, i) => t >= tt && (k = i));
        return k;
      },
      seek(t) {
        const w = springTo(t, wKeys, F, Z);
        slot.style.width = `${Math.max(0, w).toFixed(2)}px`;
        if (pill) {
          const pp = Math.min(1, step(t - times[0] + 0.06, 2.3, 0.8));
          pill.style.width = `${Math.max(0, w).toFixed(2)}px`;
          pill.style.transform = `scaleX(${(o.hold ? 1 : pp).toFixed(4)})`;
          pill.style.transformOrigin = "0 50%";
        }
        spans.forEach((s, i) => {
          const a = times[i];
          const b = i + 1 < times.length ? times[i + 1] : Infinity;
          // enter: spring up from below the mask (first word too, unless o.hold says it starts in place)
          const pIn = i === 0 && o.hold ? 1 : Math.min(1.04, step(t - a, 2.3, 0.76));
          // exit: accelerate up and out in 0.28 s, leading the new word by 60 ms
          const pOut = inn(seg(t, b - 0.06, b + 0.22));
          const y = (1 - pIn) * 108 - pOut * 112;
          const rot = (1 - Math.min(1, pIn)) * 5 - pOut * 3;
          const on = t >= a - 1e-6 && pOut < 1;
          s.style.visibility = on || (i === 0 && o.hold && t < a) ? "inherit" : "hidden";
          s.style.transform = `translateY(${y.toFixed(2)}%) rotate(${rot.toFixed(2)}deg)`;
          s.style.opacity = (1 - pOut * 0.6).toFixed(3);
        });
      },
    };
  });
})();
