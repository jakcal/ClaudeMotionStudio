import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { btn, btnGhost, btnPrimary } from "../video/shared";
import { playSound, stopSound, useSounds, Wave, type Sound } from "../video/library";
import { OnlineFinder } from "../video/OnlineFinder";

const field = "rounded-md border border-line bg-panel px-2 py-1 text-[13px] text-fg placeholder:text-faint focus:border-dim focus:outline-none";

function Row({ s, playing, onPlay, onSaved, onMsg }: { s: Sound; playing: boolean; onPlay: () => void; onSaved: () => void; onMsg: (m: string) => void }) {
  const [edit, setEdit] = useState(false);
  const init = () => ({ name: s.name, tags: s.tags, peak: s.peak.toString(), gain: s.gain.toString() });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [s]);
  const put = async (patch: Record<string, unknown>) => {
    try {
      await api(`/video/sfx/${s.id}`, { method: "PUT", json: patch });
      onSaved();
      return true;
    } catch (e) {
      onMsg((e as Error).message);
      return false;
    }
  };
  // click the waveform (edit mode) to move the peak there
  const pickPeak = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!edit) return;
    const r = e.currentTarget.getBoundingClientRect();
    setF({ ...f, peak: (Math.round(((e.clientX - r.left) / r.width) * s.duration * 1000) / 1000).toString() });
  };
  return (
    <div className={`grid gap-2 px-4 py-3 ${s.enabled ? "" : "opacity-55"}`}>
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={onPlay}
          className={`grid size-9 shrink-0 place-items-center rounded-full ${playing ? "bg-fg text-white" : "bg-raise text-fg hover:bg-line"}`}
          aria-label={playing ? `Stop ${s.name}` : `Play ${s.name}`}
        >
          {playing ? <span className="size-2.5 rounded-sm bg-white" /> : <svg viewBox="0 0 20 20" className="ml-0.5 size-4" fill="currentColor" aria-hidden><path d="M6 4.5v11l9-5.5z" /></svg>}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium text-fg">{s.name}</span>
            <code className="text-[11.5px] text-faint">{s.cue}</code>
            <span className="text-[12px] text-faint tnum">{s.duration.toFixed(2)}s · hit at {s.peak.toFixed(2)}s · gain {s.gain}</span>
          </div>
          <div className="flex flex-wrap gap-1 pt-1">
            {s.tags.split(",").map((m) => m.trim()).filter(Boolean).map((m) => (
              <span key={m} className="rounded bg-raise px-1.5 text-[11.5px] text-dim">{m}</span>
            ))}
            {s.films > 0 && <span className="text-[11.5px] text-faint" title={s.usedIn.join(", ")}>· in {s.films} film{s.films > 1 ? "s" : ""}</span>}
          </div>
        </div>
        <div className={`hidden h-8 w-40 shrink-0 text-faint sm:block ${edit ? "cursor-crosshair" : ""}`} onClick={pickPeak} title={edit ? "Click to set where the hit is" : "Red line: the hit, placed on the cue time"}>
          <Wave peaks={s.wave} peak={edit ? Number(f.peak) || 0 : s.peak} duration={s.duration} className="size-full" />
        </div>
        <label className="flex items-center gap-1.5 text-[12.5px] text-dim" title="Off = the agent won't use it">
          <input type="checkbox" checked={s.enabled} onChange={(e) => put({ enabled: e.target.checked })} className="accent-[var(--color-fg)]" />
          Agent can use
        </label>
        <button className={btnGhost} onClick={() => setEdit(!edit)}>{edit ? "Close" : "Edit"}</button>
      </div>
      {edit && (
        <div className="flex flex-wrap items-end gap-2 pl-12">
          <label className="grid gap-1 text-[11.5px] text-faint">Name<input className={`${field} w-44`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="grid gap-1 text-[11.5px] text-faint">Tags<input className={`${field} w-64`} value={f.tags} placeholder="ui, tap, click" onChange={(e) => setF({ ...f, tags: e.target.value })} /></label>
          <label className="grid gap-1 text-[11.5px] text-faint" title="Where the hit is, in seconds into the file. Click the waveform to set it.">Hit at (s)<input className={`${field} w-20`} inputMode="decimal" value={f.peak} onChange={(e) => setF({ ...f, peak: e.target.value })} /></label>
          <label className="grid gap-1 text-[11.5px] text-faint" title="Volume the agent and the timeline start from (0-1.5)">Default gain<input className={`${field} w-20`} inputMode="decimal" value={f.gain} onChange={(e) => setF({ ...f, gain: e.target.value })} /></label>
          <button className={btnPrimary} onClick={() => put({ name: f.name.trim(), tags: f.tags.trim(), peak: Number(f.peak) || 0, gain: Number(f.gain) || s.gain }).then((ok) => ok && setEdit(false))}>Save</button>
          <button
            className={`${btnGhost} text-warn`}
            onClick={async () => {
              if (!confirm(`Delete ${s.name} from the library?`)) return;
              try {
                await api(`/video/sfx/${s.id}`, { method: "DELETE" });
                onSaved();
              } catch (e) {
                onMsg((e as Error).message);
              }
            }}
          >
            Delete
          </button>
          {s.source && <span className="basis-full text-[11.5px] text-faint">{s.source}</span>}
        </div>
      )}
    </div>
  );
}

export default function VideoSfx() {
  const [refresh, setRefresh] = useState(0);
  const sounds = useSounds(refresh);
  const [msg, setMsg] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [up, setUp] = useState({ name: "", tags: "", peak: "", source: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(0);
  const load = () => setRefresh((n) => n + 1);
  useEffect(() => {
    api<{ seedMissing: number }>("/video/sfx").then((r) => setMissing(r.seedMissing)).catch(() => {});
  }, [refresh]);

  const shown = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return (sounds ?? []).filter((s) => !ql || `${s.id} ${s.name} ${s.tags}`.toLowerCase().includes(ql));
  }, [sounds, q]);

  const play = (s: Sound) => {
    if (playing === s.id) {
      stopSound();
      return setPlaying(null);
    }
    setPlaying(s.id);
    playSound(s.id, () => setPlaying(null));
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      for (const [k, v] of Object.entries(up)) if (v) fd.append(k, v);
      const res = await fetch("/api/video/sfx", { method: "POST", body: fd });
      const s = await res.json();
      if (!res.ok) throw new Error(s.error ?? `HTTP ${res.status}`);
      setMsg(`Added ${s.name} as sfx:${s.id}. Hit measured at ${s.peak}s: play it and move it if it's off.`);
      setFile(null);
      setUp({ name: "", tags: "", peak: "", source: "" });
      load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const seed = async () => {
    setBusy(true);
    try {
      const r = await api<{ added: number; failed: string[] }>("/video/sfx/seed", { method: "POST" });
      setMsg(`Downloaded ${r.added} sound${r.added === 1 ? "" : "s"}${r.failed.length ? `; failed: ${r.failed.join(", ")}` : ""}.`);
      load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 pb-24">
      <header className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px] font-semibold leading-tight text-fg">Sounds</h1>
          <p className="mt-0.5 text-[13.5px] text-dim">Recorded sound effects for taps, typing, toasts, reveals and drops. Each is placed so its hit lands on the cue: films use them as <code className="text-[12.5px]">["sfx:click", t, gain]</code>.</p>
        </div>
        <input className={`${field} w-56`} placeholder="Search: click, whoosh, ui…" value={q} onChange={(e) => setQ(e.target.value)} />
      </header>

      {msg && <div className="rounded-lg border border-line bg-panel px-3 py-2 text-[13px] text-fg">{msg}</div>}
      {missing > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2 text-[13px] text-dim">
          {missing} starter sound{missing > 1 ? "s are" : " is"} not downloaded yet (Mixkit, free licence).
          <button className={btn} disabled={busy} onClick={seed}>{busy ? "Downloading…" : "Download them"}</button>
        </div>
      )}

      <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-[var(--shadow-card)]">
        <div className="divide-y divide-line">
          {shown.map((s) => <Row key={s.id} s={s} playing={playing === s.id} onPlay={() => play(s)} onSaved={load} onMsg={setMsg} />)}
          {sounds && !shown.length && <p className="px-4 py-6 text-[13px] text-faint">{q ? "No sound matches." : "No sounds yet. Add one below."}</p>}
          {!sounds && <div className="h-40 animate-pulse" />}
        </div>
      </section>

      <OnlineFinder kind="sfx" onAdded={load} onMsg={setMsg} />

      <section className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-[var(--shadow-card)]">
        <h2 className="text-[14px] font-semibold text-fg">Add a sound</h2>
        <p className="text-[12.5px] text-dim">
          Short effects (under 12 s) you have the rights to. Free: <a className="text-info hover:underline" href="https://mixkit.co/free-sound-effects/" target="_blank" rel="noreferrer">Mixkit sound effects</a> (free licence). Leave "hit at" empty to measure it (the loudest moment).
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className={`${btn} cursor-pointer`}>
            {file ? file.name : "Choose audio…"}
            <input type="file" accept="audio/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <input className={`${field} w-40`} placeholder="Name" value={up.name} onChange={(e) => setUp({ ...up, name: e.target.value })} />
          <input className={`${field} w-48`} placeholder="Tags: ui, tap" value={up.tags} onChange={(e) => setUp({ ...up, tags: e.target.value })} />
          <input className={`${field} w-24`} placeholder="Hit at (s)" inputMode="decimal" value={up.peak} onChange={(e) => setUp({ ...up, peak: e.target.value })} />
          <input className={`${field} w-56`} placeholder="Source / licence" value={up.source} onChange={(e) => setUp({ ...up, source: e.target.value })} />
          <button className={btnPrimary} disabled={!file || busy} onClick={upload}>{busy ? "Adding…" : "Add"}</button>
        </div>
      </section>
    </div>
  );
}
