## D. Scripts (per language)

For each language of the video write a **native** script, not a translation, following that language's `guide` from the registry (dialect, formality, script, numbers, URL, on-screen text). The brief can add project-specific wording on top. `rtl` languages need an on-screen font that covers the script and `dir="rtl"` on their lines; check one probe frame of them.

Each script: hook line, body, CTA. One spoken line per scene, one line per row. ElevenLabs v3 tags allowed at line starts: `[excited]` `[confident]` `[warm]`.

Size each script to the video's format (B): its word budget, inside the length range. More length means more story (another step, a second proof, a slower result reveal), never filler or slower talking. Report per script: word count, budget and estimated duration (say it is an estimate). Rewrite until all fit.

Per language also produce:
- on-screen text lines, one per scene, hook ≤ 8 words, other lines ≤ 6 words where possible (Darija on screen follows `DARIJA_ONSCREEN`);
- a caption for Instagram, TikTok, Facebook (different lengths, no invented claims);
- 5-10 hashtags (the brief's mix; no competitor names);
- one UTM link per platform: `{brand.base_url}{brand.landing[lang]}?utm_source={instagram|tiktok|facebook}&utm_medium=social&utm_campaign={brand.utm_campaign}&utm_content={video_id}_{lang}` (skip the links if the project has no `base_url`).

Write everything to `SCRIPTS_OUT/{video_id}.md`, exactly these headings, with each language's `label` as its heading and column name (the studio page parses them; EN/FR/DARIJA below are examples):
```
# {video_id} · {project name} · pillar {n} · {feature} · mode {mode}
Target: {min}-{max} s
## EN  ({words} words, ~{sec} s, estimate)  -> save audio as {VOICE_INBOX}/{video_id}_en.mp3
## FR  …                                    -> {video_id}_fr.mp3
## DARIJA  …                                -> {video_id}_dar.mp3
English gloss
| # | Darija line | Gloss |
## On-screen text (EN / FR / DARIJA)
| # | EN | FR | DARIJA (latin) |
## Captions, hashtags, UTM links per platform and language
### EN
Hashtags: #a #b
**instagram**: caption
https://…utm…
### FR …
## ElevenLabs settings
```
(Only the languages the video has.) Status: `idea` → `scripted` once the .md exists and the gates (J) pass.
