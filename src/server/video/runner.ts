import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import type { Subprocess } from "bun";
import { db, schema } from "../db/client";
import { env } from "../env";
import { spawnEnv } from "./bin";
import { videoConfig } from "./config";
import { modelFor, pickJob, promptFor, type Task } from "./jobs";
import { getSettings } from "../settings";
import { appendTranscript, feed, killTree, newLive, note, pruneTranscripts, snapshot, type Live } from "./agentStream";
import { lockState } from "./ledger";
import { activeProvider, modelFor as providerModelFor } from "../llm/providers";
import { agentEnv, closeSession, openSession } from "../llm/proxy";
import type { Provider, SessionTally } from "../llm/types";

const TIMEOUT_MS = 90 * 60_000;
// The only tools the video agent gets (checked in the stream's init event).
export const AGENT_TOOLS = "Bash,Read,Write,Edit,Glob,Grep";

export const videoRun = {
  child: null as Subprocess | null,
  startedAt: 0,
  runId: 0,
  lastCheckAt: 0,
  lastCheck: null as string | null,
  // the running job's task (jobs.ts), null when idle; the render queue waits while it is "render"
  task: null as Task | null,
  // the video the running job works on (or its subject)
  subject: null as string | null,
  // what the running agent is doing (parsed live from its stream-json), null when idle
  live: null as Live | null,
  // the model provider the running job talks to through the /llm proxy (docs/LLM_PROXY.md), null = Claude login
  provider: null as null | { id: number; name: string; model: string },
  last: null as null | { at: number; ok: boolean; result: string; costUsd: number | null; durationMs: number; runId: number },
};

// Proxy sessions: closed once (token dead after). The final tally is kept so finish() still has it after killVideoChild closed it.
const closedTallies = new Map<number, SessionTally | null>();
function endSession(runId: number): SessionTally | null {
  if (closedTallies.has(runId)) return closedTallies.get(runId) ?? null;
  let t: SessionTally | null = null;
  try {
    t = closeSession(runId);
  } catch (e) {
    console.error(`[video] run ${runId}: closeSession failed: ${(e as Error).message}`);
  }
  closedTallies.set(runId, t);
  if (closedTallies.size > 20) closedTallies.delete(closedTallies.keys().next().value!);
  return t;
}

export function killVideoChild() {
  if (!videoRun.child) return;
  killTree(videoRun.child.pid);
  videoRun.child.kill("SIGKILL");
  videoRun.child = null;
  videoRun.task = null;
  if (videoRun.provider && videoRun.runId) endSession(videoRun.runId);
  if (videoRun.runId) db.update(schema.runs).set({ error: "killed: studio shut down mid-run", durationMs: Date.now() - videoRun.startedAt }).where(eq(schema.runs.id, videoRun.runId)).run();
  rmSync(videoConfig().lockDir, { recursive: true, force: true });
}

const alive = () => !!videoRun.child && videoRun.child.exitCode === null && !videoRun.child.killed;
export const videoRunning = alive;

// Cheap check in code: is there anything for the agent to do? Returns the next job's reason, or null.
// demandOnly = only what the user asked for (prompts, ideas, edits, agent renders, leftovers), never the daily quota.
export function videoWork(demandOnly = false): string | null {
  return pickJob(demandOnly)?.reason ?? null;
}

// The provider picked in Settings > Agent > Provider. `wanted` 0 = Claude login. A set but missing or unusable
// provider is an error: the run must fail, never fall back to the Claude login silently.
function pickProvider(): { provider: Provider | null; error: string | null } {
  const wanted = Number((getSettings() as unknown as { agent_provider?: number }).agent_provider ?? 0) || 0;
  let provider: Provider | null = null;
  try {
    provider = activeProvider();
  } catch (e) {
    return { provider: null, error: `model provider ${wanted} unreadable: ${(e as Error).message}` };
  }
  if (!provider) return { provider: null, error: wanted > 0 ? `model provider ${wanted} is set in Settings > Agent but no longer exists` : null };
  if (!provider.baseUrl?.trim()) return { provider: null, error: `model provider "${provider.name}" has no base URL` };
  return { provider, error: null };
}

// spawnEnv() minus the inherited Claude credentials/model overrides, plus the proxy overlay (base URL + run token)
function providerEnv(session: { token: string; baseUrl: string }): Record<string, string | undefined> {
  const base: Record<string, string | undefined> = { ...spawnEnv() };
  const { env: overlay, stripEnv } = agentEnv(session);
  for (const k of stripEnv) delete base[k];
  return { ...base, ...overlay };
}

export type StartResult = { started: true; reason: string } | { started: false; reason: string };

// Starts the agent on the next job (one job per run). `reason` = why it was asked for (button, upload, scheduler).
export function startVideoRun(reason: string): StartResult {
  if (alive()) return { started: false, reason: "previous run still running" };
  const cfg = videoConfig();
  const lock = lockState(cfg);
  if (lock.held && !lock.stale) return { started: false, reason: "lock held" };
  if (lock.held) rmSync(cfg.lockDir, { recursive: true, force: true });
  const job = pickJob(!getSettings().video_enabled);
  if (!job) return { started: false, reason: "nothing for the agent to do" };

  const prompt = promptFor(job, reason);
  const startedAt = Date.now();
  const MODEL = modelFor(job.kind);
  const picked = pickProvider();
  const provider = picked.provider;
  let providerModel: string | null = null;
  let setupError = picked.error;
  if (provider) {
    try {
      providerModel = providerModelFor(provider, MODEL);
      if (!providerModel) setupError = `model provider "${provider.name}" has no model for ${MODEL}`;
    } catch (e) {
      setupError = `model provider "${provider.name}": ${(e as Error).message}`;
    }
  }
  // runs.model: "opus" / "sonnet" with the Claude login, "<provider name>/<provider model>" through the proxy
  const runModel = provider && providerModel ? `${provider.name}/${providerModel}` : MODEL;
  const [{ id: runId }] = db.insert(schema.runs).values({ stage: "video", model: runModel, startedAt, task: job.task, subject: job.subject }).returning({ id: schema.runs.id }).all();
  const failStart = (error: string): StartResult => {
    db.update(schema.runs).set({ error, ok: false, exitCode: -1, durationMs: 0 }).where(eq(schema.runs.id, runId)).run();
    videoRun.last = { at: startedAt, ok: false, result: error, costUsd: null, durationMs: 0, runId };
    console.error(`[video] run ${runId}: ${error}`);
    return { started: false, reason: error };
  };
  if (setupError) return failStart(setupError);
  let spawnEnvFinal: Record<string, string | undefined> = spawnEnv();
  if (provider) {
    try {
      spawnEnvFinal = providerEnv(openSession(runId, provider.id));
    } catch (e) {
      endSession(runId);
      return failStart(`model provider "${provider.name}": proxy session failed: ${(e as Error).message}`);
    }
  }
  const args = [
    env.claudeBin, "-p",
    "--output-format", "stream-json", "--verbose",
    "--model", MODEL,
    "--no-session-persistence",
    "--permission-mode", "bypassPermissions",
    // --allowedTools limits nothing under bypassPermissions (runs used Agent and ScheduleWakeup): --tools is the real list.
    // No MCP servers, no user/project settings (hooks, plugins), no skills or slash commands.
    "--tools", AGENT_TOOLS,
    "--strict-mcp-config",
    "--setting-sources", "",
    "--disable-slash-commands",
  ];
  let proc: Subprocess<"pipe", "pipe", "pipe">;
  try {
    proc = Bun.spawn(args, { cwd: env.root, stdin: "pipe", stdout: "pipe", stderr: "pipe", env: spawnEnvFinal });
  } catch (e) {
    if (provider) endSession(runId);
    return failStart(`spawn failed: ${(e as Error).message}`);
  }
  videoRun.child = proc;
  videoRun.startedAt = startedAt;
  videoRun.runId = runId;
  videoRun.task = job.task;
  videoRun.subject = job.videoId ?? job.subject;
  videoRun.provider = provider && providerModel ? { id: provider.id, name: provider.name, model: providerModel } : null;
  // the studio holds the run lock for the agent (the ledger CLI and the page read it)
  mkdirSync(cfg.lockDir, { recursive: true });
  writeFileSync(resolve(cfg.lockDir, "info"), `${proc.pid} ${new Date(startedAt).toISOString()} run ${runId} ${job.task} ${job.subject}\n`);
  const live = newLive(runId, runModel, job.task, job.subject, startedAt);
  videoRun.live = live;
  pruneTranscripts();
  appendTranscript(runId, JSON.stringify({ type: "studio_start", at: startedAt, runId, model: runModel, cliModel: MODEL, provider: provider ? { id: provider.id, name: provider.name, kind: provider.kind, model: providerModel } : null, reason, task: job.task, subject: job.subject, job: job.reason, promptChars: prompt.length, tools: AGENT_TOOLS }));
  proc.stdin.write(prompt);
  proc.stdin.end();
  void finish(proc, runId, startedAt, live, !!provider);
  return { started: true, reason: job.reason };
}

// After the result event the run is done: give it RESULT_GRACE_MS to exit, then kill it and everything it spawned.
// No stdout for STALL_MS (agent Bash calls block up to 10 min, a long agent render ~10 min) = stalled, killed.
const RESULT_GRACE_MS = 60_000;
const STALL_MS = 15 * 60_000;

async function finish(proc: Subprocess<"pipe", "pipe", "pipe">, runId: number, startedAt: number, live: Live, viaProvider: boolean) {
  let killedFor: string | null = null;
  const seen = new Map<number, number>();
  const kill = (why: string) => {
    if (killedFor || proc.exitCode !== null) return;
    killedFor = why;
    note(live, `stopped by the studio: ${why}`);
    appendTranscript(runId, JSON.stringify({ type: "studio_kill", at: Date.now(), reason: why }));
    console.log(`[video] run ${runId}: killing (${why}), ${killTree(proc.pid, seen)} processes`);
  };
  const watchdog = setInterval(() => {
    snapshot(proc.pid, seen);
    const now = Date.now();
    if (now - startedAt > TIMEOUT_MS) kill(`timeout after ${TIMEOUT_MS / 60000} min`);
    else if (live.resultAt && now - live.resultAt > RESULT_GRACE_MS) kill("still alive 60 s after its result");
    else if (now - live.lastEventAt > STALL_MS) kill(`stalled: no output for ${STALL_MS / 60000} min after "${live.step}"`);
  }, 10_000);

  let error: string | null = null;
  let out: any = null;
  const tools = new Set<string>();
  let exitCode: number | null = null;
  let tail = "";
  let lastSnap = 0;
  const readStdout = (async () => {
    const reader = proc.stdout.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const line = (l: string) => {
      if (!l.trim()) return;
      appendTranscript(runId, l);
      tail = (tail + l).slice(-2000);
      let ev: any;
      try {
        ev = JSON.parse(l);
      } catch {
        return;
      }
      feed(live, ev);
      // remember the run's children while they still hang under it (orphans can't be traced back later)
      if (ev.type === "result" || Date.now() - lastSnap > 2000) {
        lastSnap = Date.now();
        snapshot(proc.pid, seen);
      }
      if (ev.type === "result") out = ev;
      if (ev.type === "assistant") for (const c of ev.message?.content ?? []) if (c.type === "tool_use") tools.add(c.name);
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        line(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    }
    line(buf);
  })();
  const stderrText = new Response(proc.stderr).text().catch(() => "");
  try {
    exitCode = await proc.exited;
    // background children can hold stdout open after claude exits: don't wait on them forever
    const drained = await Promise.race([readStdout.then(() => true), Bun.sleep(5000).then(() => false)]);
    if (!drained) {
      const n = killTree(proc.pid, seen);
      note(live, `killed ${n} leftover background processes`);
      appendTranscript(runId, JSON.stringify({ type: "studio_kill", at: Date.now(), reason: "leftover processes held stdout after exit" }));
    }
    const stderr = await Promise.race([stderrText, Bun.sleep(2000).then(() => "")]);
    if (stderr.trim()) appendTranscript(runId, JSON.stringify({ type: "studio_stderr", text: stderr.slice(-4000) }));
    // a result event means the work is done: a kill after it (lingering children) is not a failure
    if (!out) error = killedFor ?? `no result event (exit ${exitCode}): ${(stderr || tail).slice(-500)}`;
    else if (out.is_error || (exitCode !== 0 && !killedFor)) error = `claude error (${out.subtype ?? exitCode}): ${String(out.result ?? stderr).slice(0, 500)}`;
  } catch (e) {
    error = `runner crashed: ${(e as Error).message}`;
  } finally {
    clearInterval(watchdog);
    if (videoRun.child === proc) videoRun.child = null;
  }
  // provider runs: the proxy's tally is the truth (the CLI's total_cost_usd is Claude list prices); null cost = provider without prices
  const tally = viaProvider ? endSession(runId) : null;
  const u = tally && tally.requests > 0 ? tally.usage : (out?.usage ?? {});
  const durationMs = Date.now() - startedAt;
  const costUsd = viaProvider ? (tally?.costUsd ?? null) : typeof out?.total_cost_usd === "number" ? out.total_cost_usd : null;
  db.update(schema.runs)
    .set({
      durationMs,
      exitCode,
      ok: !error,
      error,
      costUsd,
      inputTokens: u.input_tokens ?? null,
      outputTokens: u.output_tokens ?? null,
      cacheReadTokens: u.cache_read_input_tokens ?? null,
      cacheWriteTokens: u.cache_creation_input_tokens ?? null,
      numTurns: out?.num_turns ?? null,
      toolsUsed: [...tools],
    })
    .where(eq(schema.runs.id, runId))
    .run();
  const result = error ?? String(out?.result ?? "").trim().split("\n").filter(Boolean).slice(-1)[0]?.slice(0, 300) ?? "done";
  appendTranscript(runId, JSON.stringify({ type: "studio_end", at: Date.now(), ok: !error, error, killed: killedFor, durationMs, costUsd, ...(viaProvider ? { tally: tally ? { usage: tally.usage, requests: tally.requests, errors: tally.errors, costUsd: tally.costUsd, models: tally.models } : null } : {}) }));
  videoRun.last = { at: startedAt, ok: !error, result, costUsd, durationMs, runId };
  videoRun.live = null;
  videoRun.task = null;
  videoRun.subject = null;
  if (videoRun.runId === runId) videoRun.provider = null;
  rmSync(videoConfig().lockDir, { recursive: true, force: true });
  chainNext(!error);
}

// Asked-for work queued during a run starts as soon as that run ends (auto agent on or off).
// Safety: no chaining after a failed run, and at most MAX_CHAIN runs in a row.
const MAX_CHAIN = 12;
let chain = 0;
function chainNext(ok: boolean) {
  const s = getSettings();
  if (!ok || s.paused || chain >= MAX_CHAIN) {
    chain = 0;
    return;
  }
  setTimeout(() => {
    if (alive()) return;
    const work = videoWork(!s.video_enabled);
    if (!work) {
      chain = 0;
      return;
    }
    chain++;
    const r = startVideoRun(`${work} (continues the previous run)`);
    videoRun.lastCheck = r.started ? `chained: ${work}` : `not chained: ${r.reason}`;
    videoRun.lastCheckAt = Date.now();
  }, 5_000);
}
