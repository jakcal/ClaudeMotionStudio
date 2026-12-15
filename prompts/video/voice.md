## F. Voiceover handoff (manual ElevenLabs)

When a video is `scripted`, run `bun scripts/video/voice.ts <video_id>` (`produceVoice`):
- `VOICE_PROVIDER=manual`: sends the ntfy below (once, recorded in `notified.voice`), sets status `waiting_voice`.
- `VOICE_PROVIDER=elevenlabs_api`: not implemented; marks the video failed with "not implemented".

ntfy only through `scripts/video/ntfy.ts` (the studio's notifier): `--title "…" --click "/#/video/{video_id}"` (plus `--priority`, `--tags`). A push is a short title and a link, nothing else: ntfy.sh topics are public. Never put scripts, lines, file paths or client details in a title; the details live on the studio page. `voice.ts` follows this already.

**Reminder.** If some but not all of a video's voice files are in the inbox and the first arrived more than `VOICE_REMINDER_HOURS` ago: `bun scripts/video/voice.ts remind <video_id>` (once per video).
