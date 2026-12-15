import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { api, usePoll } from "../api";
import Player from "../video/Player";
import { ASPECTS, aspectRatio, formatLabel, FormatPicker, generateVoice, LENGTHS, PACES, useEleven, useLanguages, type Length, type Pace } from "../video/shared";
import { btn, btnGhost, btnPrimary, CopyButton, ProjectDot, LANG_NAME, LABEL, ModeDot, MODE, PILLAR, STAGES, StatusChip, VOICE_OPEN, VoiceDrop, type Lang, type Video } from "../video/shared";
import { dayLabel } from "./Video";

type RenderJob = { id: number; kind: string; state: string; position: number | null; stage: string | null; elapsedMs: number | null; error: string | null; reason: string | null; endedAt: number | null };
type LangInfo = { dir: string; voice: boolean; film: boolean; seconds: number | null; filmVoice?: boolean; mp4: string | null; render: string | null; job?: RenderJob | null };
type Post = { platform: string; caption: string; url: string | null };
type LangScript = { words: number | null; seconds: number | null; lines: string[]; gloss: { line: string; gloss: string }[]; onscreen: string[]; hashtags: string[]; posts: Post[] };
type Detail = {
  video: Video;
  shapes: { id: string; aspect: keyof typeof ASPECTS; status: string }[];
  langs: Record<Lang, LangInfo>;
  scripts: string | null;
  parsed: { langs: Partial<Record<Lang, LangScript>>; eleven: string | null } | null;
  scriptsPath: string;
  voiceInbox: string;
  voiceNames: Record<Lang, string | null>;
  elevenModel: string | null;
  newer: string | null;
  older: string | null;
  requests: Req[];
  running: boolean;
  project: { id: string; name: string; accent: string | null } | null;
};
type Req = { id: number; videoId: string; lang: Lang | null; scope: string; text: string; status: string; note: string | null; voiceMode: "part" | "full" | null; parts: Record<string, { lines: string[]; file: string | null }> | null; createdAt: string; doneAt: string | null };

const PLATFORM: Record<string, string> = { instagram: "Instagram", tiktok: "TikTok", facebook: "Facebook" };
const TABS = [
  { key: "changes", label: "Changes" },
  { key: "voice", label: "Voice" },
  { key: "script", label: "Script" },
  { key: "post", label: "Post kit" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// Render queue state per language: queued, rendering (stage and time), failed, or handed to the agent.
function RenderState({ v, langs }: { v: Video; langs: Record<Lang, LangInfo> }) {
  const rows = v.langs
    .map((l) => {
      const j = langs[l]?.job;
      if (j?.state === "queued") return { l, tone: "text-dim", text: `queued${j.position ? ` (#${j.position})` : ""}` };
      if (j?.state === "running") return { l, tone: "text-info", text: `rendering · ${j.stage ?? "starting"} · ${clock(j.elapsedMs ?? 0)}` };
      if (v.renders[l] === "agent") return { l, tone: "text-hot", text: `handed to the agent${j?.state === "agent" && j.error ? `: ${j.error}` : ""}` };
      if (j?.state === "failed" && v.renders[l] !== "done" && v.status !== "ready_to_post") return { l, tone: "text-warn", text: `render failed${j.error ? `: ${j.error}` : ""}` };
      return null;
    })
    .filter((x): x is { l: Lang; tone: string; text: string } => !!x);
  if (!rows.length) return null;
  return (
    <ul className="grid gap-1 rounded-lg bg-ink px-3 py-2 text-[13px]">
      {rows.map((r) => (
        <li key={r.l} className="flex min-w-0 gap-2">
          <span className="w-20 shrink-0 font-medium text-fg">{LANG_NAME[r.l]}</span>
          <span className={`min-w-0 truncate tnum ${r.tone}`} title={r.text}>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

// ElevenLabs gets the spoken lines only, one per row (v3 tags kept).
const forEleven = (s: LangScript) => s.lines.join("\n");

function Stepper({ v }: { v: Video }) {
  const failed = v.status === "failed";
  const idx = STAGES.findIndex((s) => (s.statuses as readonly string[]).includes(v.status));
  const at = failed ? (v.renders && Object.keys(v.renders).length ? 2 : 1) : idx;
  const voices = v.langs.filter((l) => v.voices[l]).length;
  return (
    <ol className="flex items-center gap-1 overflow-x-auto">
      {STAGES.map((s, i) => {
        const done = i < at;
        const cur = i === at;
        return (
          <li key={s.key} className="flex shrink-0 items-center gap-1">
            {i > 0 && <span className={`h-px w-5 sm:w-8 ${done || cur ? "bg-dim" : "bg-line"}`} />}
            <span
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium ${
                cur ? (failed ? "bg-warn/15 text-warn" : "bg-info/15 text-fg ring-1 ring-info/40") : done ? "text-dim" : "text-faint"
              }`}
            >
              <span className={`grid size-4 place-items-center rounded-full text-[10px] ${done ? "bg-go text-white" : cur ? (failed ? "bg-warn text-white" : "bg-info text-white") : "bg-raise"}`}>
                {done ? "✓" : cur && failed ? "!" : i + 1}
              </span>
              {s.label}
              {s.key === "voice" && (cur || done) && <span className="tnum text-faint">{voices}/{v.langs.length}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// Generate with ElevenLabs (on demand). Shows why it can't when the key or the voice is missing.
function GenerateVoice({ v, l, has, chars, onMsg, reload }: { v: Video; l: Lang; has: boolean; chars: number; onMsg: (m: string) => void; reload: () => void }) {
  const eleven = useEleven();
  const language = useLanguages().find((x) => x.code === l);
  const [busy, setBusy] = useState(false);
  if (!eleven) return null;
  if (!eleven.configured)
    return <p className="text-[12px] text-faint">Want voices generated for you? Add an ElevenLabs API key (see <Link href="/video/languages" className="text-info hover:underline">Languages</Link>).</p>;
  if (!language?.voiceId)
    return <p className="text-[12px] text-faint">Pick an ElevenLabs voice for {LANG_NAME[l]} on the <Link href="/video/languages" className="text-info hover:underline">Languages</Link> page to generate it here.</p>;
  const go = async () => {
    if (has && !confirm(`Replace the ${LANG_NAME[l]} voice with a new ElevenLabs take?`)) return;
    setBusy(true);
    try {
      const r = await generateVoice(v.id, l);
      onMsg(r.run?.started ? `${LANG_NAME[l]} voice generated (${r.chars} characters). All voices in: render queued.` : `${LANG_NAME[l]} voice generated (${r.chars} characters).`);
    } catch (e) {
      onMsg((e as Error).message);
    } finally {
      setBusy(false);
      reload();
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button className={has ? btn : btnPrimary} disabled={busy} onClick={go}>
        {busy ? "Generating… (up to a minute)" : has ? "Regenerate with ElevenLabs" : "Generate with ElevenLabs"}
      </button>
      <span className="text-[12px] text-faint">{language.voice ?? "voice"} · {eleven.model} · {chars} characters{eleven.quota ? ` · ${(eleven.quota.limit - eleven.quota.used).toLocaleString()} left` : ""}</span>
    </div>
  );
}

function VoiceTab({ d, l, onMsg, reload }: { d: Detail; l: Lang; onMsg: (m: string) => void; reload: () => void }) {
  const v = d.video;
  const s = d.parsed?.langs[l];
  const has = !!d.langs[l].voice;
  const open = VOICE_OPEN.includes(v.status);
  return (
    <div className="grid gap-5">
      <div className="grid gap-2.5">
        <div className="flex items-center gap-2">
          <span className={`size-2 rounded-full ${has ? "bg-go" : "bg-hot"}`} />
          <span className="text-[14px] font-medium text-fg">{has ? `${LANG_NAME[l]} voice is in` : `${LANG_NAME[l]} voice needed`}</span>
        </div>
        {has && <audio controls preload="metadata" src={`/api/video/${v.id}/voice/${l}?t=${v.updated_at}`} className="h-10 w-full" />}
        {open && s && s.lines.length > 0 && <GenerateVoice v={v} l={l} has={has} chars={s.lines.join("\n").length} onMsg={onMsg} reload={reload} />}
        {open ? (
          <VoiceDrop
            id={v.id}
            lang={l}
            has={has}
            compact={has}
            onDone={(m) => {
              onMsg(m);
              reload();
            }}
          />
        ) : (
          <p className="text-[12.5px] text-faint">Voices are locked once rendering starts.</p>
        )}
      </div>

      {s && (
        <div className="grid gap-3 rounded-xl border border-line bg-panel/50 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto">
              <div className="text-[13.5px] font-medium text-fg">Record in ElevenLabs</div>
              <div className="text-[12px] text-faint">
                {[d.elevenModel, d.voiceNames[l], s.words ? `${s.words} words` : null, s.seconds ? `~${s.seconds}s estimated` : null].filter(Boolean).join(" · ")}
              </div>
            </div>
            <CopyButton text={forEleven(s)} label="Copy script" className={btnPrimary} />
          </div>
          <div dir="auto" className="grid gap-1.5 rounded-lg bg-ink p-3 text-[14px] leading-relaxed text-fg/95 ring-1 ring-line">
            {s.lines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
          {d.parsed?.eleven && <p className="text-[12px] leading-relaxed text-faint">{d.parsed.eleven}</p>}
        </div>
      )}
    </div>
  );
}

const SCOPES = [
  { key: "any", label: "Anything", hint: "The agent decides what to change." },
  { key: "film", label: "Visuals only", hint: "Layout, motion, mockups, colours. Words and voice stay." },
  { key: "script", label: "Words", hint: "Script, on-screen text, captions. Changed lines need a new voice recording." },
] as const;
const SUGGEST = ["The title is cut off at the top, fix it", "Show the real product screens, not placeholders", "Shorter hook, punchier", "Too rushed: hold each screen longer so it can be read"];

// This video's shape, its siblings in other shapes, and "make another shape".
function Shapes({ d, onMsg, reload }: { d: Detail; onMsg: (m: string) => void; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<(keyof typeof ASPECTS)[]>([]);
  const [busy, setBusy] = useState(false);
  const cur = d.video.aspect ?? "9:16";
  const have = new Set(d.shapes.map((x) => x.aspect).concat(cur));
  const missing = (Object.keys(ASPECTS) as (keyof typeof ASPECTS)[]).filter((a) => !have.has(a));
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ run: { started: boolean } | null }>(`/video/${d.video.id}/reshape`, { method: "POST", json: { aspects: pick } });
      onMsg(r.run?.started ? "The agent is making the new shape(s) now." : "Queued: the agent makes the new shape(s) after the current run.");
      setOpen(false);
      setPick([]);
      reload();
    } catch (e) {
      onMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="relative inline-flex flex-wrap items-center gap-1">
      {d.shapes.length > 1
        ? d.shapes.map((x) => (
            <Link key={x.id} href={`/video/${x.id}`} className={`rounded px-1.5 text-[12px] ${x.id === d.video.id ? "bg-fg text-white" : "bg-raise text-dim hover:text-fg"}`} title={`${ASPECTS[x.aspect].label} · ${x.status}`}>
              {x.aspect}
            </Link>
          ))
        : <span title={`${ASPECTS[cur].label} · ${ASPECTS[cur].w}×${ASPECTS[cur].h}`}>{cur}</span>}
      {missing.length > 0 && d.video.status !== "idea" && (
        <button className="rounded px-1.5 text-[12px] text-info hover:bg-raise" onClick={() => setOpen(!open)}>+ Another shape</button>
      )}
      {open && (
        <span className="absolute left-0 top-7 z-30 grid w-72 gap-2 rounded-xl border border-line bg-panel p-3 text-[12.5px] shadow-[0_8px_30px_-8px_rgb(0_0_0/0.25)]">
          <span className="font-medium text-fg">Make this video in another shape</span>
          <span className="text-faint">Same script, voice and music; the agent recomposes the film for each shape as a new video.</span>
          {missing.map((a) => (
            <label key={a} className="flex items-center gap-2 text-dim">
              <input type="checkbox" className="accent-[var(--color-fg)]" checked={pick.includes(a)} onChange={() => setPick((p) => (p.includes(a) ? p.filter((x) => x !== a) : [...p, a]))} />
              <span className="text-fg">{ASPECTS[a].label} {a}</span>
              <span className="truncate text-faint">{ASPECTS[a].for}</span>
            </label>
          ))}
          <span className="flex justify-end gap-1.5">
            <button className={btnGhost} onClick={() => setOpen(false)}>Cancel</button>
            <button className={btnPrimary} disabled={!pick.length || busy} onClick={send}>Make {pick.length || ""}</button>
          </span>
        </span>
      )}
    </span>
  );
}

// Extend requests waiting for the new lines' voice: upload or generate each language's part.
function PartVoices({ v, r, onMsg, reload }: { v: Video; r: Req; onMsg: (m: string) => void; reload: () => void }) {
  const eleven = useEleven();
  const langs = useLanguages();
  const [busy, setBusy] = useState<string | null>(null);
  const done = (res: { complete: boolean; run: { started: boolean } | null }) => {
    onMsg(res.complete ? (res.run?.started ? "All parts in: the agent is splicing them in now." : "All parts in: the agent splices them in on its next run.") : "Part saved.");
    reload();
  };
  const upload = async (l: string, f: File) => {
    setBusy(l);
    try {
      const fd = new FormData();
      fd.append("file", f);
      const res = await fetch(`/api/video/${v.id}/requests/${r.id}/part/${l}`, { method: "POST", body: fd });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      done(j);
    } catch (e) {
      onMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const generate = async (l: string) => {
    setBusy(l);
    try {
      done(await api(`/video/${v.id}/requests/${r.id}/part/${l}/generate`, { method: "POST" }));
    } catch (e) {
      onMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="mt-1 grid gap-2">
      {Object.entries(r.parts!).map(([l, p]) => {
        const canGen = eleven?.configured && !!langs.find((x) => x.code === l)?.voiceId;
        return (
          <div key={l} className="grid gap-1.5 rounded-lg bg-ink p-2.5 ring-1 ring-line">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <span className="font-medium text-fg">{LANG_NAME[l]}</span>
              {p.file ? <span className="text-go">✓ recorded</span> : <span className="text-hot">record just these lines</span>}
              <span className="ml-auto flex gap-1.5">
                <CopyButton text={p.lines.join("\n")} label="Copy" className={btnGhost} />
                <label className={`${btn} cursor-pointer`}>
                  {busy === l ? "Saving…" : p.file ? "Replace mp3" : "Upload mp3"}
                  <input type="file" accept="audio/*" className="hidden" disabled={!!busy} onChange={(e) => e.target.files?.[0] && upload(l, e.target.files[0])} />
                </label>
                {canGen && <button className={btnPrimary} disabled={!!busy} onClick={() => generate(l)}>{busy === l ? "Generating…" : "Generate"}</button>}
              </span>
            </div>
            <div dir="auto" className="grid gap-0.5 text-[13.5px] text-fg">
              {p.lines.map((x, i) => <p key={i}>{x}</p>)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Change a made video's length/pace: sent as an edit request the agent applies (new word budget, re-timed film, new voices).
function FormatChange({ v, onSend, busy }: { v: Video; onSend: (text: string) => void; busy: boolean }) {
  const cur = { length: v.length ?? "standard", pace: v.pace ?? "balanced" } as { length: Length; pace: Pace };
  const [f, setF] = useState(cur);
  const changed = f.length !== cur.length || f.pace !== cur.pace;
  return (
    <div className="grid gap-2.5 rounded-xl border border-line bg-panel p-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-[13.5px] font-medium text-fg">Format</span>
        <span className="text-[12.5px] text-faint">now {formatLabel(v.length, v.pace) ?? "15-30 s · Balanced"}</span>
      </div>
      <FormatPicker length={f.length} pace={f.pace} onChange={setF} />
      {changed && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] text-dim">Scripts and films get rebuilt for it; voices need re-recording.</span>
          <button
            className={`${btnPrimary} ml-auto`}
            disabled={busy}
            onClick={() =>
              onSend(
                `Change this video's format to ${f.length} (${LENGTHS[f.length].range}) at a ${f.pace} pace (${PACES[f.pace].hint}). Set length=${f.length} and pace=${f.pace} on the row, rewrite every language's script to the new word budget, rebuild each film's shot timing and holds for it, and ask for new voices.`,
              )
            }
          >
            Rebuild as {LENGTHS[f.length].label.toLowerCase()}, {PACES[f.pace].label.toLowerCase()}
          </button>
        </div>
      )}
    </div>
  );
}

function ChangesTab({ d, l, onMsg, reload }: { d: Detail; l: Lang; onMsg: (m: string) => void; reload: () => void }) {
  const [text, setText] = useState("");
  const [scope, setScope] = useState<(typeof SCOPES)[number]["key"]>("any");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = d.video.status === "posted";
  const send = async (override?: string) => {
    const body = override ?? text;
    if (!body.trim()) return;
    setBusy(true);
    try {
      const r = await api<{ run: { started: boolean; reason: string } | null }>(`/video/${d.video.id}/requests`, {
        method: "POST",
        json: override ? { text: body, scope: "any", lang: null } : { text: body, scope, lang: all ? null : l },
      });
      if (!override) setText("");
      onMsg(r.run?.started ? "Sent. The agent is on it now." : "Sent. The agent picks it up when the current run ends.");
    } catch (e) {
      onMsg((e as Error).message);
    } finally {
      setBusy(false);
      reload();
    }
  };
  const cancel = (id: number) => api(`/video/${d.video.id}/requests/${id}`, { method: "DELETE" }).finally(reload);
  return (
    <div className="grid gap-5">
      {!locked && <FormatChange v={d.video} busy={busy} onSend={(t) => send(t)} />}
      {locked ? (
        <p className="text-[13px] text-faint">This video is posted. Make a new one instead of editing it.</p>
      ) : (
        <div className="grid gap-3 rounded-xl border border-line bg-panel/50 p-4">
          <label className="text-[13.5px] font-medium text-fg" htmlFor="req">Ask the agent for changes</label>
          <textarea
            id="req"
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && send()}
            placeholder="What should change? Be specific: which scene, what is wrong, what you want instead."
            className="w-full resize-y rounded-lg border border-line bg-panel px-3 py-2.5 text-[14px] leading-relaxed text-fg placeholder:text-faint focus:border-dim focus:outline-none"
          />
          <div className="flex flex-wrap gap-1.5">
            {SUGGEST.map((x) => (
              <button key={x} onClick={() => setText(x)} className="rounded-full border border-line px-2.5 py-1 text-[12px] text-dim hover:border-dim hover:text-fg">{x}</button>
            ))}
          </div>
          <div className="grid gap-1.5">
            <div className="inline-flex w-fit rounded-lg bg-ink p-0.5 ring-1 ring-line">
              {SCOPES.map((x) => (
                <button key={x.key} onClick={() => setScope(x.key)} className={`rounded-md px-3 py-1 text-[12.5px] font-medium ${scope === x.key ? "bg-raise text-fg" : "text-dim hover:text-fg"}`}>{x.label}</button>
              ))}
            </div>
            <p className="text-[12px] text-faint">{SCOPES.find((x) => x.key === scope)!.hint}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {d.video.langs.length > 1 && (
              <label className="flex items-center gap-2 text-[13px] text-dim">
                <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="size-4 accent-[#a69aff]" />
                All languages (otherwise {LANG_NAME[l]} only)
              </label>
            )}
            <button className={`${btnPrimary} ml-auto`} disabled={busy || !text.trim()} onClick={() => send()}>{busy ? "Sending…" : "Send to agent"}</button>
          </div>
        </div>
      )}

      {d.requests.length > 0 && (
        <div className="grid gap-2">
          <h3 className="text-[12.5px] font-medium text-dim">History</h3>
          {d.requests.map((r) => (
            <div key={r.id} className="grid gap-1.5 rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <span className={`rounded-full px-2 py-0.5 font-medium ${r.status === "done" ? "bg-go/15 text-go" : r.status === "rejected" ? "bg-warn/15 text-warn" : r.status === "waiting_voice" ? "bg-hot/15 text-hot" : "bg-info/15 text-info"}`}>
                  {r.status === "pending" ? (d.running ? "Working…" : "Queued") : r.status === "done" ? "Done" : r.status === "waiting_voice" ? "Needs the new part's voice" : "Not done"}
                </span>
                <span className="text-faint">{r.lang ? LANG_NAME[r.lang] : "All languages"} · {r.scope === "extend" ? `New section · ${r.voiceMode === "full" ? "full re-record" : "part voice"}` : SCOPES.find((x) => x.key === r.scope)?.label ?? r.scope} · {new Date(r.createdAt).toLocaleString()}</span>
                {r.status === "pending" && !d.running && <button className="ml-auto text-faint hover:text-warn" onClick={() => cancel(r.id)}>Cancel</button>}
              </div>
              <p className="whitespace-pre-wrap text-[13.5px] text-fg">{r.text}</p>
              {r.note && <p className={`text-[13px] ${r.status === "rejected" ? "text-warn" : "text-dim"}`}>↳ {r.note}</p>}
              {r.parts && r.status === "waiting_voice" && <PartVoices v={d.video} r={r} onMsg={onMsg} reload={reload} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Hand edits from any device: download the film source, edit film.html, upload it back, re-render.
function HandEdit({ id, l, canRender, busy, render, onMsg, reload }: { id: string; l: Lang; canRender: boolean; busy: boolean; render: (l: Lang) => void; onMsg: (m: string) => void; reload: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const upload = async (file: File | undefined) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/video/${id}/film/${l}`, { method: "POST", body: fd });
    const b = await res.json().catch(() => ({}));
    onMsg(res.ok ? `${LANG_NAME[l]} film.html replaced. Preview reloaded; re-render to update the mp4.` : (b.error ?? `HTTP ${res.status}`));
    if (res.ok) location.reload();
    else reload();
  };
  return (
    <details className="w-full max-w-[420px] rounded-xl border border-line px-3 py-2 text-[12.5px]">
      <summary className="cursor-pointer text-dim hover:text-fg">Edit by hand</summary>
      <div className="mt-2 grid gap-2.5 text-dim">
        <ol className="grid list-decimal gap-1 pl-4">
          <li>Download the film source and edit <span className="font-mono text-fg">film.html</span>.</li>
          <li>Upload it back. The preview updates and the old one is kept as <span className="font-mono">film.prev.html</span>.</li>
          <li>Re-render. The studio only re-times it to the voice and keeps your edits.</li>
        </ol>
        <div className="flex flex-wrap gap-1.5">
          <a className={btn} href={`/api/video/${id}/film-source/${l}`}>Download source .zip</a>
          <button className={btn} onClick={() => input.current?.click()}>Upload film.html</button>
          <button className={btn} disabled={busy || !canRender} onClick={() => render(l)} title={canRender ? "" : "Needs the voice first"}>Re-render {LANG_NAME[l]}</button>
          <input ref={input} type="file" accept=".html,text/html" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
        </div>
      </div>
    </details>
  );
}

function ScriptTab({ d, l }: { d: Detail; l: Lang }) {
  const s = d.parsed?.langs[l];
  if (!s) return <p className="text-[13px] text-faint">No script for {LANG_NAME[l]}.</p>;
  const rows = Math.max(s.lines.length, s.onscreen.length);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2 text-[12px] text-faint">
        {s.words != null && <span className="rounded-md bg-raise px-2 py-0.5">{s.words} words</span>}
        {s.seconds != null && <span className="rounded-md bg-raise px-2 py-0.5">~{s.seconds}s estimated</span>}
        <span className="rounded-md bg-raise px-2 py-0.5">{rows} scenes</span>
      </div>
      <ol className="grid gap-2">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-2 rounded-xl border border-line p-3">
            <span className="grid size-6 place-items-center rounded-full bg-raise text-[11.5px] text-dim tnum">{i + 1}</span>
            <div className="grid gap-1.5">
              {s.lines[i] && <p dir="auto" className="text-[14px] leading-relaxed text-fg">{s.lines[i]}</p>}
              {s.gloss[i] && <p className="text-[12.5px] italic text-dim">{s.gloss[i]!.gloss}</p>}
              {s.onscreen[i] && (
                <p dir="auto" className="w-fit rounded-md bg-info/10 px-2 py-0.5 text-[12.5px] text-info">
                  <span className="mr-1.5 text-[10.5px] uppercase tracking-wide text-info/70">on screen</span>
                  {s.onscreen[i]}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function PostTab({ d, l }: { d: Detail; l: Lang }) {
  const s = d.parsed?.langs[l];
  if (!s || (!s.posts.length && !s.hashtags.length)) return <p className="text-[13px] text-faint">No captions for {LANG_NAME[l]} in the scripts file.</p>;
  const tags = s.hashtags.join(" ");
  return (
    <div className="grid gap-3">
      {d.video.ready_dir && (
        <div className="rounded-xl border border-go/30 bg-go/10 p-3 text-[12.5px] text-go">
          Ready folder: <span className="select-all break-all">{d.video.ready_dir}</span>
        </div>
      )}
      {s.hashtags.length > 0 && (
        <div className="grid gap-2 rounded-xl border border-line p-3">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-dim">Hashtags</span>
            <CopyButton text={tags} className={btnGhost} />
          </div>
          <div dir="auto" className="flex flex-wrap gap-1.5">
            {s.hashtags.map((t) => (
              <span key={t} className="rounded-md bg-raise px-2 py-0.5 text-[12.5px] text-fg">{t}</span>
            ))}
          </div>
        </div>
      )}
      {s.posts.map((p) => {
        const full = [p.caption, p.url, tags].filter(Boolean).join("\n\n");
        return (
          <div key={p.platform} className="grid gap-2 rounded-xl border border-line p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-medium text-fg">{PLATFORM[p.platform] ?? p.platform}</span>
              <div className="flex gap-1">
                {p.url && <CopyButton text={p.url} label="Copy link" className={btnGhost} />}
                <CopyButton text={full} label="Copy all" className={btn} />
              </div>
            </div>
            <p dir="auto" className="text-[13.5px] leading-relaxed text-fg/90">{p.caption}</p>
            {p.url && <p className="truncate text-[12px] text-faint" title={p.url}>{p.url}</p>}
          </div>
        );
      })}
    </div>
  );
}

// What is going on with this video and what to do next, in plain words.
function nextStep(v: Video, o: { missing: Lang[]; allVoices: boolean; canGenerate: boolean; running: boolean }) {
  const names = o.missing.map((x) => LANG_NAME[x]).join(", ");
  switch (v.status) {
    case "idea":
      return { tone: "faint", title: "Idea, not written yet", text: o.running ? "The agent is working on it now." : "The agent writes the script and builds the film on one of its next runs. Nothing to do yet." };
    case "scripted":
      return { tone: "faint", title: "Script written, film in progress", text: "The agent is building the film. You'll be asked for voices when it's done." };
    case "waiting_voice":
      return o.allVoices
        ? { tone: "hot", title: "All voices are in", text: "Render the final videos now, or edit the film first." }
        : { tone: "hot", title: `Voice needed: ${names}`, text: o.canGenerate ? "Generate it with ElevenLabs, or record it yourself and drop the mp3 in the Voice tab." : "Record it (the Voice tab has the script to copy) and drop the mp3 in the Voice tab." };
    case "rendering":
      return { tone: "info", title: "Rendering the final videos", text: "About 2 minutes per language. They show up here when done." };
    case "ready_to_post":
      return { tone: "go", title: "Ready to post", text: "Download the videos and captions from the Post kit, post them, then mark the video as posted." };
    case "posted":
      return { tone: "go", title: "Posted", text: "Nothing left to do. Make a new video for changes." };
    case "failed":
      return { tone: "warn", title: "Something went wrong", text: v.fail_reason ?? "The last step failed. Retry, or ask for changes." };
    case "archived":
      return { tone: "faint", title: "Archived", text: "Out of the queue. Unarchive to work on it again." };
    default:
      return { tone: "faint", title: v.status, text: "" };
  }
}
const TONE: Record<string, { bar: string; dot: string }> = {
  faint: { bar: "bg-line", dot: "bg-faint" },
  hot: { bar: "bg-hot", dot: "bg-hot" },
  info: { bar: "bg-info", dot: "bg-info" },
  go: { bar: "bg-go", dot: "bg-go" },
  warn: { bar: "bg-warn", dot: "bg-warn" },
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-1 px-4 py-3">
      <span className="text-[11.5px] font-medium text-faint">{label}</span>
      <span className="min-w-0 text-[13.5px] text-fg">{children}</span>
    </div>
  );
}

const PENCIL = <path d="M13.5 3.5 16.5 6.5 7 16H4v-3zM11.5 5.5l3 3" />;

export default function VideoDetail({ id, initialLang }: { id: string; initialLang?: string }) {
  const { data, error, reload } = usePoll<Detail>(`/video/${id}`, 15000);
  const [, go] = useLocation();
  const [lang, setLang] = useState<Lang | null>((initialLang as Lang) ?? null);
  const [tab, setTab] = useState<Tab | null>(null);
  const [view, setView] = useState<"film" | "mp4">("mp4");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [bust] = useState(() => Date.now()); // fresh film after an edit
  const [height, setHeight] = useState(() => Math.min(680, Math.max(420, window.innerHeight - 300)));
  const eleven = useEleven();
  const languages = useLanguages();
  // poll faster while a render is queued or running
  const active = !!data && Object.values(data.langs).some((x) => x.job?.state === "queued" || x.job?.state === "running");
  useEffect(() => {
    if (!active) return;
    const t = setInterval(reload, 3000);
    return () => clearInterval(t);
  }, [active, reload]);
  useEffect(() => {
    const on = () => setHeight(Math.min(680, Math.max(420, window.innerHeight - 300)));
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 5000);
    return () => clearTimeout(t);
  }, [msg]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    addEventListener("click", close);
    return () => removeEventListener("click", close);
  }, [menu]);
  // Shift+J / Shift+K: older / newer video
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !e.shiftKey) return;
      if (e.key === "J" && data?.older) go(`/video/${data.older}`);
      if (e.key === "K" && data?.newer) go(`/video/${data.newer}`);
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [data?.older, data?.newer]);

  if (!data) return <div className="py-10 text-faint">{error ?? "Loading…"}</div>;
  const v = data.video;
  const l: Lang = lang && v.langs.includes(lang) ? lang : v.langs[0]!;
  const info = data.langs[l];
  const base = `/api/video/${v.id}/film/${l}/`;
  const dim = ASPECTS[v.aspect ?? "9:16"];
  // display height: vertical films use the window height, wide ones are capped by the column width
  const shown = Math.round(Math.min(height, (Math.min(640, window.innerWidth - 48) * dim.h) / dim.w));
  const pending = data.requests.filter((r) => r.status === "pending").length;
  const t: Tab = tab ?? (pending ? "changes" : v.status === "ready_to_post" || v.status === "posted" ? "post" : "voice");
  const hook = v.hooks?.[l] || v.hook_en;
  const showMp4 = !!info.mp4 && view === "mp4";

  const allVoices = v.langs.every((x) => data.langs[x].voice);
  const missing = v.langs.filter((x) => !data.langs[x].voice);
  const canGenerate = !!eleven?.configured && missing.every((x) => languages.find((y) => y.code === x)?.voiceId);
  const generateMissing = async () => {
    setBusy(true);
    const done: string[] = [];
    try {
      for (const x of missing) {
        setMsg(`Generating ${LANG_NAME[x]}… (${done.length + 1}/${missing.length})`);
        const r = await generateVoice(v.id, x);
        done.push(LANG_NAME[x]);
        if (r.run?.started) setMsg(`Generated ${done.join(", ")}. All voices in: render queued.`);
        else setMsg(`Generated ${done.join(", ")}.`);
      }
    } catch (e) {
      setMsg(`${done.length ? `Generated ${done.join(", ")}. ` : ""}${(e as Error).message}`);
    } finally {
      setBusy(false);
      reload();
    }
  };
  const render = async (only: Lang | null) => {
    setBusy(true);
    try {
      await api(`/video/${v.id}/render`, { method: "POST", json: { lang: only } });
      setMsg(`${only ? LANG_NAME[only] : "Every language"} queued for render (about 2 minutes each). The final mp4 shows here when done.`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
      reload();
    }
  };
  const act = async (path: string, ok: string) => {
    setBusy(true);
    try {
      await api(`/video/${v.id}/${path}`, { method: "POST" });
      setMsg(ok);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
      reload();
    }
  };

  const step = nextStep(v, { missing, allVoices, canGenerate, running: data.running });
  const tone = TONE[step.tone] ?? TONE.faint!;
  // the one thing to do now
  const primary =
    v.status === "waiting_voice" && !allVoices && canGenerate ? { label: missing.length > 1 ? "Generate missing voices" : `Generate ${LANG_NAME[missing[0]!]} voice`, run: generateMissing }
    : v.status === "waiting_voice" && !allVoices ? { label: "Open the Voice tab", run: () => setTab("voice") }
    : v.status === "waiting_voice" && allVoices ? { label: "Render now", run: () => render(null) }
    : v.status === "ready_to_post" ? { label: "Mark as posted", run: () => act("posted", "Marked as posted") }
    : v.status === "failed" ? { label: "Retry", run: () => act("retry", "Sent back for another try") }
    : v.status === "archived" ? { label: "Unarchive", run: () => act("unarchive", "Back in the queue") }
    : null;
  const items = [
    ["rendering", "ready_to_post", "failed"].includes(v.status) && allVoices && { label: "Re-render all languages", run: () => render(null) },
    (info.mp4 || v.ready_dir) && { label: "Download all languages .zip", href: `/api/video/${v.id}/package.zip` },
    data.scripts && { label: "Open scripts .md", href: `/api/video/${v.id}/scripts`, blank: true },
    !["failed", "posted", "archived"].includes(v.status) && { label: "Skip this video", danger: true, run: () => confirm("Skip this video? It moves to Failed.") && act("skip", "Skipped") },
    !["posted", "rendering", "archived"].includes(v.status) && { label: "Archive", danger: true, run: () => act("archive", "Archived") },
  ].filter(Boolean) as { label: string; run?: () => unknown; href?: string; blank?: boolean; danger?: boolean }[];
  const canEdit = !!info.film && !!info.seconds && v.status !== "posted";

  return (
    <div className="grid gap-6 pb-12">
      <nav className="flex items-center gap-2 text-[13px]">
        <Link href={data.project ? `/video/p/${data.project.id}` : "/video"} className="inline-flex items-center gap-1.5 text-dim hover:text-fg">
          <span aria-hidden>←</span>
          {data.project ? <><ProjectDot accent={data.project.accent} className="size-2" />{data.project.name}</> : "All videos"}
        </Link>
        <div className="ml-auto flex gap-1">
          <button className={btnGhost} disabled={!data.newer} onClick={() => data.newer && go(`/video/${data.newer}`)} title="Newer video (⇧K)">‹ Newer</button>
          <button className={btnGhost} disabled={!data.older} onClick={() => data.older && go(`/video/${data.older}`)} title="Older video (⇧J)">Older ›</button>
        </div>
      </nav>

      <header className="grid gap-4">
        <div className="flex flex-wrap items-start gap-3">
          <h1 dir="auto" className="mr-auto min-w-0 max-w-3xl text-[26px] font-semibold leading-tight tracking-tight text-fg">{hook}</h1>
          <div className="flex items-center gap-1.5">
            {canEdit && (
              <Link href={`/video/${v.id}/edit/${l}`} className={btn}>
                <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>{PENCIL}</svg>
                Edit video
              </Link>
            )}
            {items.length > 0 && (
              <div className="relative">
                <button className={btn} onClick={(e) => { e.stopPropagation(); setMenu(!menu); }} aria-label="More actions" aria-expanded={menu}>
                  <svg viewBox="0 0 20 20" className="size-4" fill="currentColor" aria-hidden><circle cx="4.5" cy="10" r="1.5" /><circle cx="10" cy="10" r="1.5" /><circle cx="15.5" cy="10" r="1.5" /></svg>
                </button>
                {menu && (
                  <div className="absolute right-0 top-10 z-30 grid w-60 gap-px rounded-xl border border-line bg-panel p-1 shadow-[0_8px_30px_-8px_rgb(0_0_0/0.25)]" onClick={(e) => e.stopPropagation()}>
                    {items.map((it) =>
                      it.href ? (
                        <a key={it.label} href={it.href} target={it.blank ? "_blank" : undefined} rel="noreferrer" onClick={() => setMenu(false)} className="rounded-md px-3 py-1.5 text-[13px] text-fg hover:bg-raise">{it.label}</a>
                      ) : (
                        <button key={it.label} disabled={busy} onClick={() => { setMenu(false); it.run?.(); }} className={`rounded-md px-3 py-1.5 text-left text-[13px] hover:bg-raise disabled:opacity-40 ${it.danger ? "text-warn" : "text-fg"}`}>{it.label}</button>
                      ),
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* status: where it is and what to do */}
        <div className="relative grid gap-4 overflow-hidden rounded-xl border border-line bg-panel p-4 pl-5">
          <span className={`absolute inset-y-0 left-0 w-1 ${tone.bar}`} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div className="mr-auto grid min-w-0 gap-1">
              <div className="flex items-center gap-2">
                <StatusChip status={v.status} />
                {data.running && <span className="inline-flex items-center gap-1.5 text-[12.5px] text-info"><span className="size-1.5 animate-pulse rounded-full bg-info" />Agent working</span>}
              </div>
              <h2 className="text-[16px] font-semibold text-fg">{step.title}</h2>
              <p className="max-w-2xl text-[13.5px] text-dim">{step.text}</p>
            </div>
            {primary && <button className={btnPrimary} disabled={busy} onClick={primary.run}>{primary.label}</button>}
          </div>
          <RenderState v={v} langs={data.langs} />
          <Stepper v={v} />
        </div>

        {/* facts */}
        <dl className="grid grid-cols-2 rounded-xl border border-line bg-panel py-1 sm:grid-cols-3 lg:grid-cols-6">
          <Fact label="Languages">
            <span className="flex flex-wrap gap-1.5">
              {v.langs.map((x) => (
                <span key={x} className="inline-flex items-center gap-1" title={data.langs[x].voice ? `${LANG_NAME[x]}: voice in` : `${LANG_NAME[x]}: no voice yet`}>
                  <span className={`size-1.5 rounded-full ${data.langs[x].voice ? "bg-go" : "bg-hot"}`} />
                  {LABEL[x]}
                </span>
              ))}
            </span>
          </Fact>
          <Fact label="Length · pace">{formatLabel(v.length, v.pace) ?? "15-30 s · Balanced"}</Fact>
          <Fact label="Shape"><Shapes d={data} onMsg={setMsg} reload={reload} /></Fact>
          <Fact label="Planned for">{dayLabel(v.day)}</Fact>
          <Fact label="Kind"><span className="flex items-center gap-1.5"><ModeDot mode={v.mode} /><span className="truncate">{MODE[v.mode]?.label ?? v.mode} · {PILLAR[v.pillar] ?? `Pillar ${v.pillar}`}</span></span></Fact>
          <Fact label="Feature"><span className="block truncate" title={[v.feature, v.business_type].filter(Boolean).join(" · ")}>{v.feature}{v.business_type ? <span className="text-dim"> · {v.business_type}</span> : null}</span></Fact>
        </dl>
        {msg && <div role="status" className="rounded-xl border border-line bg-panel px-4 py-2.5 text-[13px] text-fg">{msg}</div>}
      </header>

      {v.langs.length > 1 && (
        <div className="inline-flex w-fit rounded-xl bg-panel p-1 ring-1 ring-line">
          {v.langs.map((x) => (
            <button
              key={x}
              onClick={() => setLang(x)}
              className={`flex items-center gap-2 rounded-lg px-4 py-1.5 text-[13.5px] font-medium transition-colors ${x === l ? "bg-raise text-fg shadow-sm" : "text-dim hover:text-fg"}`}
            >
              {LANG_NAME[x]}
              <span className={`size-1.5 rounded-full ${data.langs[x].voice ? "bg-go" : "bg-hot"}`} title={data.langs[x].voice ? "voice in" : "no voice yet"} />
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[auto_minmax(0,1fr)]">
        <div className="grid content-start justify-items-center gap-3 lg:justify-items-start">
          {info.mp4 && (
            <div className="inline-flex rounded-lg bg-panel p-0.5 ring-1 ring-line">
              {(["mp4", "film"] as const).map((x) => (
                <button key={x} onClick={() => setView(x)} className={`rounded-md px-3 py-1 text-[12.5px] font-medium ${view === x ? "bg-raise text-fg" : "text-dim"}`}>
                  {x === "mp4" ? "Final video" : "Design preview"}
                </button>
              ))}
            </div>
          )}
          {showMp4 ? (
            <video key={info.mp4} controls playsInline src={base + info.mp4} className="rounded-2xl bg-black" style={{ height: shown, aspectRatio: aspectRatio(v.aspect) }} />
          ) : info.film && info.seconds ? (
            <Player
              key={`${v.id}-${l}`}
              src={`${base}film.html?r=${bust}`}
              seconds={info.seconds}
              height={shown}
              filmW={dim.w}
              filmH={dim.h}
              voiceSrc={info.filmVoice ? `${base}assets/vo.mp3?r=${bust}` : info.voice ? `/api/video/${v.id}/voice/${l}?t=${v.updated_at}` : null}
            />
          ) : (
            <div className="grid place-items-center rounded-2xl border border-dashed border-line px-6 text-center text-[13px] text-faint" style={{ height: shown, width: (shown * dim.w) / dim.h }}>
              {info.film ? "Film length unknown (no T in the film's SPEC)." : "No film yet. The agent builds it on its next run."}
            </div>
          )}
          <p className="text-center text-[11.5px] text-faint lg:text-left">
            {showMp4 ? "Final render with voice and music." : "Silent design preview. Space play · ← → seek · f fullscreen" + (info.voice ? " · m voice" : "")}
          </p>
          {canEdit && (
            <Link href={`/video/${v.id}/edit/${l}`} className={`${btn} w-full max-w-[420px]`}>
              <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>{PENCIL}</svg>
              Edit timing, sounds and music
            </Link>
          )}
          {info.mp4 && (
            <div className="flex w-full max-w-[420px] flex-wrap gap-1.5">
              <a className={btnPrimary} href={`/api/video/${v.id}/download/${l}/mp4`}>Download {LABEL[l]} mp4</a>
              <a className={btn} href={`/api/video/${v.id}/download/${l}/srt`}>Subtitles .srt</a>
            </div>
          )}
          {info.film && <HandEdit id={v.id} l={l} canRender={!!info.voice && v.status !== "posted"} busy={busy} render={render} onMsg={setMsg} reload={reload} />}
        </div>

        <div className="grid min-w-0 content-start gap-4">
          <div className="flex gap-1 border-b border-line">
            {TABS.map((x) => (
              <button
                key={x.key}
                onClick={() => setTab(x.key)}
                className={`-mb-px border-b-2 px-3 py-2 text-[13.5px] transition-colors ${t === x.key ? "border-fg font-medium text-fg" : "border-transparent text-dim hover:text-fg"}`}
              >
                {x.label}
                {x.key === "changes" && pending > 0 && <span className="ml-1.5 rounded-full bg-info/20 px-1.5 text-[11px] text-info tnum">{pending}</span>}
              </button>
            ))}
            {data.parsed?.langs[l] && t !== "voice" && t !== "changes" && (
              <span className="ml-auto self-center"><CopyButton text={forEleven(data.parsed.langs[l]!)} label={`Copy ${LABEL[l]} script`} className={btnGhost} /></span>
            )}
          </div>
          {t === "changes" && <ChangesTab d={data} l={l} onMsg={setMsg} reload={reload} />}
          {!data.parsed && t !== "changes" && <p className="text-[13px] text-faint">No scripts file yet.</p>}
          {data.parsed && t === "voice" && <VoiceTab d={data} l={l} onMsg={setMsg} reload={reload} />}
          {data.parsed && t === "script" && <ScriptTab d={data} l={l} />}
          {data.parsed && t === "post" && <PostTab d={data} l={l} />}
        </div>
      </div>
    </div>
  );
}
