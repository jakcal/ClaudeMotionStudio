<div align="center">

<img src="docs/logo.svg" alt="" width="88" height="88">

# ClaudeMotionStudio

**An AI motion-design video studio that runs on your own machine.**
Describe a product once. A Claude Code agent writes, directs, critiques and renders short vertical videos for it, in any language, on Claude or any model you bring.

![Bun](https://img.shields.io/badge/Bun-1.x-000?logo=bun&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-drizzle-003b57?logo=sqlite&logoColor=white)
![Claude Code](https://img.shields.io/badge/agent-Claude%20Code-d97757)
![Models](https://img.shields.io/badge/models-Claude%20·%20Anthropic%20API%20·%20OpenAI--compatible-26251f)
![License](https://img.shields.io/badge/license-MIT-26251f)
![Output](https://img.shields.io/badge/output-9%3A16%20·%204%3A5%20·%201%3A1%20·%2016%3A9%20MP4-26251f)

<img src="docs/screenshots/studio.webp" alt="ClaudeMotionStudio dashboard on a MacBook: project sidebar, prompt bar, daily quota and the video grid" width="100%">

<br><br>

<img src="docs/architecture.svg" alt="Architecture: the Studio UI talks to one Bun server (API and ledger, scheduler, optional LLM proxy, render queue). The scheduler starts one Claude Code agent run per job; the agent reads the repos, writes scripts, directs an HTML film and critiques it. The renderer turns the film and the voice into MP4, SRT and a post kit." width="100%">

</div>

---

## What it does

You give ClaudeMotionStudio a **project**: a short brief, the product's GitHub repos, a brand and the languages you sell in. From there the agent:

1. **Reads the source.** It mirrors the repos and pulls real facts, screens, prices and copy from them. Every claim in a video must trace back to the brief or a source file.
2. **Writes native scripts.** One per language, following that language's own writing guide (dialect, script, code-switching, numbers), plus on-screen text, captions and hashtags per platform.
3. **Directs a film.** A beat map and a shot list first, then an animated HTML film driven by `seek(t)`: real product UI, springs, depth, brand colours, no "title and a box".
4. **Critiques its own work.** A layout check in code flags captions over UI, overlapping or clipped text, safe-zone breaches, type that is too small and lines that leave too fast; the agent fixes those first. Then it renders a contact sheet, scores the film 1-10 like a harsh motion director (hook, readability, motion, variety, composition, fidelity, accuracy) and fixes it until every score is 8 or more. After 3 rounds below 8, the video fails rather than ships.
5. **Waits for the voice, or makes it.** Record the voice-over yourself and drop the mp3, or generate it with ElevenLabs from the page.
6. **Renders and packages.** The film is re-timed to the real voice and rendered frame by frame. You get MP4s, `.srt` subtitles and a post kit with captions and UTM links, ready to post.

<p align="center">
  <img src="docs/screenshots/films.png" alt="Frames from films the agent made: barcode scan, cart, sales funnel, margin breakdown, end-of-day report" width="100%">
  <br><sub>Real frames from films the agent directed for <a href="https://modus.ma">Modus</a>, a Moroccan POS and stock app, in Darija and English.</sub>
</p>

## Features

| | |
|---|---|
| **Multi-project** | Each project has its own brief, source repos, brand (colours, font, logo, links), languages and daily quota. |
| **Create a project with the agent** | Paste a description and GitHub URLs. The agent checks access, reads the repos, writes the brief, picks the brand and lists open questions. |
| **Any shape** | Vertical 9:16 (Reels, TikTok, Shorts), 4:5 and 1:1 for feeds, 16:9 for YouTube and the web. Each shape is composed on purpose with its own safe zones. "Make another shape" turns a finished video into siblings with the same script, voice and music. |
| **Length and pace** | Short (15-20 s) to extended (60-90 s), calm to punchy. Set per project, per prompt, or change a finished video. The agent sizes the script, the shot rhythm and the voice speed to it. |
| **Prompt or brainstorm** | "Make this video now", or "give me 6 ideas about X". Pick ideas from a list, one by one or in bulk. |
| **Edit requests** | Ask for changes per video and language ("the title is cut off", "slower pace"). The agent applies them before anything else. |
| **Video editor** | "Edit video" opens a full-screen dark editor: the film, an inspector and a docked timeline with scene, voice, sound and music tracks, scrub and zoom. Hold a scene longer (adds a pause to the voice and stretches the scene), drag scene changes and sound effects, swap the music and its level, undo/redo, leave a note on any scene. Save and render from the top bar with the film's own script, no agent needed. Reset to the agent's version any time. |
| **Add a section** | Ask for a new part after any scene. Record or generate just the new lines and they get spliced into the voice, or re-record the whole thing. |
| **Music library** | Measured tracks (BPM, drop) with mood tags. The agent picks one per video by mood and pace and rotates them; you can set a project default, upload your own, or swap it on the timeline. |
| **Find music and sounds online** | Browse Mixkit by category (no key) or search Freesound (CC0 only, free API key), preview and import in one click: BPM measured and drop guessed on import. The agent can search and import too. |
| **Sound effects library** | Real recorded sounds (22 Mixkit effects to start: click, keystroke, toggle, toast, success, whoosh, impact…) with tags, a measured hit point and a default volume. Films place each one so its hit lands on the cue. The agent uses them for taps, typing, toasts, reveals and drops and varies them; on the timeline you add or swap a sound from a searchable list with a preview. Upload your own. |
| **Effects catalog** | Reusable, frame-exact motion modules with live looping previews: kinetic text, transitions (iris, flood, shared-element morph, slide stack, zoom-through), UI motion (cursor taps, typing, counters, toasts, charts), depth (glass, border and animated beams, gradient fields), a camera rig and layout templates (split screen, phone with floating cards, browser frame, full-bleed number, before/after slider, grid of screens). The agent picks effects per shot, inlines them into the film and rotates layouts and hook treatments so videos stop sharing one skeleton. Pin effects per project, per prompt or per scene; effects the agent writes come back as drafts you approve. |
| **Video page** | One status card says where the video is and what to do next, with a single action button; a facts card lists languages (voice in or missing), length, shape and kind. Archive videos one by one or in bulk: they leave the quota and the agent's queue, and unarchive restores them. |
| **Hand edits** | Download a film's source, edit the HTML yourself, upload it and re-render. Your film is kept exactly; only the timing is re-synced. |
| **Any language** | A language registry with a writing guide, right-to-left support, speech rate and a voice per language. Darija, Arabic, French and English ship as presets. The Languages page warns about languages with no voice set. |
| **Voices** | Drag mp3s anywhere on the page, or generate them with ElevenLabs (`eleven_v3`) on demand. |
| **Scheduler** | What you ask for always runs. The optional daily quota makes videos on its own. One agent run per job (a setup, an edit, a video, a brainstorm), on the model that job needs, chained while work is queued. |
| **Renders in code** | Voices in, render starts: the studio re-times the film to the voice, writes subtitles, renders, packages and pings you, with no agent run. One render at a time in a queue you can see on the video page. |
| **Notifications** | ntfy pushes for "voices needed", "ready to post", ideas and setups: a title and a link, no scripts (ntfy.sh topics are public). |
| **Light home page** | Video cards show a static poster (540 px JPEG from the final mp4, else one Chromium frame of the film), rebuilt when the film changes. On desktop, hovering a card plays the live film. |
| **Agent runs, live** | The sidebar shows what the agent is doing right now: the job, the current step, elapsed time against a typical run and an estimated cost so far. Every run keeps its transcript: a searchable page, live while it runs, that shows each tool call as what it did (the Bash command, the file and line range read, the edit as a diff) with copy buttons, plus $ per day and per job. |
| **Storage** | See what every project and video takes on disk, by category. Free temporary render files per video, preview a cleanup before it runs, or set a space cap with auto-clean that never touches voices, films or scripts of unfinished videos. |
| **Bring your own model** | The agent runs on your Claude login by default. Add a provider in Settings to run it on any other model: an Anthropic-compatible API (Anthropic key, DeepSeek, Moonshot, z.ai, OpenRouter) or any OpenAI-compatible API (OpenAI, OpenRouter, Groq, Together, Ollama, LM Studio, vLLM). Map Opus, Sonnet and Haiku jobs to your models, test the connection with one click, set prices for cost tracking. Your key stays on the studio server. |
| **Settings** | Agent provider and model, schedule, render workers, notifications, default languages, ElevenLabs status and storage, on one page. |

<p align="center">
  <img src="docs/screenshots/video.webp" alt="Video page on a MacBook: status steps, languages, player and the post kit" width="100%">
</p>

## How it works

The diagram at the top in words:

- **The agent is the product.** Everything it does is in [`prompts/video/`](prompts/video/): a shared core ([`core.md`](prompts/video/core.md), with a CONFIG block for limits and paths) plus one file per part of the job (sync, ideas, scripts, film, timeline, voice, render, requests, briefs, setup). The app is a thin, deterministic layer around it: the ledger, the queues, uploads and the UI.
- **Code decides when and what; the agent decides how.** The scheduler checks in code whether there is work and picks one job: a project setup, an edit request, a video to make, a brainstorm, a render the code could not time, a half-made video, or the quota. It starts `claude -p` with the core plus only that job's sections (18-37 KB instead of one 43 KB prompt), on that job's model: Opus for films, Sonnet for setups, brainstorms, copy edits and renders by default. Idle costs nothing. A job that failed twice in 6 hours is skipped until you retry it.
- **One run at a time.** The studio holds a lock directory with the run's pid (a dead pid counts as free). Runs chain while asked-for work is queued, at most 12 in a row and never after a failure.
- **Renders don't need the agent.** When a video's voices are all in (or you press Re-render), a persisted queue matches the voice's pauses to the script's lines, re-maps the film's timing (WARP) so each scene starts on its line, writes the `.srt`, renders it with the studio's renderer, packages the ready folder and sends one notification. A render starts seconds after the last voice. Films it can't map cleanly (old films without a timing block, a line count that doesn't match) go to a short Sonnet render job instead. Films you re-timed on the timeline render exactly as you left them.
- **Model-agnostic through a local proxy.** With a provider set, the CLI talks to the studio's `/llm` proxy instead of Anthropic. Anthropic-compatible providers get the request as is (model renamed); OpenAI-compatible ones get it translated to Chat Completions and back, streaming and tool calls included. The agent only sees a per-run token that works from this machine while its run lives, never your key. Cost comes from the proxy's own token count and your prices. Details: [`docs/LLM_PROXY.md`](docs/LLM_PROXY.md).
- **The agent gets six tools and nothing else.** `--tools Bash,Read,Write,Edit,Glob,Grep`, no MCP servers, no user settings, no skills or slash commands, so a run can't start subagents or wake-ups. A run is stopped (with everything it spawned) 60 s after it reports its result, or after 15 min without output, and the reason is recorded.
- **Renders are deterministic.** Films are plain HTML/CSS/JS with a `window.seek(t)` clock. They render at 1080×1920 with 4 motion-blur subframes per frame (BT.709, `libx264 crf 17`, AAC 256k, loudness −14 LUFS). Frames come straight from Chromium's CDP screenshot of the stage, with parallel Chromium workers (auto = physical CPU cores ÷ 2, capped by RAM and film length), all driven by one TypeScript renderer on Bun (`pipeline/render.ts`, no per-film scripts): a 16.5 s film renders in about 75 s, a 31.5 s one in about 150 s, on a 2019 Intel i7 with 3 workers. The delivery encode is capped at 10 Mbit/s (H.264 High@4.1) so phones, Safari and the platforms play it. Drafts capture at half size (about 23 s) and delete their frames.

## Quick start

Works on macOS (Intel or Apple Silicon) and Linux (x86_64 or arm64). You need the [Claude Code](https://docs.anthropic.com/en/docs/claude-code) CLI and a model to run it on: a Claude plan or API key, or any Anthropic- or OpenAI-compatible API (added later in Settings). Everything else is installed for you, without sudo or Homebrew.

**One line** (clones into `~/ClaudeMotionStudio`, then runs the setup wizard):

```sh
curl -fsSL https://raw.githubusercontent.com/jakcal/ClaudeMotionStudio/main/install.sh | bash
```

**From a clone:**

```sh
git clone https://github.com/jakcal/ClaudeMotionStudio.git && cd ClaudeMotionStudio
./setup
```

You need git, Bun and a Claude login; nothing else. `./setup` checks each requirement and asks before installing anything missing: `bun` and the Claude Code CLI. ffmpeg and Playwright come with `bun install`, Chromium with `bunx playwright install chromium`, and the motion-design engine ships in the repo. Then it creates `.env`, sets up the database and starts the app on http://localhost:4322. Run it again any time: it skips what is done. `./setup --check` (or `make doctor`) only reports, `./setup --yes` installs without asking. The one thing it can't do for you: run `claude` once and sign in.

The app answers on this machine and over Tailscale without a login. For another device (a phone on Wi-Fi), run `make login-link` and open the link on it once.

Then click **+** next to *Projects* in the sidebar, give it a description and a repo, and let the agent set it up.

### Set it up with an AI agent

Paste this into Claude Code, Codex, Cursor or any coding agent:

```text
Clone https://github.com/jakcal/ClaudeMotionStudio and set it up by following AGENTS.md
```

[`AGENTS.md`](AGENTS.md) is a step-by-step runbook for agents: what to run, what to check after each step and what never to do.

| Command | |
|---|---|
| `./setup` / `make doctor` | Setup wizard / report what is missing. |
| `make start` / `make stop` / `make restart` | Run the server in the background. `stop` refuses while the agent runs; use `FORCE=1` to stop it anyway. |
| `make status` | Agent state, last check, last run. |
| `make logs` | Follow the logs. |
| `make login-link` | Print the one-time login link for devices outside this machine and Tailscale. |
| `make pause` / `make resume` | Hold the scheduler without stopping the server. |
| `bun run dev` | Dev mode with hot reload (Vite on :5173). |

### Configuration

| Where | What |
|---|---|
| `.env` | `PORT`, `HOST`, `DB_PATH`, `CLAUDE_BIN`, `STUDIO_TOKEN`, `STUDIO_ALLOW`, `STUDIO_TRUST_PROXY`, `RENDER_WORKERS`; optional keys `ELEVENLABS_API_KEY` (voices), `FREESOUND_API_KEY` (sound search). See [`.env.example`](.env.example). |
| Settings page | Agent provider (Claude login, or your own Anthropic- or OpenAI-compatible API), agent model (Auto = per job, or one model for everything), check interval, daily quota, notifications (ntfy), default languages, storage cap and auto-clean, render workers (auto = CPU cores ÷ 2) |
| Project page | Brief, sources, brand, logo, languages, default length, pace, shape and music, per-day quota |
| Music page | Tracks, mood tags, BPM, drop time, which ones the agent may use; find and import tracks from Mixkit |
| Sounds page | Sound effects, tags, hit point, default volume, which ones the agent may use; find and import from Mixkit or Freesound |
| Effects page | The effects catalog: previews, parameters, usage; approve the agent's proposed effects |
| Languages page | Languages, writing guides, ElevenLabs voices |
| `prompts/video/core.md` → `CONFIG` | Videos per day, films per run, lock timeout, reminders, timezone |

**Access.** The server listens on all interfaces (`HOST=0.0.0.0`) so Tailscale works. Set `HOST=127.0.0.1` to keep it on this machine only. Requests from this machine and from Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48) are allowed by address; `STUDIO_ALLOW` adds more networks (comma-separated CIDRs). Requests through a local reverse proxy (Tailscale Serve, a tunnel, nginx) count as remote and need the token. Anything else needs `STUDIO_TOKEN` (`./setup` generates one): run `make login-link` and open the link once on the device. Without a token those devices get 403. Writes from another website (cross-site POST) are always refused. Notifications carry a title and a link only, since ntfy.sh topics are public.

## Project layout

```
src/server/        Hono API, access rules (auth.ts), scheduler (loop.ts), job picker (video/jobs.ts),
                   agent runner + live transcripts, render queue (video/render.ts, retime.ts), ledger, ElevenLabs,
                   online music/sound sources (video/sources.ts)
src/server/llm/    model proxy: Anthropic passthrough, OpenAI translation, providers
src/web/           React UI (Vite + Tailwind v4)
scripts/video/     CLI the agent uses: ledger, voice handoff, ntfy
prompts/video/     the agent prompt: core.md + one section file per job part
pipeline/          film template, the renderer (render.ts + render/: frames, audio mixer, sound effects, layout check,
                   posters, cutouts, song analysis, effects inlining and checks), pipeline docs
pipeline/vfx/      the effects catalog: <id>/{effect.js, meta.json, preview.html} + the shared core
vendor/            motion-design engine (vendored, MIT)
scripts/install/   the ./setup wizard
drizzle/           SQL migrations
docs/              architecture diagram, screenshots, LLM proxy notes
data/              (gitignored) database, films, voices, renders, source mirrors
```

## Costs

The agent runs on your Claude Code plan or API key, or on your own provider (cost from your prices; other models may make weaker films). A new film directed and critiqued on Opus cost about **$2.3-2.9 per video** before the per-job split (measured over the first runs; new numbers per job type show on the Agent runs page). Renders cost nothing: the studio does them in code (an agent render job, for old films only, runs on Sonnet; one cost about $0.41 for 3 languages). A brainstorm on Sonnet cost about $0.27. ElevenLabs bills voices separately. The free plan can only use its premade voices through the API.

## Roadmap

- [x] Make `pipeline/` generic (template, brand slots, docs)
- [ ] Posting providers (Buffer, native platform APIs)
- [x] Music library (per-project default, agent rotation)
- [x] Film timeline editor
- [x] Video shapes (9:16, 4:5, 1:1, 16:9)
- [x] SFX library
- [x] Effects catalog (effects, transitions, layout templates) with rotation
- [x] Renders in code (no agent), with a visible queue
- [x] One job per agent run, model per job
- [x] Layout check in code before the agent's self-critique
- [x] Live agent status and run transcripts
- [ ] Cue times on the timeline editor in design time (they are design seconds in the films)
- [ ] Adaptive subframes and a single encode pass (faster renders)
- [x] One-line installer
- [x] Bring your own model (Anthropic- or OpenAI-compatible)
- [x] Find music and sounds online (Mixkit, Freesound CC0)
- [x] Full-screen video editor
- [x] Archive videos
- [ ] Sample project and demo films

## Credits

- Motion engine: [claude-motion-design](https://github.com/howseen-ai/claude-motion-design) by Howseen (MIT), vendored unchanged in [`vendor/motion-design/`](vendor/motion-design/UPSTREAM.md). The effects catalog adapts its techniques.
- Starter sound effects and music: [Mixkit](https://mixkit.co) (Mixkit free licences). They are downloaded on setup, not stored in the repo; each sound's source is on the Sounds page.
- Built with [Claude Code](https://docs.anthropic.com/en/docs/claude-code).

## License

[MIT](LICENSE). Use it, fork it, sell what you make with it. The vendored motion-design engine keeps its own MIT licence; Mixkit and Freesound media keep theirs.
