---
name: promo-video
description: Make a short promo video for a product in code (HTML seek(t) → Chromium frames → ffmpeg), with on-screen text, the project's logo, music, sound effects and a voice-over synced to the animation. Use when asked to make a video, reel or short for a product, animate an offer, or redo, re-time or re-voice an existing film.
---

# Promo video pipeline

Reference film and every working file: `template/` (a neutral placeholder brand: "Brand", `example.com`,
placeholder logo and product UI). This skill sits on top of the **motion-design** engine (vendored in
`vendor/motion-design/`: engine rules, springs, audio, QA). Read that SKILL.md too; this one holds the
pipeline and what we learned making real films.

## 0. Ground rules
- **Playwright Chromium is used only to render film frames.** Never for UI testing or browsing.
- **The project's branding on every video**: corner logo from frame 0 + logo end card (see §4). A video without it gets rejected.
- **Every number, price and claim on screen traces to the project's brief or sources**, checked on the day of the render.
- One probe sheet while building is enough; don't review frame by frame.
- Keep `out/` holding only finals (drafts and intermediates go to `out/work/`).

## 1. Setup (once per machine)
```bash
bash pipeline/scripts/setup.sh
```
The script checks the node packages (Playwright, ffmpeg), installs Chromium (`bunx playwright install chromium`)
and links ffmpeg / ffprobe from `node_modules` into `vendor/bin`. Everything below runs on Bun:
`bun pipeline/render.ts <film dir> <command>` (the commands are listed at the top of `pipeline/render.ts`).

## 2. Pick the subject
- Lead with one concrete contrast from the sources (before/after, time saved, a real number), stated on frame 1:
  most viewers watch with the sound off.
- Compute any saving or number from source data only. A weak real number beats a fake big one.

## 3. New film folder
```bash
mkdir -p <film>/out/work && cp -R pipeline/template/. <film>/
curl -sf -A "Mozilla/5.0" -o <film>/assets/music.mp3 https://assets.mixkit.co/music/207/207.mp3   # 120 BPM, drop at 31.97 s
```
Product images: real screens or photos from the project's sources. Cut out white backgrounds with
`bun pipeline/render.ts cutout in.png out.png` (flood fill from the border, keeps highlights). Photos with dark
backgrounds go in a rounded card instead of being cut out. Look at one contact sheet of the cutouts.

## 4. Build `film.html` (start from the template, adapt)
Layout 1080×1920. Brand slots are CSS variables at the top of the template: `--accent` (fills, floods, accents),
`--accent2` (small text on light grounds), `--ground`, `--ink`. Poppins 500-800 ships in `assets/`; logo `assets/logo.svg`
(shown on a white disc). Replace every placeholder: "Brand", `example.com`, the placeholder logo, the `.sheet` / `.app`
cards (fake product UI) and the `#mood` feature visual.
Template timeline (design seconds, before voice re-timing):

| t | Scene |
|---|---|
| 0-2 | Hook question, masked word rise, starts at -0.3 s so frame 0 already has text; the "old way" card springs in |
| 2-4.5 | Number A (the old way), strike, number rolls to B as the product card replaces the old card (shared element) |
| 4.5 (drop) | Accent flood from the number, clears the farthest corner; big claim; product card rises in |
| 7-9.5 | Features: feature visual + 4 chips popping one by one |
| 9.5-11 | Product card + offer + site button |
| 11-13 | Button floods the accent colour, big logo lands, call to action + site |

Engine tips that mattered:
- `words(el, "Still doing it *by~hand?")`: `*word` = accent colour, `~` = non-breaking space. Never pass HTML into it
  (it splits on spaces and printed a raw `class="or"` once).
- Corner logo `#corner` (124 px, top-left at 44,140) shows from frame 0 until the end card; keep titles at top ≥ 300 px so they don't collide.
- TikTok/IG cover the bottom ~350 px and the right edge: no text or CTA there. Hook titles ~118 px, big numbers 130-150 px.
- All motion from `seek(t)`, closed-form springs `step(t,f,z)` with z ≥ 0.74; idle float on products so nothing is frozen.
- Preview in a browser: the studio page plays the film live (Space/←/→/R in `film.html`).

Check: `bun pipeline/render.ts <film> layout`, then `bun pipeline/render.ts <film> probe 0.6 2.6 3.8 4.7 7.4 8.6 10.2 12`
→ read `probe/sheet.png` once, fix, move on.

## 5. Voice-over
Recorded by the user or generated with ElevenLabs (`eleven_v3`) from the studio. Write the script:
- In the script the voice reads best (for Darija: Arabic script; Latin Darija gets mispronounced), numbers spelled out,
  v3 tags such as `[excited] [confident] [warm]`, one line per scene, the site spelled the way it is said.
- Always give a line-by-line English translation when the script is not in English.
The mp3 goes to `assets/vo.mp3`.

## 6. Sync the animation to the voice (no transcription needed)
```bash
ffprobe -v error -show_entries format=duration -of csv=p=0 assets/vo.mp3
ffmpeg -hide_banner -i assets/vo.mp3 -af silencedetect=noise=-35dB:d=0.15 -f null - 2>&1 | grep -oE "silence_(start|end): [0-9.]+"
```
Each pause = a line boundary. A comma can add an extra pause: count pauses vs lines and say which you assumed.
Then set the **piecewise time warp** (output time → design time) in the film's SPEC block, the one place
the renderer reads: `WARP` = `[[out,design],...]`, `T` = last out time + ~0.05, `cues` in design time (warped by the
renderer), `dropD` = design time of the big-claim line (the music drop lands on it: the song starts at `dropSong` − its out time).

Anchor every line start to its scene start; put the number roll on the spoken number; spread feature chips over the
spoken features; start the end card when the site is said. Example anchors for a 16.6 s voice:
`[0,0],[1.65,2.0],[4.97,3.25],[6.4,3.35],[7.6,4.0],[8.70,4.5],[10.6,6.0],[11.2,6.8],[11.48,7.5],[13.5,8.25],[13.95,9.5],[15.6,11.05],[17.55,13.0]`.
The renderer's mixer ducks the music ~9 dB under the voice (envelope follower), places sound effects
(library sounds and synthesized pops, ticks, whooshes, rises, thumps), and loudnorms to −14 LUFS / TP −1.3 in two passes.

## 7. Render
```bash
bun pipeline/render.ts <film> preview        # fresh draft + current audio -> out/preview.mp4
bun pipeline/render.ts <film> final <name>   # parallel Chromium workers, 4-subframe motion blur -> out/<name>.mp4
```
Show the preview first, then run the final. Check that video and audio durations match (the renderer prints both).

## 8. Mistakes already made (don't repeat)
- **Muxed the voice onto a stale draft** → "audio too slow for the video". Only mux a draft rendered after the last WARP change (`preview` deletes the old one first).
- **Left a silent `video.mp4` next to the final** → "it has no audio". Intermediates live in `out/work/`.
- **Forgot the logo** even though it was copied into `assets/`. Branding is part of the first draft.
- **Two renders at once** clobbered each other's chunk files. One final render at a time (`pgrep -f 'render\.ts .+ (final|chunk)'`).
- zsh doesn't word-split `$FILES`: write a bash script or use arrays.
- On-screen claims must survive a price or plan change: re-check the sources right before the final.
- A web server left running on a fixed port served the *previous* film, so the probe rendered the wrong video. The renderer serves its own folder on a free port; never start a web server by hand for renders.
- Forgot to download the music into a new folder: fetch it when you copy the template.

## 9. Audience and wording
- Address the audience the way the brief says (gender, formality, dialect) everywhere, on screen and in the voice-over.
- Ranges with several variants: one variant per beat in a carousel, each flooding its own colour sampled from the product, with an `n / N` counter.
- Put a UTM on the bio/link (`?utm_source=tiktok&utm_campaign=<slug>`) so orders can be attributed; treat video as reach and measure it.
