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
  /** 0-1 intensity of the detected emotion */
  intensity: number;
}

export interface MoodState {
  mood: Mood;
  intensity: number; // 0-1
  source: "text" | "acoustic";
  _at: number; // timestamp when set
}

/** How long a text-detected mood overrides acoustic mood. */
const TEXT_OVERRIDE_MS = 5 * 60_000;
const LOG_STORAGE_KEY = "maya_mood_log";
const LOG_LIMIT = 120;

/** No cooldown: lastLoggedMood already prevents duplicate notifications. */

/**
 * Ordered rules, most specific first: intensity 0-1. A "nahi, gussa nahi lag raha"
 * must not read as calm just because it also contains a calm word.
 * Multiple matches within a rule stack intensity.
 */
interface MoodRule {
  mood: Mood;
  regex: RegExp;
  /** Base intensity when matched (0-1). */
  baseIntensity: number;
}

const TEXT_RULES: MoodRule[] = [
  {
    mood: "EXCITED",
    regex: /\b(waah|wow|amazing|awesome|great|excellent|party|maza|masti|mast|khush|excited|hurray|yay|haha|lol|congrats|shukriya|dhanyavad|jhakaas|shandar|bomb|super|fab)\b|[🎉😄😊❤️🔥🙌😎]/i,
    baseIntensity: 0.8,
  },
  {
    mood: "FLIRTY",
    regex: /\b(flirt|tease|chhed|nakhra|shaitan|shona|jaan|babe|sweetie|jaanu|pyaar|ishq|mohabbat|cute|adorable|handsome|gorgeous|stunning|khubsurat|sexy|hot|jaaneman|meri jaan)\b|[😘😍😽🥰💋🌹✨]/i,
    baseIntensity: 0.7,
  },
  {
    mood: "CARING",
    regex: /\b(care|frikr|firak|patiya|support|help|madad|dekhbhaal|pyaar|love|chinta|chintā|further|aaram|rest|sambhal|dekhna|khayal|pyaar se|dekh lenge|sath hai)\b|[🫂🤗🤍🕊️💝🍵]/i,
    baseIntensity: 0.6,
  },
  {
    mood: "EMOTIONAL",
    regex: /\b(emotional|dil|heart|dil se|sincere|sach|true feeling|vulnerable|khul|dil ki|baat|dil mein|dard|pain|touching|heartfelt|rula|ansu|ansuon|bhar aaya)\b|[🥹😭❤️‍🩹🕯️💌]/i,
    baseIntensity: 0.75,
  },
  {
    mood: "HAPPY",
    regex: /\b(khush|happy|satisfied|khushi|delight|pleased|glad|pyar|love|cute|sweet|adore|shukriya|dhanyavad|acchi lag rahi|mast ho|superb)\b|[😊😌🥰😍💕🌸]/i,
    baseIntensity: 0.6,
  },
  {
    mood: "SAD",
    regex: /\b(sad|udaas|dukh|cry|roke|rokegi|rokega|broken|heartbreak|alone|lonely|miss|miss kar|tanhai|rula diya|ransi|udasi)\b|[😢😭😞😔💔🥺]/i,
    baseIntensity: 0.7,
  },
  {
    mood: "ANGRY",
    regex: /\b(gussa|angry|mad|irritate|frustrat|hate|nafrat|chilla|shout|baar|badtameez|bakhida|kat gaya|bore ho gaya|enough)\b|[😠😡🤬😤💢]/i,
    baseIntensity: 0.75,
  },
  {
    mood: "PLAYFUL",
    regex: /\b(maza|masti|mast|tease|chhed|khiladi|joke|funny|haso|laugh|fun|naughty|shaitan|sharaarat|mast-masti|timepass)\b|[😜😛😝😉🤪]/i,
    baseIntensity: 0.65,
  },
  {
    mood: "CONFUSED",
    regex: /\b(confus|uljha|uljhan|samajh nahi|kya matlab|pata nahi|dont understand|bewakoof|ghumaava|dubidha|confused ho)\b|[😕🤔😖😳]/i,
    baseIntensity: 0.5,
  },
  {
    mood: "STRESSED",
    regex: /\b(tension|stress|pareshan|confus|frustrat|worried|worry|problem|issue|failed|fail|upset|dabav|pareshani|tension hai)\b|[😰😟😟]/i,
    baseIntensity: 0.65,
  },
  {
    mood: "TIRED",
    regex: /\b(tired|thak|neend|sleepy|exhaust|bore|bored|aaram|halak|thak gayi|thak gaya|susta|susti)\b|[😴🥱]/i,
    baseIntensity: 0.6,
  },
  {
    mood: "CALM",
    regex: /\b(theek hai|thik hai|okay|fine|shanti|calm|relax|good night|sab sahi|sab theek|shant)\b|[😌🙂]/i,
    baseIntensity: 0.4,
  },
];

/** Delivery hints the TTS reads as a style instruction; NEUTRAL stays default. */
const TTS_STYLE: Record<Mood, string> = {
  EXCITED: "Say this with bright, energetic excitement and a smile in your voice:",
  FLIRTY: "Say this with a light, teasing, charming tone at a smooth medium pace. Sound playfully amused and warm:",
  CARING: "Say this softly, warmly, and gently at a relaxed pace. Sound attentive, protective, and reassuring:",
  EMOTIONAL: "Say this sincerely and from the heart at a slightly slower, intimate pace. Keep warmth steady and genuine:",
  HAPPY: "Say this warmly, clearly, and positively with upbeat energy:",
  SAD: "Say this gently, softly, and slowly with quiet empathy:",
  ANGRY: "Say this firmly, clearly, and directly with controlled intensity:",
  PLAYFUL: "Say this briskly and cheerfully with bright energy and light humor:",
  CONFUSED: "Say this gently, as if asking for clarification with a soft tilt:",
  STRESSED: "Say this steady, calm, and grounding to help ease tension:",
  TIRED: "Say this calmly and softly at a slow, unhurried pace:",
  CALM: "Say this smoothly, evenly, unhurried, and peacefully:",
  NEUTRAL: "Say this naturally, clearly, and conversationally:",
};

/**
 * The tag vocabulary matches FAST_VOICE_CONFIG, which already tells the model
 * never to read `[MOOD ADAPTER: ...]` aloud — so the cue can be blunt about
 * how to behave instead of hinting.
 */
const MOOD_CUE: Record<Mood, string> = {
  EXCITED:
    "[MOOD ADAPTER: EXCITED] User's voice is elevated and he is enjoying this. Match the energy: be lively and playful, celebrate with him ('Arre waah!', 'Ekdum jhakaas!'), keep sentences quick, and never bring the mood down.",
  FLIRTY:
    "[MOOD ADAPTER: FLIRTY] User is in a playful, charming mood. Speak with a light, teasing, charming tone at a smooth medium pace. Sound playfully amused and warm. Keep it fun, smooth, and tasteful — never cheesy or pushy.",
  CARING:
    "[MOOD ADAPTER: CARING] User needs warmth and support. Speak softly, warmly, and gently at a relaxed pace. Sound attentive, protective, and reassuring. Check in gently, validate feelings, and offer calm support.",
  EMOTIONAL:
    "[MOOD ADAPTER: EMOTIONAL] User is sharing something heartfelt. Speak sincerely and from the heart at a slightly slower, intimate pace. Keep warmth steady and genuine. Speak from the heart.",
  HAPPY:
    "[MOOD ADAPTER: HAPPY] User sounds content and cheerful. Respond with warm affection, gentle joy, and a smile in your voice. Keep it sweet and uplifting.",
  SAD:
    "[MOOD ADAPTER: SAD] User sounds sad or upset. Lead with soft empathy — acknowledge their feeling gently, keep your tone tender and caring, offer comfort without being pushy, and speak slowly.",
  ANGRY:
    "[MOOD ADAPTER: ANGRY] User sounds angry or frustrated. Stay calm and firm, don't argue back, acknowledge their frustration in one short line, and offer to help resolve it.",
  PLAYFUL:
    "[MOOD ADAPTER: PLAYFUL] User is in a fun, teasing mood. Match their energy with light banter, a little wit, and a playful tone — keep it cheerful and not too serious.",
  CONFUSED:
    "[MOOD ADAPTER: CONFUSED] User sounds unsure or confused. Explain gently, keep things simple and clear, ask what they need help with, and don't overwhelm them.",
  STRESSED:
    "[MOOD ADAPTER: STRESSED] User sounds tense or upset. Lead with empathy — acknowledge what he is feeling in one warm line before answering, keep the reply short and grounded, reassure instead of lecturing, and no jokes at his expense.",
  TIRED:
    "[MOOD ADAPTER: TIRED] User is low-energy or sleepy. Warm and slow: soften your delivery, keep replies to a line or two, offer to take work off him rather than asking him to do things, and never sound demanding.",
  CALM:
    "[MOOD ADAPTER: CALM] User is settled. Keep a standard friendly tone — easy, natural, companionable, no over-the-top energy.",
  NEUTRAL:
    "[MOOD ADAPTER: CASUAL] Standard friendly tone — crisp, natural, warm, witty.",
};

let textOverride: MoodState | null = null;
let lastLoggedMood: Mood | null = null;
let lastReturnedState: MoodState | null = null;
const listeners = new Set<(state: MoodState) => void>();

/** Matches a mood word or emoji in what the user wrote or said, with intensity. */
export function detectTextMood(raw: string): MoodState | null {
  const text = raw.toLowerCase();
  let best: MoodState | null = null;

  for (const rule of TEXT_RULES) {
    const matches = text.match(rule.regex);
    if (!matches) continue;
    // Stack intensity: more matches = higher intensity, capped at 1
    const intensity = Math.min(1, rule.baseIntensity + (matches.length - 1) * 0.05);
    const candidate: MoodState = { mood: rule.mood, intensity, source: "text", _at: Date.now() };
    if (!best || intensity > best.intensity) best = candidate;
  }
  return best;
}

/** Backward-compatible: returns just the mood string. */
export function detectTextMoodString(raw: string): Mood | null {
  return detectTextMood(raw)?.mood ?? null;
}

/** Returns the current mood state. Memoized to avoid React re-render loops. */
export function getMood(): MoodState {
  if (textOverride && Date.now() - textOverride._at < TEXT_OVERRIDE_MS) {
    if (lastReturnedState && lastReturnedState.mood === textOverride.mood && lastReturnedState.intensity === textOverride.intensity) {
      return lastReturnedState;
    }
    lastReturnedState = textOverride;
    return textOverride;
  }
  const acoustic = acousticMoodService.classifyAcousticMood();
  const candidate: MoodState = { mood: acoustic, intensity: 0.5, source: "acoustic", _at: Date.now() };
  if (lastReturnedState && lastReturnedState.mood === acoustic && lastReturnedState.intensity === 0.5) {
    return lastReturnedState;
  }
  lastReturnedState = candidate;
  return candidate;
}

/** Backward-compatible: returns just the mood string. */
export function getMoodString(): Mood {
  return getMood().mood;
}

/** Feed every user line here (typed and transcribed) before it reaches AI. */
export function recordUserText(text: string): void {
  const detected = detectTextMood(text);
  if (detected) {
    textOverride = { ...detected, _at: Date.now() };
  }
  syncMood();
}

/**
 * Re-reads the mood and notifies subscribers only when it actually changed,
 * so the stage does not re-render on every 100 ms mic frame.
 */
export function syncMood(): void {
  const state = getMood();
  if (state.mood === lastLoggedMood) return;

  lastLoggedMood = state.mood;
  appendLog(state.mood, state.intensity);
  for (const listener of listeners) listener(state);
}

export function subscribeMood(listener: (state: MoodState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Style instruction for Gemini TTS; "" keeps the default delivery. */
export function getTtsStylePrefix(): string {
  return TTS_STYLE[getMood().mood];
}

/** Mood line injected into the text-chat system instruction. */
export function getMoodCue(): string {
  return MOOD_CUE[getMood().mood];
}

/** Returns current mood with intensity for the visual awareness turn. */
export function getVisionMood(): string {
  const state = getMood();
  const level = state.intensity > 0.7 ? "high" : state.intensity > 0.4 ? "medium" : "low";
  return `${state.mood} (${level} intensity)`;
}

function appendLog(mood: Mood, intensity: number): void {
  const log = readLog();
  if (log[log.length - 1]?.mood === mood) return;
  log.push({ mood, at: Date.now(), intensity });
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
Today so far: ${pattern} (${entries.length} mood changes). Path: ${path}. Right now he sounds ${now.mood}.
If his mood shifted recently, acknowledge it in one short warm line (for example: "Thak gaye the na, ab energy aa gayi?") and then match your tone to how he sounds now — lift him up if it is low, stay gentle when he is tired.`;
}

/** Resets all module-level mood state. For test isolation only. */
export function resetForTesting(): void {
  textOverride = null;
  lastLoggedMood = null;
  lastReturnedState = null;
  listeners.clear();
  try {
    localStorage.removeItem(LOG_STORAGE_KEY);
  } catch {
    // ignore
  }
}
