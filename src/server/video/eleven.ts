// ElevenLabs text-to-speech, on demand from the Video page. Key in .env ELEVENLABS_API_KEY (never sent to the browser).
const API = "https://api.elevenlabs.io/v1";
const MODEL = process.env.ELEVENLABS_MODEL ?? "eleven_v3";

export const elevenKey = () => process.env.ELEVENLABS_API_KEY?.trim() || null;

async function call(path: string, init: RequestInit = {}) {
  const key = elevenKey();
  if (!key) throw new Error("ELEVENLABS_API_KEY is not set in .env");
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { "xi-api-key": key, ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let detail = body.slice(0, 300);
    try {
      const j = JSON.parse(body);
      detail = j.detail?.message ?? j.detail?.status ?? (typeof j.detail === "string" ? j.detail : detail);
    } catch {}
    if (res.status === 402 && /library voices/i.test(detail))
      throw new Error("ElevenLabs 402: this is a library voice, and the free plan can't use library voices through the API. Upgrade ElevenLabs (Starter or above), pick a premade voice on the Languages page, or record it in the ElevenLabs app and upload the mp3.");
    throw new Error(`ElevenLabs ${res.status}: ${detail}`);
  }
  return res;
}

export type ElevenVoice = { id: string; name: string; category: string | null; labels: Record<string, string>; previewUrl: string | null };
let voicesCache: { at: number; list: ElevenVoice[] } | null = null;

// The voices in the account ("My voices"; library voices must be added there first).
export async function listVoices(force = false): Promise<ElevenVoice[]> {
  if (!force && voicesCache && Date.now() - voicesCache.at < 10 * 60_000) return voicesCache.list;
  const j = (await (await call("/voices")).json()) as { voices: { voice_id: string; name: string; category?: string; labels?: Record<string, string>; preview_url?: string }[] };
  const list = j.voices
    .map((v) => ({ id: v.voice_id, name: v.name, category: v.category ?? null, labels: v.labels ?? {}, previewUrl: v.preview_url ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
  voicesCache = { at: Date.now(), list };
  return list;
}

export async function subscription(): Promise<{ used: number; limit: number; resetAt: number | null } | null> {
  try {
    const j = (await (await call("/user/subscription")).json()) as { character_count?: number; character_limit?: number; next_character_count_reset_unix?: number };
    return { used: j.character_count ?? 0, limit: j.character_limit ?? 0, resetAt: j.next_character_count_reset_unix ? j.next_character_count_reset_unix * 1000 : null };
  } catch {
    return null;
  }
}

// One mp3 for one language. Lines are joined with newlines: the pauses between them are what G uses to time scenes.
// v3 stability: 0 = Creative, 0.5 = Natural, 1 = Robust.
export async function tts(voiceId: string, text: string, opts: { stability?: number; speed?: number } = {}): Promise<ArrayBuffer> {
  const send = (voice_settings: Record<string, number>) =>
    call(`/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
      method: "POST",
      body: JSON.stringify({ text, model_id: MODEL, voice_settings }),
    });
  const stability = opts.stability ?? 0.5;
  try {
    return await (await send({ stability, similarity_boost: 0.75, speed: opts.speed ?? 1.08 })).arrayBuffer();
  } catch (e) {
    // some models reject settings they don't support: retry with stability only
    if (!/ElevenLabs 4(00|22)/.test((e as Error).message)) throw e;
    return await (await send({ stability })).arrayBuffer();
  }
}

export const elevenModel = () => MODEL;
