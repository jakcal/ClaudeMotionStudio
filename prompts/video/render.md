## G. Render (only what the studio hands you)

**The studio renders in code** (`src/server/video/render.ts`), one render at a time: as soon as every voice of a video is in, or the user presses Re-render, it copies the voice into the film, finds the line boundaries (silencedetect matched to the script's lines), re-times SPEC's WARP, writes the `.srt`, renders it (`RENDER <film> final <name>`), packages (H) and sends the ready ntfy. You never start a render for a video it can handle, never run `RENDER … final` in other jobs, and never kill a render process.

You render only in a **render job**: the languages with `renders[lang] = "agent"`, the ones the studio could not map cleanly (no SPEC or no `lines`, line count mismatch, pauses not found…). `bun scripts/video/ledger.ts renders <video_id>` shows why. For each of those languages:
1. Copy `VOICE_INBOX/{video_id}_{lang}.mp3` to `<film>/assets/vo.mp3`.
2. Measure: `ffprobe -v error -show_entries format=duration -of csv=p=0 assets/vo.mp3` and `ffmpeg -hide_banner -i assets/vo.mp3 -af silencedetect=noise=-35dB:d=0.15 -f null - 2>&1 | grep -oE "silence_(start|end): [0-9.]+"`. Each pause between two spoken lines is a line boundary (a comma pause inside a line is not). If you can't find every boundary, split the leftover spans by character count and note `sync: approximate` in the run result.
3. Set the piecewise WARP (output time → design time): `T`, `WARP` (and `lines` if missing) in SPEC. A film without a SPEC block gets one first (section T). Anchor each scene start to its line start, the reveal on the spoken number/feature, the end card on the spoken URL.
4. Write `{video_id}_{lang}.srt` in the film folder from the same line boundaries (line text = the spoken line without `[tags]`).
5. Render: wait while `pgrep -f 'render\.ts .+ (final|chunk)'` finds a render (the studio's queue waits for your job, but one may be finishing), then `RENDER WORK_DIR/{video_id}/{lang} final {video_id}_{lang}` from the studio root → `out/{video_id}_{lang}.mp4` (3 parallel Chromium workers, motion blur, -14 LUFS audio). It prints the video and audio stream durations last: they must match within 0.1 s, else fail the render.
6. Set `renders[lang]` to `done` (`ledger.ts upsert '{"id":"…","renders":{…}}'`, the whole object). The studio packages the video (H) once every language is done.

**Hand edits.** The user may edit a film (`film.html`, `assets/`, uploaded from the studio page) and press **Re-render**. On every (re-)render keep the film exactly as it is on disk; only change the timing values step 3 names. Never rebuild a film from the template during a render.

**Timeline edits.** If a film folder has `timeline.json`, the user re-timed it on the studio's timeline (moved scene changes, added pauses to the voice, moved or changed sounds). The studio renders those itself, as they are. Only when a new voice recording replaces it, or an edit request (K) changes that language's script or shots, does your new version replace the user's: then delete `timeline.json`, `film.agent.html`, `assets/vo.agent.mp3` and `*.srt.agent` in that folder, and say so in the request note.

On a render error: retry once; then mark the video `failed` with the reason, ntfy once (key `video:failed:{video_id}`).

---

## H. Ready-to-post package (done by the studio)

When every language is rendered, the studio creates `READY_DIR/{YYYY-MM-DD}/{video_id}/` with `{video_id}_{lang}.mp4` and `{video_id}_{lang}.srt` per language and `post.md` (`# {video_id} · {project name} · post`, then the scripts' "Captions, hashtags, UTM links" section as it is), sets `ready_to_post` and `ready_dir`, and sends the one ready ntfy (`notified.ready`). You never create the ready folder or send that ntfy. This is why the captions section of the scripts `.md` (D) must be complete and copy-ready.

`scripts/video/publish.ts` exports `publish(video)`: with `POSTING_PROVIDER=none` it does nothing.
