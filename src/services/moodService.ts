/**
 * Emotional layer: one mood signal drives the reply prompt, the stage glow and
 * the TTS delivery. Voice mood comes from the mic via acousticMoodService;
 * typed text carries intent the microphone cannot hear, so a detected mood
 * from text overrides the acoustic one for a few minutes.
 *
 * The log is what Memory Bank shows and what the prompt is told about "today".
 */
import { acousticMoodService, type AcousticMood } from "./acousticMoodService";

export type Mood = AcousticMood;

export interface MoodLogEntry {
  mood: Mood;
  /** epoch ms */
  at: number;
}

const TEXT_OVERRIDE_MS = 5 * 60_000;
const LOG_STORAGE_KEY = "maya_mood_log";
const LOG_LIMIT = 120;

/**
 * Ordered rules, most specific first: a "nahi, gussa nahi lag raha" must not
 * read as calm just because it also contains a calm word.
 */
const TEXT_RULES: Array<[Mood, RegExp]> = [
  [
    "EXCITED",
    /\b(waah|wow|amazing|awesome|great|excellent|party|maza|masti|mast|khush|excited|hurray|yay|haha|lol|congrats|shukriya|dhanyavad)\b|[🎉😄😊❤️🔥🙌😎]/i,
  ],
  [
    "STRESSED",
    /\b(tension|stress|pareshan|confus|frustrat|angry|gussa|dukh|sad|udaas|scared|worried|worry|problem|issue|failed|fail|upset)\b|[😢😠😰😞😟😡]/i,
  ],
  ["TIRED", /\b(tired|thak|neend|sleepy|exhaust|bore|bored|aaram|halak)\b|[😴🥱]/i],
  ["CALM", /\b(theek hai|thik hai|okay|fine|shanti|calm|relax|good night|sab sahi)\b|[😌🙂]/i],
];

/** Delivery hints the TTS reads as a style instruction; NEUTRAL stays default. */
const TTS_STYLE: Record<Mood, string> = {
  EXCITED: "Say this with bright, energetic excitement and a smile in your voice:",
  STRESSED: "Say this in a warm, calm, reassuring voice that grounds the listener:",
  TIRED: "Say this softly, slowly and warmly, as if winding down at night:",
  CALM: "Say this in an easy, unhurried, friendly tone:",
  NEUTRAL: "",
};

/**
 * The tag vocabulary matches FAST_VOICE_CONFIG, which already tells the model
 * never to read `[MOOD ADAPTER: ...]` aloud — so the cue can be blunt about
 * how to behave instead of hinting.
 */
const MOOD_CUE: Record<Mood, string> = {
  EXCITED:
    "[MOOD ADAPTER: EXCITED] User's voice is elevated and he is enjoying this. Match the energy: be lively and playful, celebrate with him ('Arre waah!', 'Ekdum jhakaas!'), keep sentences quick, and never bring the mood down.",
  STRESSED:
    "[MOOD ADAPTER: STRESSED] User sounds tense or upset. Lead with empathy — acknowledge what he is feeling in one warm line before answering, keep the reply short and grounded, reassure instead of lecturing, and no jokes at his expense.",
  TIRED:
    "[MOOD ADAPTER: TIRED] User is low-energy or sleepy. Warm and slow: soften your delivery, keep replies to a line or two, offer to take work off him rather than asking him to do things, and never sound demanding.",
  CALM:
    "[MOOD ADAPTER: CALM] User is settled. Keep a standard friendly tone — easy, natural, companionable, no over-the-top energy.",
  NEUTRAL:
    "[MOOD ADAPTER: CASUAL] Standard friendly tone — crisp, natural, warm, witty.",
};

let textOverride: Mood | null = null;
let textOverrideAt = 0;
let lastLogged: Mood | null = null;
const listeners = new Set<() => void>();

/** Matches a mood word or emoji in what the user wrote or said. */
export function detectTextMood(raw: string): Mood | null {
  const text = raw.toLowerCase();
  for (const [mood, rule] of TEXT_RULES) {
    if (rule.test(text)) return mood;
  }
  return null;
}

export function getMood(): Mood {
  if (textOverride && Date.now() - textOverrideAt < TEXT_OVERRIDE_MS) {
    return textOverride;
  }
  return acousticMoodService.classifyAcousticMood();
}

/** Feed every user line here (typed and transcribed) before it reaches AI. */
export function recordUserText(text: string): void {
  const mood = detectTextMood(text);
  if (mood) {
    textOverride = mood;
    textOverrideAt = Date.now();
  }
  syncMood();
}

/**
 * Re-reads the mood and notifies subscribers only when it actually changed,
 * so the stage does not re-render on every 100 ms mic frame.
 */
export function syncMood(): void {
  const mood = getMood();
  if (mood === lastLogged) return;
  lastLogged = mood;
  appendLog(mood);
  for (const listener of listeners) listener();
}

export function subscribeMood(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Style instruction for Gemini TTS; "" keeps the default delivery. */
export function getTtsStylePrefix(): string {
  return TTS_STYLE[getMood()];
}

/** Mood line injected into the text-chat system instruction. */
export function getMoodCue(): string {
  return MOOD_CUE[getMood()];
}

function appendLog(mood: Mood): void {
  const log = readLog();
  if (log[log.length - 1]?.mood === mood) return;
  log.push({ mood, at: Date.now() });
  try {
    localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(log.slice(-LOG_LIMIT)));
  } catch {
    // Storage full or blocked: the mood still drives this turn.
  }
}

function readLog(): MoodLogEntry[] {
  try {
    const raw = localStorage.getItem(LOG_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as MoodLogEntry[]) : [];
  } catch {
    return [];
  }
}

/** Today's mood changes, oldest first — shown in the Memory Bank modal. */
export function getTodayMoodLog(): MoodLogEntry[] {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  return readLog().filter((entry) => entry.at >= midnight.getTime());
}

/** One line for the prompt so Maya knows how the day has been going. */
export function getMoodSummaryForPrompt(): string {
  const entries = getTodayMoodLog();
  if (entries.length === 0) return "";
  const counts = new Map<Mood, number>();
  for (const entry of entries) counts.set(entry.mood, (counts.get(entry.mood) ?? 0) + 1);
  const pattern = [...counts.entries()]
    .map(([mood, count]) => `${mood} x${count}`)
    .join(", ");
  // Collapses repeats: "Tired -> Stressed -> Excited" reads as a story, a
  // raw list of 40 timestamps does not.
  const path = entries
    .map((entry) => entry.mood)
    .filter((mood, index, all) => index === 0 || mood !== all[index - 1])
    .join(" -> ");
  const now = getMood();
  return `=== SIR KA MOOD PATTERN TODAY ===
Today so far: ${pattern} (${entries.length} mood changes). Path: ${path}. Right now he sounds ${now}.
If his mood shifted recently, acknowledge it in one short warm line (for example: "Thak gaye the na, ab energy aa gayi?") and then match your tone to how he sounds now — lift him up if it is low, stay gentle when he is tired.`;
}
