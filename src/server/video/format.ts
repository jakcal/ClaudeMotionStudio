// Video length and pace presets. Projects hold the defaults, prompts and ideas can override them,
// and each video keeps the ones it was made with (re-renders and edits follow them).
export const LENGTHS = {
  short: { label: "Short", min: 15, max: 20 },
  standard: { label: "Standard", min: 25, max: 35 },
  long: { label: "Long", min: 40, max: 55 },
  extended: { label: "Extended", min: 60, max: 90 },
} as const;

export const PACES = {
  calm: {
    label: "Calm",
    words: 0.82, // share of the language's wordsPerSec the script is sized to (room to breathe)
    shots: "one new thing every 3-4 s; each key screen holds at least 1.5 s after it lands; slow push-ins, soft springs",
    voiceSpeed: 0.95,
  },
  balanced: {
    label: "Balanced",
    words: 0.9,
    shots: "one new thing every 2-3 s; each key screen holds at least 1 s after it lands; the end card stays at least 2.5 s",
    voiceSpeed: 1.0,
  },
  punchy: {
    label: "Punchy",
    words: 1.0,
    shots: "one new thing every 1.5-2 s, cuts on the beat; still let the hook and the result read for at least 0.8 s",
    voiceSpeed: 1.08,
  },
} as const;

export type Length = keyof typeof LENGTHS;
export type Pace = keyof typeof PACES;
export const DEFAULT_LENGTH: Length = "standard";
export const DEFAULT_PACE: Pace = "balanced";

export const isLength = (v: unknown): v is Length => typeof v === "string" && v in LENGTHS;
export const isPace = (v: unknown): v is Pace => typeof v === "string" && v in PACES;

export function checkFormat(f: { length?: unknown; pace?: unknown; aspect?: unknown }) {
  if (f.aspect != null && !isAspect(f.aspect)) throw new Error(`aspect: one of ${Object.keys(ASPECTS).join(", ")}`);
  if (f.length != null && !isLength(f.length)) throw new Error(`length: one of ${Object.keys(LENGTHS).join(", ")}`);
  if (f.pace != null && !isPace(f.pace)) throw new Error(`pace: one of ${Object.keys(PACES).join(", ")}`);
}

export const lengthOf = (v: unknown): Length => (isLength(v) ? v : DEFAULT_LENGTH);
export const paceOf = (v: unknown): Pace => (isPace(v) ? v : DEFAULT_PACE);

// One line for the agent and the voice ping: "25-35 s, balanced (one new thing every 2-3 s…)".
export function describeFormat(length: unknown, pace: unknown) {
  const l = LENGTHS[lengthOf(length)];
  const p = PACES[paceOf(pace)];
  return `${l.min}-${l.max} s, ${p.label.toLowerCase()} pace`;
}

// Video shapes. Films are composed per shape (safe zones differ per platform); a video has one shape,
// "make another shape" creates a sibling video that reuses its script and voice.
export const ASPECTS = {
  "9:16": { label: "Vertical", w: 1080, h: 1920, for: "Reels, TikTok, Shorts" },
  "4:5": { label: "Portrait", w: 1080, h: 1350, for: "Instagram and Facebook feed" },
  "1:1": { label: "Square", w: 1080, h: 1080, for: "Feeds, LinkedIn" },
  "16:9": { label: "Landscape", w: 1920, h: 1080, for: "YouTube, LinkedIn, websites" },
} as const;
export type Aspect = keyof typeof ASPECTS;
export const DEFAULT_ASPECT: Aspect = "9:16";
export const isAspect = (v: unknown): v is Aspect => typeof v === "string" && v in ASPECTS;
export const aspectOf = (v: unknown): Aspect => (isAspect(v) ? v : DEFAULT_ASPECT);
