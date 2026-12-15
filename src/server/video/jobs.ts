// One job per agent run: the scheduler picks it in code, with a model per job and only the prompt sections it needs.
// Prompt = prompts/video/core.md (CONFIG, 0, P, B, I, J) + the job's sections, assembled here (no copies of rules).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "../db/client";
import { env } from "../env";
import { getSettings, type JobModels } from "../settings";
import { videoConfig } from "./config";
import { isOpen, renderQueue } from "./render";
import { alertFresh, getProject, listBriefs, listIdeas, listProjects, listRequests, listVideos, madeToday, todayStats, voiceFiles, type Video } from "./ledger";

export const PROMPT_DIR = resolve(env.root, "prompts/video");

export type Task = "setup" | "request" | "make" | "brainstorm" | "render" | "continue" | "quota";
// Model groups the Settings page shows (one choice each).
export type ModelKind = keyof JobModels;

export type Job = {
  task: Task;
  // brief id, request id, idea id, video id or project id
  subject: string;
  // one line for the run list and the status card
  reason: string;
  kind: ModelKind;
  // what the agent is told to do, in its own words
  instructions: string;
  // the video the job works on, when there is one (the page holds its timeline saves meanwhile)
  videoId?: string;
};

// Sections per task, in prompt order. core.md always comes first.
const SECTIONS: Record<Task, string[]> = {
  setup: ["sync", "setup"],
  brainstorm: ["sync", "ideas", "briefs"],
  make: ["sync", "ideas", "scripts", "film", "timeline", "voice", "briefs"],
  continue: ["sync", "ideas", "scripts", "film", "timeline", "voice", "briefs"],
  quota: ["sync", "ideas", "scripts", "film", "timeline", "voice"],
  request: ["sync", "ideas", "scripts", "film", "timeline", "voice", "render", "requests"],
  render: ["timeline", "render"],
};

export function promptFor(job: Job, reason: string) {
  const read = (f: string) => readFileSync(resolve(PROMPT_DIR, `${f}.md`), "utf8").trim();
  const head = [
    `# Your job this run: ${job.task} · ${job.subject}`,
    "",
    job.instructions,
    "",
    `Do this job only, then append the daily log line (I) and exit. The studio started this run (${new Date().toISOString()}, reason: ${reason}). Your sections: core + ${SECTIONS[job.task].join(", ")}.`,
  ].join("\n");
  return [head, read("core"), ...SECTIONS[job.task].map(read)].join("\n\n---\n\n") + "\n";
}

// Model for a job: the global override (sonnet/opus = every job), else the per-kind choice.
export function modelFor(kind: ModelKind): "sonnet" | "opus" {
  const s = getSettings();
  return s.video_model === "auto" ? s.video_models[kind] : s.video_model;
}

const filmMissing = (v: Video) => v.langs.some((l) => !existsSync(resolve(videoConfig().workDir, v.id, l, "film.html")));
const byId = <T extends { id: number }>(rows: T[]) => [...rows].sort((a, b) => a.id - b.id);

// Render-only work for the agent: languages the studio's code render handed over (renders[lang] = "agent").
export function agentRenders(): { video: Video; langs: string[] } | null {
  for (const v of listVideos({ status: "rendering" }).reverse()) {
    const langs = v.langs.filter((l) => v.renders[l] === "agent");
    if (langs.length) return { video: v, langs };
  }
  return null;
}

// The next job, by the priority the prompt used to list (section 0), or null. demandOnly = never the daily quota.
export function pickJob(demandOnly = false): Job | null {
  return candidates(demandOnly).find((j) => !failing(j) && !busyRendering(j)) ?? null;
}

// Never two hands on one film: no job on a video the render queue is working on or has queued,
// and no agent render while the queue renders (one Chromium set at a time).
function busyRendering(j: Job) {
  if (j.task === "render" && renderQueue.current) return true;
  return !!j.videoId && isOpen(j.videoId);
}

// A job whose last 2 runs failed in the last 6 h is skipped (it would burn a run every few minutes): the user retries it.
const FAIL_WINDOW_MS = 6 * 3600_000;
// A render job is still offered while its languages stay "agent": 2 runs on it in 6 h, ok or not, and it waits for the user too.
export function failing(j: Pick<Job, "task" | "subject">) {
  const rows = db.all<{ ok: number }>(sql`select ok from runs where task = ${j.task} and subject = ${j.subject} and started_at > ${Date.now() - FAIL_WINDOW_MS} and duration_ms is not null order by started_at desc limit 2`);
  return rows.length === 2 && (j.task === "render" || rows.every((r) => !r.ok));
}

function candidates(demandOnly: boolean): Job[] {
  const out: Job[] = [];
  const cfg = videoConfig();
  const briefs = listBriefs({ status: "pending" });
  for (const setup of byId(briefs.filter((b) => b.kind === "setup"))) {
    const p = getProject(setup.projectId);
    out.push({ task: "setup", subject: `brief ${setup.id}`, reason: `set up ${p?.name ?? setup.projectId}`, kind: "setup", instructions: `Set up project \`${setup.projectId}\` from setup brief #${setup.id} (section M). Make no videos.` });
  }

  for (const req of byId(listRequests({ status: "pending" }))) {
    // extend, second pass (every part recorded): splice + re-time, no new direction
    const splice = req.scope === "extend" && !!req.parts && Object.values(req.parts).every((p) => p.file);
    const kind: ModelKind = req.scope === "script" || splice ? "copy" : "film";
    out.push({
      task: "request",
      subject: `request ${req.id}`,
      videoId: req.videoId,
      reason: `edit request on ${req.videoId} (${req.scope}${splice ? ", voice part in" : ""})`,
      kind,
      instructions: `Apply edit request #${req.id} on video \`${req.videoId}\` (scope \`${req.scope}\`${req.lang ? `, language \`${req.lang}\`` : ""}) as section K says, and close it. Other pending requests get their own runs.`,
    });
  }

  for (const make of byId(briefs.filter((b) => b.kind === "make"))) {
    const p = getProject(make.projectId);
    out.push({ task: "make", subject: `brief ${make.id}`, reason: `make prompt for ${p?.name ?? make.projectId}`, kind: "film", instructions: `Make the video(s) of make brief #${make.id} for project \`${make.projectId}\` (section L, then C, D, E, F), within MAX_NEW_FILMS_PER_RUN. Close the brief only when all its videos are made.${make.vfx?.length ? ` The prompt pins these VFX catalog effects: ${make.vfx.map((x) => "`" + x + "`").join(", ")} (use each, E.1).` : ""}` });
  }
  for (const idea of byId(listIdeas({ status: "approved" }))) {
    out.push({ task: "make", subject: `idea ${idea.id}`, reason: `approved idea: ${idea.title.slice(0, 60)}`, kind: "film", instructions: `Make approved idea #${idea.id} ("${idea.title.slice(0, 120)}") for project \`${idea.projectId}\` (section L, approved ideas, then C, D, E, F).` });
  }

  for (const storm of byId(briefs.filter((b) => b.kind === "brainstorm"))) {
    const p = getProject(storm.projectId);
    out.push({ task: "brainstorm", subject: `brief ${storm.id}`, reason: `brainstorm for ${p?.name ?? storm.projectId}`, kind: "brainstorm", instructions: `Propose ideas for brainstorm brief #${storm.id}, project \`${storm.projectId}\` (section L, brainstorm). Make no videos.` });
  }

  const ar = agentRenders();
  if (ar) {
    out.push({
      task: "render",
      subject: ar.video.id,
      videoId: ar.video.id,
      reason: `render ${ar.video.id} (${ar.langs.join(", ")}) the studio could not time`,
      kind: "render",
      instructions: `Render video \`${ar.video.id}\`, languages ${ar.langs.map((l) => `\`${l}\``).join(", ")} (section G). The studio's own render could not map these to the voice: \`bun scripts/video/ledger.ts renders ${ar.video.id}\` shows why. Set \`renders[lang]\` to \`done\` for each one you render; the studio packages the video (H).`,
    });
  }

  // rows a crash left half-made, then waiting videos with a film missing
  const stuck = listVideos().filter((v) => v.status === "idea" || v.status === "scripted").reverse();
  const noFilm = listVideos({ status: "waiting_voice" }).reverse().filter(filmMissing);
  for (const cont of [...stuck, ...noFilm]) {
    out.push({ task: "continue", subject: cont.id, videoId: cont.id, reason: `continue ${cont.id} (${cont.status}${cont.status === "waiting_voice" ? ", film missing" : ""})`, kind: "film", instructions: `Continue video \`${cont.id}\` (status \`${cont.status}\`) from where it stopped: scripts (D), film (E) for every language without one, then the voice handoff (F).` });
  }

  if (demandOnly) return out;
  // per-project quota; a stop rule alert (e.g. prices changed) pauses that project until the user acts
  const st = todayStats(cfg);
  const made = madeToday(cfg);
  const total = Object.values(made).reduce((a, n) => a + n, 0);
  if (total < cfg.videosPerDay && st.waitingVoice < cfg.maxWaitingVoice) {
    for (const p of listProjects({ enabled: true })) {
      if (!p.perDay || !p.brief.trim()) continue;
      if (alertFresh(`video:prices:${p.id}`)) continue;
      if ((made[p.id] ?? 0) < p.perDay) {
        out.push({
          task: "quota",
          subject: p.id,
          reason: `${p.name} quota ${made[p.id] ?? 0}/${p.perDay}`,
          kind: "film",
          instructions: `Make one new video for project \`${p.id}\` toward its daily quota (${made[p.id] ?? 0}/${p.perDay} today; total today < MAX_VIDEOS_PER_DAY and waiting-voice backlog < MAX_WAITING_VOICE): C, D, E, F in that order, the film built before the voice ping.`,
        });
      }
    }
  }
  return out;
}

// Voice reminders are code, not an agent run: partial voices older than VOICE_REMINDER_HOURS get one ping.
export function dueReminders(): Video[] {
  const cfg = videoConfig();
  return listVideos({ status: "waiting_voice" }).filter((v) => {
    if (v.voice_reminded_at) return false;
    const have = Object.values(voiceFiles(v.id, cfg, v.langs)).filter((t): t is number => t != null);
    return have.length > 0 && have.length < v.langs.length && Date.now() - Math.min(...have) > cfg.voiceReminderHours * 3600_000;
  });
}
