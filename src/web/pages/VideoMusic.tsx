import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { btn, btnGhost, btnPrimary } from "../video/shared";
import { OnlineFinder } from "../video/OnlineFinder";

type Track = { id: string; name: string; mood: string; bpm: number | null; drop: number; duration: number; source: string | null; enabled: boolean; videos: number; defaultOf: string[] };

const field = "rounded-md border border-line bg-panel px-2 py-1 text-[13px] text-fg placeholder:text-faint focus:border-dim focus:outline-none";
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function Row({ t, playing, onPlay, onSaved, onMsg }: { t: Track; playing: boolean; onPlay: (from: number) => void; onSaved: () => void; onMsg: (m: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ name: t.name, mood: t.mood, bpm: t.bpm?.toString() ?? "", drop: t.drop.toString() });
  useEffect(() => setF({ name: t.name, mood: t.mood, bpm: t.bpm?.toString() ?? "", drop: t.drop.toString() }), [t]);
  const put = async (patch: Record<string, unknown>) => {
    try {
      await api(`/video/music/${t.id}`, { method: "PUT", json: patch });
      onSaved();
    } catch (e) {
      onMsg((e as Error).message);
    }
  };
  return (
    <div className={`grid gap-2 px-4 py-3 ${t.enabled ? "" : "opacity-55"}`}>
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => onPlay(t.drop)}
          className={`grid size-9 shrink-0 place-items-center rounded-full ${playing ? "bg-fg text-white" : "bg-raise text-fg hover:bg-line"}`}
          aria-label={playing ? `Stop ${t.name}` : `Play ${t.name} from its drop`}
          title={playing ? "Stop" : "Play from 4 s before the drop"}
        >
          {playing ? <span className="size-2.5 rounded-sm bg-white" /> : <svg viewBox="0 0 20 20" className="ml-0.5 size-4" fill="currentColor" aria-hidden><path d="M6 4.5v11l9-5.5z" /></svg>}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium text-fg">{t.name}</span>
            <span className="text-[12px] text-faint tnum">{mmss(t.duration)}{t.bpm ? ` · ${t.bpm} BPM` : ""} · drop {t.drop}s</span>
          </div>
          <div className="flex flex-wrap gap-1 pt-1">
            {t.mood.split(",").map((m) => m.trim()).filter(Boolean).map((m) => (
              <span key={m} className="rounded bg-raise px-1.5 text-[11.5px] text-dim">{m}</span>
            ))}
            {t.videos > 0 && <span className="text-[11.5px] text-faint">· in {t.videos} video{t.videos > 1 ? "s" : ""}</span>}
            {t.defaultOf.length > 0 && <span className="text-[11.5px] text-faint">· default for {t.defaultOf.join(", ")}</span>}
          </div>
        </div>
        <label className="flex items-center gap-1.5 text-[12.5px] text-dim" title="Off = the agent won't pick it">
          <input type="checkbox" checked={t.enabled} onChange={(e) => put({ enabled: e.target.checked })} className="accent-[var(--color-fg)]" />
          Agent can use
        </label>
        <button className={btnGhost} onClick={() => setEdit(!edit)}>{edit ? "Close" : "Edit"}</button>
      </div>
      {edit && (
        <div className="flex flex-wrap items-end gap-2 pl-12">
          <label className="grid gap-1 text-[11.5px] text-faint">Name<input className={`${field} w-48`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="grid gap-1 text-[11.5px] text-faint">Mood tags<input className={`${field} w-64`} value={f.mood} placeholder="calm, piano, premium" onChange={(e) => setF({ ...f, mood: e.target.value })} /></label>
          <label className="grid gap-1 text-[11.5px] text-faint">BPM<input className={`${field} w-20`} inputMode="decimal" value={f.bpm} onChange={(e) => setF({ ...f, bpm: e.target.value })} /></label>
          <label className="grid gap-1 text-[11.5px] text-faint">
            Drop (s)
            <span className="flex gap-1">
              <input className={`${field} w-24`} inputMode="decimal" value={f.drop} onChange={(e) => setF({ ...f, drop: e.target.value })} />
              <button className={btnGhost} onClick={() => onPlay(Number(f.drop) || 0)} title="Hear it">▶</button>
            </span>
          </label>
          <button
            className={btnPrimary}
            onClick={() => put({ name: f.name.trim(), mood: f.mood.trim(), bpm: f.bpm ? Number(f.bpm) : null, drop: Number(f.drop) || 0 }).then(() => setEdit(false))}
          >
            Save
          </button>
          <button
            className={`${btnGhost} text-warn`}
            onClick={async () => {
              if (!confirm(`Delete ${t.name} from the library? Films that already use it keep their copy.`)) return;
              try {
                await api(`/video/music/${t.id}`, { method: "DELETE" });
                onSaved();
              } catch (e) {
                onMsg((e as Error).message);
              }
            }}
          >
            Delete
          </button>
          {t.source && <span className="basis-full text-[11.5px] text-faint">{t.source}</span>}
        </div>
      )}
    </div>
  );
}

export default function VideoMusic() {
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [up, setUp] = useState({ name: "", mood: "", bpm: "", drop: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const load = () => api<Track[]>("/video/music").then(setTracks).catch((e) => setMsg((e as Error).message));
  useEffect(() => {
    load();
    return () => audio.current?.pause();
  }, []);

  const play = (t: Track, from: number) => {
    audio.current?.pause();
    if (playing === t.id && from === t.drop) return setPlaying(null);
    const a = new Audio(`/api/video/music/${t.id}/file`);
    a.currentTime = Math.max(0, from - 4);
    a.play().catch(() => {});
    a.onended = () => setPlaying(null);
    audio.current = a;
    setPlaying(t.id);
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      for (const [k, v] of Object.entries(up)) if (v) fd.append(k, v);
      const res = await fetch("/api/video/music", { method: "POST", body: fd });
      const t = await res.json();
      if (!res.ok) throw new Error(t.error ?? `HTTP ${res.status}`);
      setMsg(`Added ${t.name}. Drop guessed at ${t.drop}s: play it and correct it if it's off.`);
      setFile(null);
      setUp({ name: "", mood: "", bpm: "", drop: "" });
      load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 pb-24">
      <header>
        <h1 className="text-[26px] font-semibold leading-tight text-fg">Music</h1>
        <p className="mt-0.5 text-[13.5px] text-dim">Tracks the agent picks from for each video, by mood and pace. Each needs its drop: the moment the music hits, lined up with the film's key reveal.</p>
      </header>

      {msg && <div className="rounded-lg border border-line bg-panel px-3 py-2 text-[13px] text-fg">{msg}</div>}

      <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-[var(--shadow-card)]">
        <div className="divide-y divide-line">
          {tracks?.map((t) => <Row key={t.id} t={t} playing={playing === t.id} onPlay={(from) => play(t, from)} onSaved={load} onMsg={setMsg} />)}
          {tracks && !tracks.length && <p className="px-4 py-6 text-[13px] text-faint">No tracks yet. Add one below.</p>}
          {!tracks && <div className="h-40 animate-pulse" />}
        </div>
      </section>

      <OnlineFinder kind="music" onAdded={load} onMsg={setMsg} />

      <section className="grid gap-3 rounded-xl border border-line bg-panel p-4 shadow-[var(--shadow-card)]">
        <h2 className="text-[14px] font-semibold text-fg">Add a track</h2>
        <p className="text-[12.5px] text-dim">
          Use music you have the rights to. Free options: <a className="text-info hover:underline" href="https://mixkit.co/free-stock-music/" target="_blank" rel="noreferrer">Mixkit</a> (free licence). Leave the drop empty to guess it.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className={`${btn} cursor-pointer`}>
            {file ? file.name : "Choose audio…"}
            <input type="file" accept="audio/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <input className={`${field} w-44`} placeholder="Name" value={up.name} onChange={(e) => setUp({ ...up, name: e.target.value })} />
          <input className={`${field} w-56`} placeholder="Mood tags: calm, piano" value={up.mood} onChange={(e) => setUp({ ...up, mood: e.target.value })} />
          <input className={`${field} w-20`} placeholder="BPM" inputMode="decimal" value={up.bpm} onChange={(e) => setUp({ ...up, bpm: e.target.value })} />
          <input className={`${field} w-24`} placeholder="Drop (s)" inputMode="decimal" value={up.drop} onChange={(e) => setUp({ ...up, drop: e.target.value })} />
          <button className={btnPrimary} disabled={!file || busy} onClick={upload}>{busy ? "Adding…" : "Add"}</button>
        </div>
      </section>
    </div>
  );
}
