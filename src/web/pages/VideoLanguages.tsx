import { useEffect, useState } from "react";
import { Link } from "wouter";
import { api } from "../api";
import { btn, btnGhost, btnPrimary, loadLanguages, useEleven, type ElevenVoice, type Language, type Video } from "../video/shared";

const field = "w-full rounded-lg border border-line bg-panel px-3 py-2 text-[14px] text-fg placeholder:text-faint focus:border-dim focus:outline-none";
const label = "grid gap-1.5 text-[12.5px] text-dim";

// Starting points for common languages. The guide is what the agent follows when it writes the script.
const PRESETS: Omit<Language, "sort">[] = [
  { code: "ar", name: "Arabic (MSA)", label: "AR", rtl: true, wordsPerSec: 2.1, voice: null, guide: "Modern Standard Arabic, clear and simple, not classical. Arabic script for VO and on screen (needs an Arabic font, dir=rtl). Numbers spelled out in VO. Brand names stay in Latin letters." },
  { code: "es", name: "Spanish", label: "ES", rtl: false, wordsPerSec: 2.7, voice: null, guide: "Neutral Spanish the project's market speaks (say which: Spain or Latin America). Tú form unless the brief says usted." },
  { code: "de", name: "German", label: "DE", rtl: false, wordsPerSec: 2.2, voice: null, guide: "Natural spoken German, Sie form for businesses. Short sentences: German runs long, keep on-screen lines tight." },
  { code: "it", name: "Italian", label: "IT", rtl: false, wordsPerSec: 2.6, voice: null, guide: "Warm spoken Italian, Lei form for businesses." },
  { code: "pt-br", name: "Portuguese (Brazil)", label: "PTBR", rtl: false, wordsPerSec: 2.6, voice: null, guide: "Brazilian Portuguese, informal você, the way small business owners talk." },
  { code: "nl", name: "Dutch", label: "NL", rtl: false, wordsPerSec: 2.4, voice: null, guide: "Plain spoken Dutch, je/jij form." },
  { code: "tr", name: "Turkish", label: "TR", rtl: false, wordsPerSec: 2.3, voice: null, guide: "Everyday spoken Turkish, siz form for businesses." },
  { code: "zgh", name: "Amazigh (Tamazight)", label: "TAMAZIGHT", rtl: false, wordsPerSec: 2.1, voice: null, guide: "Standard Moroccan Tamazight. Say which script on screen (Tifinagh needs a Tifinagh font; Latin is easier to read for most viewers). Check ElevenLabs supports the voice before using it." },
];

// Pick the ElevenLabs voice from the account (sets both the id used to generate and the name shown).
function VoicePicker({ value, voices, onPick }: { value: string | null | undefined; voices: ElevenVoice[] | null; onPick: (v: ElevenVoice | null) => void }) {
  if (!voices) return null;
  const cur = voices.find((v) => v.id === value);
  return (
    <label className={label}>
      ElevenLabs voice for "Generate"
      <span className="flex items-center gap-2">
        <select className={field} value={value ?? ""} onChange={(e) => onPick(voices.find((v) => v.id === e.target.value) ?? null)}>
          <option value="">Not set (upload mp3s by hand)</option>
          {voices.map((v) => (
            <option key={v.id} value={v.id}>{v.name}{v.labels.accent ? ` · ${v.labels.accent}` : ""}{v.labels.language ? ` · ${v.labels.language}` : ""}{v.category && v.category !== "premade" ? " · library (paid plan for API)" : ""}</option>
          ))}
        </select>
        {cur?.previewUrl && <audio controls preload="none" src={cur.previewUrl} className="h-9 w-40 shrink-0" />}
      </span>
      <span className="text-[11.5px] text-faint">Voices from your ElevenLabs account. Premade voices work on every plan; library voices (like "Badr") need a paid ElevenLabs plan to be used through the API.</span>
      {cur && cur.category && cur.category !== "premade" && <span className="text-[11.5px] text-hot">{cur.name.split(" -")[0]} is a library voice: Generate fails on the free plan (402). Upgrade ElevenLabs, or record this language in the ElevenLabs app and upload the mp3.</span>}
    </label>
  );
}

function LangCard({ l, onSaved, onMsg, voices }: { l: Language; onSaved: () => void; onMsg: (m: { ok: boolean; text: string }) => void; voices: ElevenVoice[] | null }) {
  const [d, setD] = useState(l);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setD(l), [l]);
  const dirty = JSON.stringify(d) !== JSON.stringify(l);
  const save = async () => {
    setBusy(true);
    try {
      await api(`/video/languages/${l.code}`, { method: "PUT", json: d });
      onMsg({ ok: true, text: `${d.name} saved` });
      onSaved();
    } catch (e) {
      onMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!confirm(`Remove ${l.name}?`)) return;
    try {
      await api(`/video/languages/${l.code}`, { method: "DELETE" });
      onMsg({ ok: true, text: `${l.name} removed` });
      onSaved();
    } catch (e) {
      onMsg({ ok: false, text: `Can't remove ${l.name}: ${(e as Error).message}` });
    }
  };
  return (
    <div className="rounded-2xl border border-line">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
        <span className="w-14 shrink-0 rounded-md bg-raise px-2 py-0.5 text-center font-mono text-[12px] text-fg">{l.code}</span>
        <span className="text-[14px] font-medium text-fg">{l.name}</span>
        {l.rtl && <span className="rounded-full bg-raise px-2 py-0.5 text-[11px] text-dim">RTL</span>}
        <span className="truncate text-[12.5px] text-faint">{l.voice ?? "no voice set"}</span>
        {l.voiceId && <span className="shrink-0 rounded-full bg-go/15 px-2 py-0.5 text-[11px] text-go">Generate on</span>}
        <span className="ml-auto text-dim">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="grid gap-4 border-t border-line p-4">
          <div className="grid gap-4 sm:grid-cols-4">
            <label className={label}>Name<input className={field} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
            <label className={label}>Script heading<input className={`${field} font-mono`} value={d.label} onChange={(e) => setD({ ...d, label: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })} /></label>
            <label className={label}>Words per second<input type="number" step={0.1} min={0.6} max={5.9} className={field} value={d.wordsPerSec} onChange={(e) => setD({ ...d, wordsPerSec: Number(e.target.value) })} /></label>
            <label className={label}>Order<input type="number" className={field} value={d.sort} onChange={(e) => setD({ ...d, sort: Number(e.target.value) })} /></label>
          </div>
          <VoicePicker value={d.voiceId} voices={voices} onPick={(v) => setD({ ...d, voiceId: v?.id ?? null, voice: v?.name ?? d.voice })} />
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
            <label className={label}>Voice name (shown in the voice ping)<input className={field} value={d.voice ?? ""} placeholder="voice name the user records with" onChange={(e) => setD({ ...d, voice: e.target.value || null })} /></label>
            <label className="flex items-center gap-2 self-end pb-2 text-[13px] text-fg"><input type="checkbox" checked={d.rtl} onChange={(e) => setD({ ...d, rtl: e.target.checked })} className="size-4 accent-[#a69aff]" /> Right to left</label>
          </div>
          <label className={label}>
            Writing guide for the agent
            <textarea rows={4} className={`${field} resize-y leading-relaxed`} value={d.guide} onChange={(e) => setD({ ...d, guide: e.target.value })} placeholder="Dialect, formality, script for voice-over and on-screen text, how to say numbers and the URL, words to keep in another language…" />
          </label>
          <div className="flex gap-2">
            <button className={btnGhost} onClick={remove}>Remove</button>
            <button className={`${btnPrimary} ml-auto`} disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function VideoLanguages() {
  const [list, setList] = useState<Language[] | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [draft, setDraft] = useState<Omit<Language, "sort"> | null>(null);
  const eleven = useEleven();
  const [voices, setVoices] = useState<ElevenVoice[] | null>(null);
  const [voiceErr, setVoiceErr] = useState<string | null>(null);
  useEffect(() => {
    if (!eleven?.configured) return;
    api<ElevenVoice[]>("/video/eleven/voices").then(setVoices).catch((e) => setVoiceErr((e as Error).message));
  }, [eleven?.configured]);
  // videos waiting for a voice in each language (to warn where Generate stays hidden)
  const [waiting, setWaiting] = useState<Record<string, number>>({});
  useEffect(() => {
    api<{ videos: Video[] }>("/video").then((d) => {
      const n: Record<string, number> = {};
      for (const v of d.videos) if (v.status === "waiting_voice") for (const l of v.langs) if (!v.voices[l]) n[l] = (n[l] ?? 0) + 1;
      setWaiting(n);
    }).catch(() => {});
  }, []);
  const load = () =>
    api<Language[]>("/video/languages").then((l) => {
      setList(l);
      loadLanguages(true);
    });
  useEffect(() => {
    load();
  }, []);
  if (!list) return <div className="py-10 text-faint">Loading…</div>;
  const presets = PRESETS.filter((p) => !list.some((l) => l.code === p.code));
  const add = async () => {
    if (!draft) return;
    try {
      await api(`/video/languages/${draft.code}`, { method: "PUT", json: { ...draft, sort: (list.at(-1)?.sort ?? 0) + 10 } });
      setDraft(null);
      setMsg({ ok: true, text: `${draft.name} added. Turn it on in a project's languages.` });
      load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  return (
    <div className="grid gap-5 pb-12">
      <Link href="/video" className={`${btnGhost} w-fit`}>← All videos</Link>
      <header>
        <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-fg">Languages</h1>
        <p className="text-[13.5px] text-dim">Every language a video can be made in. The agent writes a native script per language from its guide (not a translation); you record each one in ElevenLabs.</p>
      </header>
      {msg && <div className={`rounded-xl border px-4 py-2.5 text-[13px] ${msg.ok ? "border-go/30 bg-go/10 text-go" : "border-warn/30 bg-warn/10 text-warn"}`}>{msg.text}</div>}

      <div className={`rounded-xl border px-4 py-3 text-[13px] ${eleven?.configured ? "border-go/30 bg-go/5 text-dim" : "border-line text-dim"}`}>
        {!eleven ? "Checking ElevenLabs…" : eleven.configured ? (
          <>
            <span className="font-medium text-go">ElevenLabs connected</span> · model {eleven.model}
            {eleven.quota && <> · {eleven.quota.used.toLocaleString()} / {eleven.quota.limit.toLocaleString()} characters this period</>}
            {voiceErr && <span className="text-warn"> · {voiceErr}</span>}
            <div className="mt-1 text-[12px] text-faint">Pick a voice per language below to turn on "Generate" on the video pages.</div>
          </>
        ) : (
          <>ElevenLabs is not connected. Add <span className="font-mono text-fg">ELEVENLABS_API_KEY=…</span> to the studio's <span className="font-mono text-fg">.env</span> and restart it (make restart) to generate voices from the video pages.</>
        )}
      </div>

      {(() => {
        const off = list.filter((l) => !l.voiceId);
        if (!off.length) return null;
        const stuck = off.reduce((n, l) => n + (waiting[l.code] ?? 0), 0);
        return (
          <div className="rounded-xl border border-hot/30 bg-hot/5 px-4 py-3 text-[13px] text-dim">
            <span className="font-medium text-hot">No ElevenLabs voice: {off.map((l) => l.name).join(", ")}.</span>{" "}
            "Generate missing voices" stays hidden for {off.length === 1 ? "this language" : "these languages"}
            {stuck ? <> ({off.filter((l) => waiting[l.code]).map((l) => `${waiting[l.code]} ${l.code}`).join(", ")} waiting now)</> : null}.
            {" "}Pick a premade voice below, or upload the mp3s by hand.
          </div>
        );
      })()}

      <div className="grid gap-2">
        {list.map((l) => <LangCard key={l.code} l={l} onSaved={load} onMsg={setMsg} voices={voices} />)}
      </div>

      <section className="grid gap-4 rounded-2xl border border-dashed border-line p-4">
        <div className="text-[15px] font-semibold text-fg">Add a language</div>
        {!draft ? (
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => (
              <button key={p.code} className={btn} onClick={() => setDraft(p)}>{p.name}</button>
            ))}
            <button className={btn} onClick={() => setDraft({ code: "", name: "", label: "", rtl: false, wordsPerSec: 2.5, voice: null, guide: "" })}>Other…</button>
          </div>
        ) : (
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-4">
              <label className={label}>Code<input className={`${field} font-mono`} value={draft.code} placeholder="ar, es, pt-br" onChange={(e) => setDraft({ ...draft, code: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""), label: draft.label || e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} /></label>
              <label className={label}>Name<input className={field} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
              <label className={label}>Script heading<input className={`${field} font-mono`} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })} /></label>
              <label className={label}>Words per second<input type="number" step={0.1} className={field} value={draft.wordsPerSec} onChange={(e) => setDraft({ ...draft, wordsPerSec: Number(e.target.value) })} /></label>
            </div>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
              <label className={label}>ElevenLabs voice<input className={field} value={draft.voice ?? ""} onChange={(e) => setDraft({ ...draft, voice: e.target.value || null })} /></label>
              <label className="flex items-center gap-2 self-end pb-2 text-[13px] text-fg"><input type="checkbox" checked={draft.rtl} onChange={(e) => setDraft({ ...draft, rtl: e.target.checked })} className="size-4 accent-[#a69aff]" /> Right to left</label>
            </div>
            <label className={label}>Writing guide for the agent<textarea rows={4} className={`${field} resize-y leading-relaxed`} value={draft.guide} onChange={(e) => setDraft({ ...draft, guide: e.target.value })} /></label>
            <div className="flex gap-2">
              <button className={btnGhost} onClick={() => setDraft(null)}>Cancel</button>
              <button className={`${btnPrimary} ml-auto`} disabled={!draft.code || !draft.name} onClick={add}>Add {draft.name || "language"}</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
