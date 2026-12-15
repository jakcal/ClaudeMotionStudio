import { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";

type FilmWin = Window & { seek?: (t: number) => Promise<void>; ready?: boolean };

export const fmtTime = (t: number) => {
  const s = Math.max(0, t);
  return `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, "0")}.${Math.floor((s % 1) * 10)}`;
};
const SPEEDS = [0.5, 1, 1.5, 2];

function Icon({ d, className = "size-[18px]" }: { d: React.ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} fill="currentColor" aria-hidden>
      {d}
    </svg>
  );
}
export const PLAY = <path d="M6 4.2v11.6c0 .6.7 1 1.2.6l9-5.8c.5-.3.5-1 0-1.3l-9-5.8C6.7 3.2 6 3.6 6 4.2z" />;
export const PAUSE = <><rect x="5" y="4" width="3.6" height="12" rx="1" /><rect x="11.4" y="4" width="3.6" height="12" rx="1" /></>;
const RESTART = <path d="M10 4a6 6 0 1 1-5.66 4H2.5l3-3.5 3 3.5H6.4A4 4 0 1 0 10 6V4z" />;
const SOUND = <path d="M3 8h3l4-3.5v11L6 12H3zM13 6.5a5 5 0 0 1 0 7M14.8 4.5a8 8 0 0 1 0 11" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />;
const MUTE = <path d="M3 8h3l4-3.5v11L6 12H3zM13 7.5l4.5 5M17.5 7.5l-4.5 5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />;
const FULL = <path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" stroke="currentColor" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" />;

const typing = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
};

// Plays the HTML film by driving its window.seek(t) from our own clock (the film is the render source,
// so this is frame-exact with the final mp4 minus the voice re-timing). Optional voice track.
export type PlayerHandle = { seek: (t: number) => void; toggle: () => void; playing: () => boolean };

export default function Player({ src, seconds, voiceSrc, height, ref, onTime, onPlaying, filmW = 1080, filmH = 1920 }: { src: string; seconds: number; voiceSrc: string | null; height: number; ref?: React.Ref<PlayerHandle>; onTime?: (t: number) => void; onPlaying?: (p: boolean) => void; filmW?: number; filmH?: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const clock = useRef({ base: 0, at: 0, raf: 0, busy: false, pending: null as number | null });
  const [ready, setReady] = useState(false);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [voice, setVoice] = useState(!!voiceSrc);
  const [fs, setFs] = useState(false);
  const [idle, setIdle] = useState(false);
  const h = fs ? Math.min(window.innerHeight, (window.innerWidth * filmH) / filmW) : height;
  const scale = h / filmH;

  const win = () => frame.current?.contentWindow as FilmWin | null | undefined;
  // never queue more than one frame: the latest requested time wins
  const draw = useCallback((x: number) => {
    const w = win();
    if (!w?.seek) return;
    if (clock.current.busy) {
      clock.current.pending = x;
      return;
    }
    clock.current.busy = true;
    w.seek(x).finally(() => {
      clock.current.busy = false;
      const p = clock.current.pending;
      clock.current.pending = null;
      if (p != null) draw(p);
    });
  }, []);

  const syncAudio = useCallback(
    (x: number, play: boolean) => {
      const a = audio.current;
      if (!a) return;
      if (!voice || !play) return a.pause();
      a.currentTime = Math.min(x, a.duration || x);
      a.playbackRate = speed;
      a.play().catch(() => {});
    },
    [voice, speed],
  );

  const onLoad = () => {
    let tries = 0;
    const wait = () => {
      const w = win();
      if (w?.ready && w.seek) {
        setReady(true);
        w.seek(clock.current.base);
      } else if (tries++ < 150) setTimeout(wait, 100);
    };
    wait();
  };

  const seekTo = (x: number) => {
    const v = Math.max(0, Math.min(seconds, x));
    clock.current.base = v;
    clock.current.at = performance.now();
    setT(v);
    draw(v);
    syncAudio(v, playing);
  };

  useEffect(() => {
    if (!playing) return;
    clock.current.at = performance.now();
    const tick = (now: number) => {
      const x = clock.current.base + ((now - clock.current.at) / 1000) * speed;
      if (x >= seconds) {
        clock.current.base = seconds;
        clock.current.at = now;
        setT(seconds);
        draw(seconds);
        setPlaying(false);
        return;
      }
      setT(x);
      draw(x);
      clock.current.raf = requestAnimationFrame(tick);
    };
    clock.current.raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(clock.current.raf);
      clock.current.base = Math.min(seconds, clock.current.base + ((performance.now() - clock.current.at) / 1000) * speed);
    };
  }, [playing, speed, seconds, draw]);

  useEffect(() => syncAudio(clock.current.base, playing), [voice, speed]);
  useEffect(() => onTime?.(t), [t]);
  useEffect(() => onPlaying?.(playing), [playing]);

  const toggle = () => {
    if (!ready) return;
    if (!playing && clock.current.base >= seconds - 0.05) clock.current.base = 0;
    syncAudio(clock.current.base, !playing);
    setPlaying(!playing);
  };

  useImperativeHandle(ref, () => ({ seek: seekTo, toggle, playing: () => playing }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const step = e.shiftKey ? 0.1 : 1;
      if (e.code === "Space" || e.key === "k") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekTo(clock.current.base - step);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekTo(clock.current.base + step);
      } else if (e.key === "Home" || e.key === "0") seekTo(0);
      else if (e.key === "End") seekTo(seconds);
      else if (e.key === "f") fullscreen();
      else if (e.key === "m" && voiceSrc) setVoice((v) => !v);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    const on = () => setFs(document.fullscreenElement === wrap.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : wrap.current?.requestFullscreen?.());

  // hide controls after 2 s of no mouse movement while playing
  const idleTimer = useRef(0);
  const poke = () => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), 2000);
  };
  const showControls = !playing || !idle;
  const pct = seconds ? (t / seconds) * 100 : 0;

  return (
    <div ref={wrap} className={`group relative select-none ${fs ? "grid place-items-center bg-black" : ""}`} onMouseMove={poke}>
      <div className="relative overflow-hidden rounded-xl bg-black ring-1 ring-white/10" style={{ width: filmW * scale, height: h }}>
        <iframe
          ref={frame}
          title="film"
          src={`${src}${src.includes("?") ? "&" : "?"}render=1`}
          onLoad={onLoad}
          tabIndex={-1}
          style={{ width: filmW, height: filmH, transform: `scale(${scale})`, transformOrigin: "0 0", border: 0, pointerEvents: "none" }}
        />
        <button aria-label={playing ? "Pause" : "Play"} className="absolute inset-0 cursor-pointer" onClick={toggle} onDoubleClick={fullscreen} />

        {!ready && (
          <div className="absolute inset-0 grid place-items-center bg-[#0d0d0f] text-[13px] text-white/50">
            <span className="flex items-center gap-2"><span className="size-3.5 animate-spin rounded-full border-2 border-white/20 border-t-white/70" />Loading film</span>
          </div>
        )}
        {ready && !playing && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="grid size-14 place-items-center rounded-full bg-black/50 text-white ring-1 ring-white/20 backdrop-blur-sm">
              <Icon d={t >= seconds - 0.05 ? RESTART : PLAY} className="ml-0.5 size-6" />
            </span>
          </div>
        )}

        <div className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 pb-2 pt-10 transition-opacity duration-300 ${showControls ? "opacity-100" : "opacity-0"}`}>
          <div className="group/seek relative h-4">
            <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/25 transition-[height] group-hover/seek:h-1.5" />
            <div className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white transition-[height] group-hover/seek:h-1.5" style={{ width: `${pct}%` }} />
            <div className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-white shadow transition-transform group-hover/seek:scale-100" style={{ left: `${pct}%` }} />
            <input
              aria-label="Seek"
              type="range"
              min={0}
              max={seconds}
              step={0.01}
              value={t}
              onChange={(e) => seekTo(Number(e.target.value))}
              className="absolute inset-0 w-full cursor-pointer opacity-0"
            />
          </div>
          <div className="mt-0.5 flex items-center gap-0.5 text-white">
            <button onClick={toggle} disabled={!ready} className="grid size-8 place-items-center rounded-md hover:bg-white/15" aria-label={playing ? "Pause" : "Play"}>
              <Icon d={playing ? PAUSE : PLAY} />
            </button>
            <span className="text-[12px] tabular-nums text-white/90">{fmtTime(t)} <span className="text-white/45">/ {fmtTime(seconds)}</span></span>
            <div className="ml-auto flex items-center gap-0.5">
              {voiceSrc && (
                <button onClick={() => setVoice(!voice)} className="grid size-8 place-items-center rounded-md hover:bg-white/15" title={voice ? "Voice on, approximate timing until render (m)" : "Voice off (m)"} aria-label={voice ? "Mute voice" : "Unmute voice"}>
                  <Icon d={voice ? SOUND : MUTE} />
                </button>
              )}
              <button onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!)} className="h-8 rounded-md px-1.5 text-[12px] font-semibold tabular-nums hover:bg-white/15" title="Playback speed">
                {speed}×
              </button>
              <button onClick={fullscreen} className="grid size-8 place-items-center rounded-md hover:bg-white/15" title="Fullscreen (f)" aria-label="Fullscreen">
                <Icon d={FULL} />
              </button>
            </div>
          </div>
        </div>
      </div>
      {voiceSrc && <audio ref={audio} src={voiceSrc} preload="auto" />}
    </div>
  );
}

// The final mp4, with the same handle as the film player so the timeline can drive it.
export function Mp4Player({ src, height, aspect, ref, onTime, onPlaying }: { src: string; height: number; aspect: string; ref?: React.Ref<PlayerHandle>; onTime?: (t: number) => void; onPlaying?: (p: boolean) => void }) {
  const v = useRef<HTMLVideoElement>(null);
  useImperativeHandle(ref, () => ({
    seek: (t) => {
      if (v.current) v.current.currentTime = Math.max(0, t);
    },
    toggle: () => {
      const e = v.current;
      if (e) e.paused ? e.play().catch(() => {}) : e.pause();
    },
    playing: () => !!v.current && !v.current.paused,
  }));
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const tick = () => {
      const x = v.current?.currentTime ?? 0;
      if (x !== last) onTime?.((last = x));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = v.current;
      if (!el || typing(e) || e.target === el || e.metaKey || e.ctrlKey || e.altKey) return;
      const step = e.shiftKey ? 0.1 : 1;
      if (e.code === "Space" || e.key === "k") {
        e.preventDefault();
        el.paused ? el.play().catch(() => {}) : el.pause();
      } else if (e.key === "ArrowLeft") el.currentTime = Math.max(0, el.currentTime - step);
      else if (e.key === "ArrowRight") el.currentTime += step;
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <video
      ref={v}
      controls
      playsInline
      src={src}
      onPlay={() => onPlaying?.(true)}
      onPause={() => onPlaying?.(false)}
      className="rounded-xl bg-black ring-1 ring-white/10"
      style={{ height, aspectRatio: aspect }}
    />
  );
}
