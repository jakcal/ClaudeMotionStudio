# VFX catalog

Reusable motion modules for films. Each effect is driven only by the film's `seek(t)`: no clocks, no timers, no `Math.random`, so every frame renders the same way every time.

```
pipeline/vfx/
  _core.js            VFX.util (springs, easing, keyframes, seeded PRNG, drift, rectIn…), VFX.css, VFX.register
  _preview.js         preview harness (loops the preview's clock; never inlined into films)
  <id>/effect.js      VFX.register("<id>", (el | stage, opts) => ({ seek(t), …handles }))
  <id>/meta.json      id, name, type, purpose, shapes, hook, api, params, usage, preview {T, W, H, posterAt}, source
  <id>/preview.html   a sample that calls preview(T, t => …)
```

Types: `text`, `transition`, `ui`, `depth`, `camera`, `layout`. Layouts take the stage and `{W, H}` and return `slots` the film fills.

## In a film

1. List the ids in SPEC: `"vfx": ["layout-split", "masked-rise", "flood"], "hookFx": "masked-rise", "hookForm": "number"`.
2. `bun pipeline/render.ts <film dir> vfx-inline`: writes `<script id="vfx">` (the core, then each effect) before the film's SPEC script. Run it again whenever `vfx` changes; it replaces its own block.
3. In the film's script: `const H = VFX["masked-rise"]($('h1'), { text: "…", t0: 0.1 })`, then `H.seek(t)` inside `window.seek` with the design time.

A film can carry its own effect in `<film>/vfx/<id>/effect.js` (same contract); `vfx-inline` prefers it over the catalog. `bun scripts/video/ledger.ts vfx-propose <film dir> <id>` sends it to the Effects page as a draft.

## Rules (checked)

`bun pipeline/render.ts vfx check [id …]`: no `Math.random`, `Date`, `performance.now`, `requestAnimationFrame`, timers, CSS transitions or animations, no SPEC text or `</script` in effect.js; the effect registers its own id; meta.json is complete; the preview loads in Chromium without errors, changes over its loop, and gives the same frame for a time whatever the seek order. `vfx probe <id>` writes a strip of 6 stills to look at.

## Chromium raster gotchas (found while building the catalog)

Headless Chromium repaints only damaged regions, so some styles make a frame depend on the frames seeked before it (the determinism check catches it). Move layers by `transform` / `opacity` only; keep `will-change` layers on whole-pixel translates; paint gradients and blurs once and move or clip them rather than re-styling them every frame; don't animate `scale` on elements that hold text (scale a text-free plate); dim with an overlay or `filter: brightness()` rather than fading a cell back from opacity < 1. Layouts shift their root's solid background by a sub-pixel `background-position` every seek to force a full repaint.
