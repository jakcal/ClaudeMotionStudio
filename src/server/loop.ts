import { getSettings } from "./settings";
import { startVideoRun, videoRun, videoRunning, videoWork } from "./video/runner";
import { initRenderQueue, renderTick } from "./video/render";
import { dueReminders } from "./video/jobs";
import { remindVoice } from "../../scripts/video/voice";

// Every 30 s: when the interval is due, a cheap check in code, and a Claude run only when there is work.
// Quota off: still picks up what was asked for (prompts, ideas, edits, renders), at least every 5 min.
let running = false;
let nextAt = 0;
let lastError: string | null = null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function tick() {
  // renders run in code (video/render.ts), next to the agent
  try {
    renderTick();
  } catch (e) {
    console.error(`[render] tick failed: ${(e as Error).message}`);
  }
  const s = getSettings();
  // voice reminders are one ntfy each, sent from code (no agent run)
  if (!s.paused) for (const v of dueReminders()) await remindVoice(v).catch((e) => console.error(`[video] reminder ${v.id}: ${(e as Error).message}`));
  if (s.paused || Date.now() < nextAt || videoRunning()) return;
  nextAt = Date.now() + (s.video_enabled ? s.video_every_min : Math.min(s.video_every_min, 5)) * 60_000;
  videoRun.lastCheckAt = Date.now();
  try {
    const work = videoWork(!s.video_enabled);
    if (!work) videoRun.lastCheck = "nothing to do";
    else {
      const r = startVideoRun(work);
      videoRun.lastCheck = r.started ? `started: ${work}` : `not started: ${r.reason}`;
      console.log(`[video] ${videoRun.lastCheck}`);
    }
  } catch (e) {
    videoRun.lastCheck = `check failed: ${(e as Error).message.slice(0, 200)}`;
    lastError = videoRun.lastCheck;
    console.error(`[video] ${lastError}`);
  }
}

export function startLoop() {
  if (running) return;
  running = true;
  initRenderQueue();
  (async () => {
    while (running) {
      await tick().catch((e) => console.error("video loop", e));
      await sleep(30_000);
    }
  })();
}

export function stopLoop() {
  running = false;
}
