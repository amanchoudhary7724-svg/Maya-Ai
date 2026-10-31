// Zero-latency conversational openers. These never touch Gemini/NVIDIA: the
// reply is committed to the transcript immediately and spoken in the
// background using cached audio, so a greeting feels instant even on a slow network.

export const INSTANT_GREETING_REPLY = "Hello! Haan bolo, kya help karoon?";
export const INSTANT_SUNO_REPLY = "Haan, sun rahi hoon.";
export const INSTANT_MAYA_REPLY = "Haan, main Maya hoon.";
export const INSTANT_NAMASTE_REPLY = "Namaste! Kaise ho?";

/**
 * Bare greetings rotate through these so "hi" never lands on the same line
 * twice in a row. Every entry must be a key of the clip table in
 * instantAudioCache, or the reply silently costs a TTS round-trip.
 */
const GREETING_REPLIES: readonly string[] = [
  INSTANT_GREETING_REPLY,
  INSTANT_NAMASTE_REPLY,
  INSTANT_MAYA_REPLY,
];
let greetingCursor = 0;

/**
 * Returns a natural local reply for a bare greeting ("hi", "hello", "maya", "suno"),
 * or null when the text contains anything else (so commands still reach AI).
 */
export function getInstantLocalReply(raw: string): string | null {
  const text = raw
    .toLowerCase()
    .replace(/[.!?,]+$/g, "")
    .trim();
  const match = text.match(
    /^(hi+|hello+|hey+|namaste|maya|suno|yo|oye)(?:\s+(?:maya|there|yaar|bro|dost|sir))?$/
  );
  if (!match) return null;

  const word = match[1];
  if (word === "namaste") return INSTANT_NAMASTE_REPLY;
  if (word === "suno") return INSTANT_SUNO_REPLY;
  if (word === "maya") return INSTANT_MAYA_REPLY;
  return GREETING_REPLIES[greetingCursor++ % GREETING_REPLIES.length];
}
