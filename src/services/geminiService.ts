import { GoogleGenAI, Type, type ThinkingConfig } from "@google/genai";
import {
  loadProviderConfig,
  isGeminiQuotaError,
  isPermanentError,
  isRetryableError,
  type AIProviderResponse,
  type ChatMessage,
  type ChatTurnOptions,
  type ToolDefinition,
} from "./aiProviderService";
import { buildSystemInstruction, getCurrentMode, type RelationshipMode } from "./relationshipService";
import {
  mutatePrompt,
  mutateTheme,
  mutatePersonality,
  registerVoiceMacro,
  resetModifications,
} from "./selfModificationService";
import { getTtsStylePrefix } from "./moodService";
import { decodePcmAudio } from "../utils/audioUtils";
import type { MutationRequest } from "./advancedSelfModificationService";

/**
 * Gemini TTS takes delivery style from the prompt itself, so the current mood
 * rides ahead of the sentence, followed by the chosen personality's voice.
 */
const MODE_VOICE: Record<RelationshipMode, string> = {
  assistant: "in a poised, respectful, composed voice",
  girlfriend: "in a soft, affectionate, expressive voice",
  teacher: "in a warm, patient, encouraging voice",
  daughter: "in a bright, childlike, giggly voice",
};

function speakInMood(text: string): string {
  const moodStyle = getTtsStylePrefix().replace(/:$/, "");
  const style = [moodStyle, MODE_VOICE[getCurrentMode()]]
    .filter(Boolean)
    .join(", ");
  return style ? `${style}: ${text}` : text;
}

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
  {
    name: "build_website",
    description:
      "Build a complete website for the user — a gym site, portfolio, e-commerce site, or any web application. Generates HTML with Tailwind, GSAP, Three.js, and opens it.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description: "What the website is about (e.g., 'gym', 'portfolio', 'e-commerce', 'restaurant')",
        },
        style: {
          type: Type.STRING,
          description: "Design style or specific requirements (optional)",
        },
      },
      required: ["topic"],
    },
  },
  {
    name: "advanced_self_modify",
    description:
      "Advanced self-modification: modify Maya's own source code, create new skills, apply/remove skills, rollback changes, or self-heal failing code. Use this when the user asks Maya to change her own code, add a new capability/skill, fix a bug, or upgrade herself.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        mutationType: {
          type: Type.STRING,
          enum: [
            "CODE_MODIFY",
            "CREATE_SKILL",
            "APPLY_SKILL",
            "REMOVE_SKILL",
            "ROLLBACK",
            "SELF_HEAL",
            "THEME",
            "PERSONALITY",
            "PROMPT",
            "ADD_MACRO",
            "RESET",
          ],
          description: "Type of advanced mutation to perform",
        },
        parameters: {
          type: Type.OBJECT,
          description: "Key-value pairs corresponding to the mutation",
          properties: {
            filePath: { type: Type.STRING, description: "Source file path to modify (e.g., src/services/selfModificationService.ts)" },
            newContent: { type: Type.STRING, description: "New full file content for CODE_MODIFY" },
            description: { type: Type.STRING, description: "Human-readable description of the change" },
            id: { type: Type.STRING, description: "Skill ID (auto-generated if omitted)" },
            name: { type: Type.STRING, description: "Skill name" },
            matchPattern: { type: Type.STRING, description: "Regex pattern string the skill matches against user text" },
            code: { type: Type.STRING, description: "Full skill source code (TypeScript)" },
            source: { type: Type.STRING, enum: ["maya", "user"], description: "Who created the skill" },
            skillId: { type: Type.STRING, description: "ID of the skill to apply/remove/update" },
            active: { type: Type.BOOLEAN, description: "Whether to activate or deactivate the skill" },
            changeId: { type: Type.STRING, description: "ID of the change to rollback" },
            targetVersion: { type: Type.NUMBER, description: "Version number to rollback to" },
            failingAction: { type: Type.STRING, description: "The action that failed (for SELF_HEAL)" },
            errorMsg: { type: Type.STRING, description: "The error message (for SELF_HEAL)" },
            currentContent: { type: Type.STRING, description: "Current file content (for SELF_HEAL)" },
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
          description: "Natural Hinglish confirmation of what was changed",
        },
      },
      required: ["mutationType", "parameters", "confirmationVoice"],
    },
  },
];

/** True when Gemini rejected the key itself (401/403), so retrying is pointless. */
export function isGeminiAuthError(error: unknown): boolean {
  const e: any = error;
  const raw = String(e?.error?.message ?? e?.message ?? error ?? "");
  return (
    e?.error?.code === 401 ||
    e?.error?.code === 403 ||
    e?.code === 401 ||
    e?.status === 401 ||
    /API key|API_KEY|UNAUTHENTICATED|PERMISSION_DENIED/i.test(raw)
  );
}

export function describeChatError(error: any): string {
  const errMsg = (error?.message || String(error || "")).slice(0, 120);
  if (!getGeminiApiKey() || isGeminiAuthError(error)) {
    return "Gemini API key galat ya missing hai. Settings (⚙️) me sahi key daalo.";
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

  if (isGeminiAuthError(e)) {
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

/** Executes an advanced_self_modify function call and returns the confirmation message. */
export async function executeAdvancedMutationCall(call: any): Promise<string> {
  const { mutationType, parameters, confirmationVoice } = call.args;
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return "Gemini API key nahi hai. Settings (⚙️) me key add karein taaki Maya khud ko modify kar sake.";
  }

  const { executeAdvancedMutation } = await import("./advancedSelfModificationService");

  const request: MutationRequest = {
    mutationType,
    parameters,
    confirmationVoice: confirmationVoice || "Done.",
  };

  try {
    const result = await executeAdvancedMutation(request, apiKey);
    if (result.success) {
      return result.message || confirmationVoice || "Change apply kar diya.";
    }
    return `Advanced self-modification fail hui: ${result.message}`;
  } catch (error) {
    console.error("Advanced self-modify execution failed:", error);
    return `Arre, advanced modification karne me dikkat aayi: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export function fastThinkingConfig(model: string): ThinkingConfig {
  if (model.startsWith("gemini-2.5")) {
    return { thinkingBudget: model.includes("pro") ? 128 : 0 };
  }
  return {};
}

export function buildGeminiHistory(messages: ChatMessage[]): Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> {
  const history: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];
  for (const msg of messages) {
    if (msg.role === "system" || !msg.content.trim()) continue;
    const role = msg.role === "user" ? "user" : "model";
    const last = history[history.length - 1];
    if (last && last.role === role) {
      last.parts[0].text += `\n${msg.content}`;
    } else {
      history.push({ role, parts: [{ text: msg.content }] });
    }
  }
  while (history.length > 0 && history[0].role !== "user") history.shift();
  while (history.length > 0 && history[history.length - 1].role !== "model") history.pop();
  return history;
}

const GEMINI_PROVIDER_TIMEOUT_MS = 60000;
const GEMINI_PROVIDER_MAX_RETRIES = 3;

function getGeminiRetryDelay(attempt: number, error: any): number {
  const raw = String(error?.error?.message ?? error?.message ?? error ?? "");
  const retryMatch = raw.match(/retry.?in\s+(\d+(?:\.\d+)?)\s*([hms])?/i);
  if (retryMatch) {
    const value = parseFloat(retryMatch[1]);
    const unit = (retryMatch[2] || "s").toLowerCase();
    const multipliers: Record<string, number> = { h: 3600000, m: 60000, s: 1000 };
    return Math.min(Math.round(value * (multipliers[unit] || 1000)), 30000);
  }
  return Math.min(1000 * Math.pow(2, attempt) * (1 + Math.random() * 0.3), 30000);
}

/** Gemini chat provider adapter. This module never invokes the AI-Router. */
export async function executeGeminiProvider(
  messages: ChatMessage[],
  tools?: ToolDefinition[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions,
): Promise<AIProviderResponse> {
  const config = loadProviderConfig("gemini");
  if (!config.enabled || !config.apiKey) {
    throw new Error("Gemini API key not configured. Add it in Settings.");
  }

  const ai = new GoogleGenAI({ apiKey: config.apiKey });
  const model = turn?.model ?? config.defaultModel;
  const systemInstruction = buildSystemInstruction(getCurrentMode());
  const prompt = messages[messages.length - 1]?.content ?? "";
  const history = buildGeminiHistory(messages.slice(0, -1));

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= GEMINI_PROVIDER_MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_PROVIDER_TIMEOUT_MS);

    try {
      const chat = ai.chats.create({
        model,
        config: {
          systemInstruction,
          thinkingConfig: fastThinkingConfig(model),
          maxOutputTokens: turn?.maxOutputTokens ?? 120,
          temperature: turn?.temperature,
          tools: tools ? [{ functionDeclarations: tools.map((tool) => tool.function) }] : undefined,
          abortSignal: controller.signal,
        },
        history,
      });

      if (!onDelta) {
        const response = await chat.sendMessage({ message: prompt });
        clearTimeout(timer);
        const text = response.text || "";
        const toolCalls = response.functionCalls?.map((call: any) => ({
          id: call.id || crypto.randomUUID(),
          type: "function" as const,
          function: { name: call.name, arguments: JSON.stringify(call.args) },
        })) || [];
        return { text, toolCalls, provider: "gemini", model };
      }

      const stream = await chat.sendMessageStream({ message: prompt });
      let accumulated = "";
      let toolCalls: AIProviderResponse["toolCalls"] = [];
      for await (const chunk of stream) {
        if (chunk.text) {
          accumulated += chunk.text;
          onDelta(accumulated);
        }
        if (chunk.functionCalls?.length) {
          for (const call of chunk.functionCalls) {
            toolCalls.push({
              id: call.id || crypto.randomUUID(),
              type: "function",
              function: { name: call.name, arguments: JSON.stringify(call.args) },
            });
          }
        }
      }
      clearTimeout(timer);
      return { text: accumulated, toolCalls, provider: "gemini", model };
    } catch (error: any) {
      clearTimeout(timer);
      lastError = error instanceof Error ? error : new Error(String(error));
      if (isGeminiQuotaError(error)) throw error;
      if (isPermanentError(error) || attempt >= GEMINI_PROVIDER_MAX_RETRIES || !isRetryableError(error)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, getGeminiRetryDelay(attempt, error)));
    }
  }

  throw lastError || new Error("Gemini request failed after retries");
}

export async function getMayaResponseStream(
  prompt: string,
  history: ChatHistoryMessage[] = [],
  onDelta?: (accumulated: string) => void,
  turn?: ChatTurnOptions
): Promise<string> {
  const { legacyChatWithFailover } = await import("./legacyChatService");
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
        contents: [{ parts: [{ text: speakInMood(text) }] }],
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
          contents: [{ parts: [{ text: speakInMood(text) }] }],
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
  "gemini-3.1-flash-tts-preview",
  "gemini-3.8-flash-tts",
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