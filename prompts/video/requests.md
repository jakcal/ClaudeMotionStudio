## K. Edit requests (from a video's page)

`bun scripts/video/ledger.ts requests` lists pending ones, oldest first: `id`, `videoId`, `lang` (null = every language of the video), `scope`, `text`, `voiceMode` and `parts` (extend requests). The text is the user's instruction for that one video; follow it as long as it breaks no rule here or in the project's brief.

For each request:
1. Read the video row, its project's brief, its scripts `.md` and its film folder(s) for the languages in scope.
2. Apply the change within `scope`:
   - `film`: visuals only (layout, motion, colours, mockups, on-screen styling, timing of scenes). Do not change spoken lines.
   - `script`: the words (spoken lines, on-screen text, captions, hashtags). Keep all languages making the same claims (gate 6): a claim or CTA change goes into every language of the video even if `lang` names one.
   - `any`: whatever the request needs.
   - `extend`: add a new section where the text says (after scene N, or at the end). See **Extend** below.
   - `reshape`: make the video in the other shape(s) the text names. See **Reshape** below.
3. If the spoken lines of a language changed: its recorded voice is stale. Move `VOICE_INBOX/{video_id}_{lang}.mp3` to `VOICE_INBOX/stale/{video_id}_{lang}.{ISO time}.mp3`, set `renders[lang]` to `pending`, put the video back to `waiting_voice` if it was further along, and send one ntfy (priority 3, tags `microphone`, title `🎙 Re-record · {video_id}`) with click `/#/video/{video_id}` (title and link only; the new lines and file names are on the video's page). Do not touch `notified.voice` for this.
4. If only visuals changed and the video was already rendered: set `renders[lang]` to `pending` for the changed languages and the status to `rendering` (`ledger.ts upsert` + `set-status`). The studio re-renders them with the voice that is there and refreshes the ready folder (G, H). Never render it yourself here.
5. Re-run the gates (J) on what changed, and the probe check (E) on each changed film.
   A note that names a VFX catalog effect ("use the VFX catalog effect `id` here", sent from a scene on the timeline): build that scene with it as E.2 says (SPEC `vfx`, `vfx-inline`), keeping the rest of the film.
6. Close it: `ledger.ts request-done <id> "<one line: what changed>"`, or `request-reject <id> "<why>"` when it would break a rule, the video is `posted`, or it is too unclear to act on. Never leave a request you worked on pending.

**Reshape** (`scope = reshape`). For each shape asked: create a sibling video (new id with the project's prefix, next number for today) with `source_video` = the original's id (or the original's own `source_video` if it has one), the same project, langs, hooks, pillar, mode, feature, angle, length, pace and music, `aspect` = the new shape. Copy the scripts `.md` to the new id and each language's voice from `VOICE_INBOX/{old}_{lang}.mp3` to `VOICE_INBOX/{new}_{lang}.mp3` when they exist. Recompose every language's film for the new canvas (E: direction, build, critique at that shape; same shots, story and timing where they fit, re-laid out, not stretched). If the voices exist, set the new video to `waiting_voice` (`ledger.ts set-status`, no voice ping): the studio renders and packages it; else it waits for voices like any video (F). Close the request with the new ids.

**Extend** (`scope = extend`). The user wants a new section in the video. Two passes:
- **First pass** (`parts` is null): write the new lines for every language of the video (native, same rules as D, same claims everywhere, sized like the rest of the video's pace), insert them in the scripts `.md` at that point, and build the new scene(s) in every film: new shots in the same visual system, new `WARP` points / `lines` / `cues` in SPEC, `T` longer by the new section. Then by `voiceMode`:
  - `full`: the whole voice must be re-recorded: step 3 above (stale the voices, `waiting_voice`, one ntfy, title and link only), then `request-done`.
  - `part`: `ledger.ts request-wait <id> '{"<lang>":["new line",…],…}' "<one line: what the section shows>"` and one ntfy (priority 3, tags `microphone`, title `🎙 New part · {video_id}`) with click `/#/video/{video_id}` (title and link only; the new lines are on the video's page, where they can be uploaded or generated). Leave the rest of the video as it is and move on.
- **Second pass** (status back to pending, every `parts[lang].file` set): for each language, splice the part into its voice at the section's start with ffmpeg (the voice up to there, 0.25 s silence, the part, 0.25 s silence, the rest). Keep the old voice as `assets/vo.before-ext{id}.mp3` and write the new full voice to both `assets/vo.mp3` and `VOICE_INBOX/{video_id}_{lang}.mp3` (move the old inbox file to `VOICE_INBOX/stale/`). Then set `renders[lang]` to `pending` and the video to `rendering`: the studio re-times every film to its new voice, writes the `.srt`, re-renders and refreshes the ready folder (G, H). Then `request-done`.
- A film with `timeline.json` gets its timeline reset by this (see G, Timeline edits).
