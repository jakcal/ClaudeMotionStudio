// Voiceover handoff (prompts/video/voice.md, section F).
//   bun scripts/video/voice.ts <video_id>          produceVoice: scripted -> ntfy once -> waiting_voice
//   bun scripts/video/voice.ts remind <video_id>   one reminder for partial voices, sets voice_reminded_at
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { getSettings } from "../../src/server/settings";
import { appUrl, sendNtfy } from "../../src/server/notify";
import { videoConfig } from "../../src/server/video/config";
import { getVideo, nowIso, setVideoStatus, upsertVideo, voiceFiles, type Video } from "../../src/server/video/ledger";

function scriptsPath(v: Video) {
  return v.scripts_md ? resolve(v.scripts_md) : resolve(videoConfig().scriptsOut, `${v.id}.md`);
}

// Title + link only (sendNtfy never sends a body): scripts and file names stay on the studio page.
async function ping(title: string, id: string, tags: string[]) {
  const s = getSettings();
  const r = await sendNtfy(s, { title, click: `${appUrl(s)}/#/video/${encodeURIComponent(id)}`, priority: 3, tags });
  if (!r.ok) throw new Error(r.error);
}

export async function produceVoice(video: Video): Promise<Video> {
  const cfg = videoConfig();
  if (cfg.voiceProvider === "elevenlabs_api") throw new Error("not implemented");
  if (cfg.voiceProvider !== "manual") throw new Error(`unknown VOICE_PROVIDER ${cfg.voiceProvider}`);
  if (video.status === "waiting_voice" && video.notified.voice) return video;
  if (video.status !== "scripted") throw new Error(`${video.id} is ${video.status}, expected scripted`);

  if (!video.notified.voice) {
    const mdPath = scriptsPath(video);
    if (!existsSync(mdPath)) throw new Error(`scripts not found: ${mdPath}`);
    await ping(`🎙 Voices needed · ${video.id}`, video.id, ["microphone"]);
    video = upsertVideo({ id: video.id, notified: { ...video.notified, voice: nowIso() } });
  }
  return setVideoStatus(video.id, "waiting_voice");
}

export async function remindVoice(video: Video): Promise<Video | null> {
  const cfg = videoConfig();
  if (video.status !== "waiting_voice" || video.voice_reminded_at) return null;
  const files = voiceFiles(video.id, cfg, video.langs);
  const have = Object.values(files).filter((t): t is number => t != null);
  if (!have.length || have.length === video.langs.length) return null;
  if (Date.now() - Math.min(...have) <= cfg.voiceReminderHours * 3600_000) return null;
  const missing = video.langs.filter((l) => files[l] == null).map((l) => l.toUpperCase());
  await ping(`🎙 Voices still missing · ${video.id} (${missing.join(", ")})`, video.id, ["microphone"]);
  return upsertVideo({ id: video.id, voice_reminded_at: nowIso() });
}

if (import.meta.main) {
  const [a, b] = process.argv.slice(2);
  const remind = a === "remind";
  const id = remind ? b : a;
  const v = id ? getVideo(id) : null;
  if (!v) {
    console.error(id ? `no video ${id}` : "usage: voice.ts <video_id> | remind <video_id>");
    process.exit(2);
  }
  try {
    const out = remind ? await remindVoice(v) : await produceVoice(v);
    console.log(out ? JSON.stringify(out, null, 2) : "no reminder due");
  } catch (e) {
    const msg = (e as Error).message;
    if (msg === "not implemented") setVideoStatus(v.id, "failed", "not implemented");
    console.error(msg);
    process.exit(1);
  }
}
