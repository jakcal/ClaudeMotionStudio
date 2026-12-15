/*VFX:preview*/
// Preview harness for pipeline/vfx/<id>/preview.html (never inlined into films).
// preview.html calls preview(T, seekFn) once its sample is built. Then:
//   ?render=1   renderer mode: no clock, no scaling; Chromium calls window.seek(t) (checks, posters)
//   ?t=1.5      frozen at t (a static still), scaled to the window
//   (none)      loops its own clock (t mod T) scaled to fit the window; pauses while the tab is hidden
//               or when the parent page posts "vfx:pause" (resume with "vfx:play")
(function () {
  window.preview = function (T, seekFn) {
    const q = new URLSearchParams(location.search);
    const stage = document.getElementById("stage");
    const render = q.has("render");
    window.seek = (t) => seekFn((((t % T) + T) % T));
    const fit = () => {
      if (render) return;
      const s = Math.min(innerWidth / stage.offsetWidth, innerHeight / stage.offsetHeight);
      stage.style.transformOrigin = "0 0";
      stage.style.transform = `translate(${(innerWidth - stage.offsetWidth * s) / 2}px,${(innerHeight - stage.offsetHeight * s) / 2}px) scale(${s})`;
    };
    fit();
    addEventListener("resize", fit);
    document.fonts.ready.then(() => {
      window.seek(q.has("t") ? Number(q.get("t")) : 0);
      window.ready = true;
      if (render || q.has("t")) return;
      let paused = false;
      let at = 0;
      let last = null;
      addEventListener("message", (e) => {
        if (e.data === "vfx:pause") paused = true;
        if (e.data === "vfx:play") paused = false;
      });
      const loop = (now) => {
        if (last != null && !paused && !document.hidden) at += Math.min(0.1, (now - last) / 1000);
        last = now;
        if (!paused && !document.hidden) window.seek(at);
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    });
  };
})();
