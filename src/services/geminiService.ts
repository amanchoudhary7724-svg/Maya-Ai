import { GoogleGenAI, ThinkingLevel, type ThinkingConfig, Type } from "@google/genai";
import { getCurrentMode, getSystemPrompt, buildSystemInstruction, RelationshipMode } from "./relationshipService";
import {
  mutatePrompt,
  mutateTheme,
  mutatePersonality,
  registerVoiceMacro,
  resetModifications,
} from "./selfModificationService";
import { legacyChatWithFailover, type ChatTurnOptions } from "./aiRouter";
import { decodePcmAudio } from "../utils/audioUtils";

export interface ChatHistoryMessage {
  sender: "user" | "maya";
  text: string;
}

/**
 * Function declarations (tools) exposed to the model.
 * The model can call these to mutate Maya's own behavior at runtime.
 */
export const PHONE_AGENT_TOOLS = [
  {
    name: "self_modify",
    description:
      "Mutate Maya's own internal behavior, styling, personality tone, or register custom automation macros at runtime.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        mutationType: {
          type: Type.STRING,
          enum: ["THEME", "PERSONALITY", "PROMPT", "ADD_MACRO", "RESET"],
          description: "Type of mutation to perform",
        },
        parameters: {
          type: Type.OBJECT,
          description: "Key-value pairs corresponding to the mutation",
          properties: {
            accentColor: { type: Type.STRING, description: "CSS color for theme accent" },
            bgDark: { type: Type.STRING, description: "CSS color for dark background" },
            glowIntensity: { type: Type.NUMBER, description: "Glow intensity 0-1" },
            humor: { type: Type.NUMBER, description: "Humor level 0-1" },
            slangLevel: { type: Type.NUMBER, description: "Slang level 0-1" },
            warmth: { type: Type.NUMBER, description: "Warmth level 0-1" },
            replyLength: { type: Type.STRING, enum: ["short", "detailed"] },
            patch: { type: Type.STRING, description: "System prompt patch to append/replace" },
            triggerPhrase: { type: Type.STRING, description: "Voice trigger for custom macro" },
            steps: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  action: { type: Type.STRING },
                  target: { type: Type.STRING },
                  payload: { type: Type.OBJECT },
                },
                required: ["action"],
              },
              description: "Array of action steps for the macro",
            },
          },
        },
        confirmationVoice: {
          type: Type.STRING,
          description: "Natural Hinglish confirmation of what was mutated",
        },
      },
      required: ["mutationType", "parameters", "confirmationVoice"],
    },
  },
];

/**
 * SessionManager owns one long-lived Gemini chat session. `reset()` tears it
 * down so context never leaks across conversations or user-initiated resets.
 */
class SessionManager {
  private session: any | null = null;
  private sessionMode: RelationshipMode | null = null;

  async getSession(history: ChatHistoryMessage[]): Promise<any> {
    const mode = getCurrentMode();
    // A cached chat keeps its original system instruction. Rebuild when the
    // user picks another personality so the matching persona is injected.
    if (this.session && this.sessionMode === mode) return this.session;

    this.reset();

    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      throw new Error("Gemini API key is missing. Open Settings (⚙️) and add your key.");
    }

    const ai = new GoogleGenAI({ apiKey });
    const recentHistory = history.slice(-20);
    const formattedHistory: Array<{
      role: string;
      parts: Array<{ text: string }>;
    }> = [];

    let currentRole = "";
    let currentText = "";

    for (const msg of recentHistory) {
      const role = msg.sender === "user" ? "user" : "model";
      if (role === currentRole) {
        currentText += "\n" + msg.text;
      } else {
        if (currentRole !== "") {
          formattedHistory.push({ role: currentRole, parts: [{ text: currentText }] });
        }
        currentRole = role;
        currentText = msg.text;
      }
    }

    if (currentRole !== "") {
      formattedHistory.push({ role: currentRole, parts: [{ text: currentText }] });
    }

    if (formattedHistory.length > 0 && formattedHistory[0].role !== "user") {
      formattedHistory.shift();
    }

    this.session = ai.chats.create({
      model: "gemini-3.5-flash-lite",
      config: {
        systemInstruction: buildSystemInstruction(mode),
        thinkingConfig: NO_THINKING,
        tools: [{ functionDeclarations: PHONE_AGENT_TOOLS }],
      },
      history: formattedHistory,
    });
    this.sessionMode = mode;

    return this.session;
  }

  /** Drop the underlying Gemini session so the next turn starts fresh. */
  reset(): void {
    this.session = null;
    this.sessionMode = null;
  }
}

export const mayaSession = new SessionManager();
export const NO_THINKING: ThinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };

/** Tear down the shared session explicitly (user reset, logout, sleep, etc.). */
export function resetMayaSession(): void {
  mayaSession.reset();
}

export function isGeminiQuotaError(error: any): boolean {
  const code = error?.error?.code ?? error?.code;
  const status = error?.error?.status ?? error?.status;
  const raw = String(error?.error?.message ?? error?.message ?? error ?? "");
  return code === 429 || status === "RESOURCE_EXHAUSTED" || /RESOURCE_EXHAUSTED|quota/i.test(raw);
}

export function describeChatError(error: any): string {
  const errMsg = (error?.message || String(error || "")).slice(0, 120);
  if (!getGeminiApiKey()) {
    return "Gemini API key nahi hai. Settings (⚙️) → Gemini API Key add karo.";
  }
  const activeMode = getCurrentMode();
  const fallbackName =
    activeMode === "girlfriend" ? "babe" : activeMode === "daughter" ? "Papa" : "Sir";
  return `Uff, mera dimaag kharab ho gaya hai (${errMsg}). Try again later, ${fallbackName}.`;
}

const TTS_RATE_MIN = 0.5;
const TTS_RATE_MAX = 2.0;

export function clampTtsRate(rate: number): number {
  return Math.min(Math.max(rate, TTS_RATE_MIN), TTS_RATE_MAX);
}

/**
 * Formats a TTS error into a human-friendly Hindi/English string.
 * Template literals are carefully escaped so no unbalanced braces or quotes
 * leak into the rendered output.
 */
export function formatTtsError(error: unknown): string {
  const e: any = error as any;
  const raw = String(e?.error?.message ?? e?.message ?? error ?? "")
    .replace(/\s+/g, " ")
    .trim();

  if (isGeminiQuotaError(e)) {
    const t = raw.match(/Please retry in\s+([\d.]+)([hms])/i);
    const when = t ? `, ~${Math.round(parseFloat(t[1]))}${t[2]} baad reset` : "";
    return `Gemini TTS free-tier quota khatam (saare free voice models)${when}.`;
  }

  if (
    e?.error?.code === 401 ||
    e?.error?.code === 403 ||
    /API key|API_KEY|UNAUTHENTICATED|PERMISSION_DENIED/i.test(raw)
  ) {
    return "Gemini API key galat ya expired hai — Settings (⚙️) me jaake dobara save karo.";
  }

  const detail = raw ? `: ${raw.slice(0, 110)}` : "";
  return `Maya ki voice generate nahi hui${detail}. Text reply phir bhi milega.`;
}

export function getGeminiApiKey(): string {
  if (typeof window !== "undefined") {
    const stored = localStorage.getItem("maya_gemini_api_key");
    if (stored && stored.trim()) return stored.trim();
  }
  const envKey =
    typeof process !== "undefined" && process.env
      ? process.env.GEMINI_API_KEY
      : "";
  return (envKey || "").trim();
}

/* ------------------------------------------------------------------
 * Shared TTS state
 * ------------------------------------------------------------------ */

let lastTtsError: string | null = null;

const SAVED_TTS_MODEL_KEY = "maya_last_healthy_tts_model";
const DEFAULT_TTS_MODEL = "gemini-3.1-flash-tts-preview";

function readSavedTtsModel(): string {
  if (typeof window === "undefined") return DEFAULT_TTS_MODEL;
  try {
    return localStorage.getItem(SAVED_TTS_MODEL_KEY) || DEFAULT_TTS_MODEL;
  } catch {
    return DEFAULT_TTS_MODEL;
  }
}

// Model that last produced audio, remembered across reloads. `gemini-3.8` is
// quota-limited most of the time; without this the first chunk after every
// reload pays an extra 429 round-trip before falling back.
let preferredTtsModel = readSavedTtsModel();

function rememberTtsModel(model: string): void {
  preferredTtsModel = model;
  try {
    localStorage.setItem(SAVED_TTS_MODEL_KEY, model);
  } catch {
    // Private mode / blocked storage: the in-memory preference still applies.
  }
}

function orderedTtsModels(): string[] {
  const preferred = TTS_MODELS.includes(preferredTtsModel)
    ? preferredTtsModel
    : DEFAULT_TTS_MODEL;
  return [
    preferred,
    ...TTS_MODELS.filter((model) => model !== preferred),
  ];
}

export async function getMayaResponse(
  prompt: string,
  history: ChatHistoryMessage[] = []
): Promise<string> {
  return legacyChatWithFailover({ prompt, history });
}

/** Executes a self_modify function call and returns the confirmation message. */
export async function executeSelfModifyCall(call: any): Promise<string> {
  const { mutationType, parameters, confirmationVoice } = call.args;
  try {
    switch (mutationType) {
      case "THEME":
        mutateTheme({
          accentColor: parameters.accentColor,
          bgDark: parameters.bgDark,
          glowIntensity: parameters.glowIntensity,
        });
        break;
      case "PERSONALITY":
        mutatePersonality({
          humor: parameters.humor,
          slangLevel: parameters.slangLevel,
          warmth: parameters.warmth,
          replyLength: parameters.replyLength,
        });
        break;
      case "PROMPT":
        mutatePrompt(parameters.patch || "");
        break;
      case "ADD_MACRO":
        if (parameters.triggerPhrase && parameters.steps) {
          registerVoiceMacro(parameters.triggerPhrase, parameters.steps);
        }
        break;
      case "RESET":
        resetModifications();
        break;
    }
    return confirmationVoice || `Done! ${mutationType} updated.`;
  } catch (error) {
    console.error("Self-modify execution failed:", error);
    return `Arre, ${mutationType} change karne me dikkat aayi: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function getMayaResponseStream(
  prompt: string,
  history: ChatHistoryMessage[] = [],
  onDelta?: (accumulated: string) => void,
  turn?: ChatTurnOptions
): Promise<string> {
  return legacyChatWithFailover({ prompt, history, onDelta, ...(turn ?? {}) });
}

/**
 * Generates one-shot TTS audio via Gemini. Returns a base64 audio string or
 * `null` on any failure (including 429 quota exhaustion), so the caller can
 * surface the failure instead of falling back to a robotic system voice.
 */
export async function getMayaAudio(
  text: string,
  mode?: RelationshipMode,
  voiceNameOverride?: string
): Promise<string | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    lastTtsError = "Gemini API key missing";
    return null;
  }

  const ai = new GoogleGenAI({ apiKey });
  const voiceName = voiceNameOverride || voiceForMode(mode || getCurrentMode());
  let quotaError: unknown = null;
  let lastError: unknown = null;

  for (const model of orderedTtsModels()) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ parts: [{ text }] }],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
        },
      });
      // Audio can land in any part (text/thought parts come first sometimes);
      // checking only parts[0] treated valid audio as "no audio" and burned
      // another fallback round-trip.
      const parts = response.candidates?.[0]?.content?.parts || [];
      const data =
        parts.find((part) => part.inlineData?.data)?.inlineData?.data || null;
      if (data) {
        lastTtsError = null;
        rememberTtsModel(model);
        return data;
      }
      lastError = new Error(`${model} ne koi audio return nahi ki`);
    } catch (error) {
      console.error(`TTS Error (${model}):`, error);
      if (isGeminiQuotaError(error) && !quotaError) quotaError = error;
      lastError = error;
    }
  }

  lastTtsError = formatTtsError(quotaError ?? lastError);
  return null;
}

// Streaming TTS is probed once per session: when the models reject it, every
// later sentence goes straight to the non-streaming path instead of paying for
// the same failed request first.
let streamTtsAvailable: boolean | null = null;

/**
 * Streams one sentence as ordered PCM16 chunks. Falls back to the one-shot
 * `getMayaAudio` request when streaming is unavailable, so callers always get
 * playable audio (or nothing when TTS quota is exhausted).
 */
export async function* streamMayaAudio(
  text: string,
  mode?: RelationshipMode,
  voiceNameOverride?: string
): AsyncGenerator<ArrayBuffer, void, unknown> {
  const apiKey = getGeminiApiKey();

  if (apiKey && streamTtsAvailable !== false) {
    const ai = new GoogleGenAI({ apiKey });
    const voiceName = voiceNameOverride || voiceForMode(mode || getCurrentMode());

    for (const model of orderedTtsModels()) {
      let yielded = false;
      try {
        const stream = await ai.models.generateContentStream({
          model,
          contents: [{ parts: [{ text }] }],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
          },
        });

        for await (const chunk of stream) {
          const parts = chunk.candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            const data = part.inlineData?.data;
            if (!data) continue;
            const pcm = decodePcmAudio(data);
            if (pcm.byteLength === 0) continue;
            yielded = true;
            yield pcm;
          }
        }

        if (yielded) {
          streamTtsAvailable = true;
          lastTtsError = null;
          rememberTtsModel(model);
          return;
        }
      } catch (error) {
        console.error(`TTS stream error (${model}):`, error);
        // Part of the sentence already played; retrying would repeat it.
        if (yielded) return;
      }
    }

    streamTtsAvailable = false;
  }

  const audio = await getMayaAudio(text, mode, voiceNameOverride);
  if (!audio) return;
  const pcm = decodePcmAudio(audio);
  if (pcm.byteLength > 0) yield pcm;
}

export function voiceForMode(mode?: RelationshipMode): string {
  if (mode === "girlfriend" || mode === "daughter") return "Leda";
  return "Kore";
}

const TTS_MODELS = [
  "gemini-3.8-flash-tts",
  "gemini-3.1-flash-tts-preview",
  "gemini-2.5-flash-preview-tts",
];

export function setTtsError(reason: string | null): void {
  lastTtsError = reason;
}

/** One-line banner shown when Gemini produced no audio; Maya stays silent. */
export function describeTtsFailure(reason: string): string {
  return `${reason} Maya bina awaaz ke text me jawab de rahi hai.`;
}

export function getTtsFailure(): string | null {
  return lastTtsError ? describeTtsFailure(lastTtsError) : null;
}
