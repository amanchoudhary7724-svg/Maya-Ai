/**
 * Self-Modification & Self-Healing Engine for Maya Assistant.
 * Allows runtime mutation of prompt, theme, personality, and custom workflows.
 */

import { DEFAULT_GEMINI_MODEL } from "./aiProviderService";
import { GoogleGenAI } from "@google/genai";

export interface ThemeOverrides {
  accentColor: string;
  bgDark: string;
  glowIntensity: number;
}

export interface PersonalityWeights {
  humor: number;
  slangLevel: number;
  warmth: number;
  replyLength: "short" | "detailed";
}

export interface CustomWorkflowStep {
  action: string;
  target?: string;
  payload?: Record<string, any>;
}

export interface SelfModificationConfig {
  customSystemPromptPatch: string;
  themeOverrides: ThemeOverrides;
  personalityWeights: PersonalityWeights;
  registeredCustomWorkflows: Record<string, CustomWorkflowStep[]>;
}

const CONFIG_KEY = "maya_dynamic_config";
const FACTORY_THEME: ThemeOverrides = {
  accentColor: "#22d3ee",
  bgDark: "#030712",
  glowIntensity: 0.5,
};

const FACTORY_PERSONALITY: PersonalityWeights = {
  humor: 0.5,
  slangLevel: 0.6,
  warmth: 0.7,
  replyLength: "short",
};

const DEFAULT_CONFIG: SelfModificationConfig = {
  customSystemPromptPatch: "",
  themeOverrides: FACTORY_THEME,
  personalityWeights: FACTORY_PERSONALITY,
  registeredCustomWorkflows: {},
};

function readConfig(): SelfModificationConfig {
  if (typeof window === "undefined") return structuredClone(DEFAULT_CONFIG);
  try {
    const stored = localStorage.getItem(CONFIG_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        themeOverrides: { ...FACTORY_THEME, ...parsed.themeOverrides },
        personalityWeights: { ...FACTORY_PERSONALITY, ...parsed.personalityWeights },
      };
    }
  } catch {
    // Corrupted storage — fall back to defaults
  }
  return structuredClone(DEFAULT_CONFIG);
}

function writeConfig(config: SelfModificationConfig): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Private mode / blocked storage — in-memory still works
  }
}

/** Applies theme overrides to CSS root variables on <html> element. */
function applyThemeToDOM(theme: ThemeOverrides): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement.style;
  root.setProperty("--accent-color", theme.accentColor);
  root.setProperty("--bg-dark", theme.bgDark);
  root.setProperty("--glow-intensity", String(theme.glowIntensity));
}

/** Applies personality weights to CSS variables for potential UI consumption. */
function applyPersonalityToDOM(weights: PersonalityWeights): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement.style;
  root.setProperty("--personality-humor", String(weights.humor));
  root.setProperty("--personality-slang", String(weights.slangLevel));
  root.setProperty("--personality-warmth", String(weights.warmth));
  root.setProperty("--personality-reply-length", weights.replyLength);
}

/** Initializes DOM variables from stored config on load. */
export function initSelfModificationDOM(): void {
  const config = readConfig();
  applyThemeToDOM(config.themeOverrides);
  applyPersonalityToDOM(config.personalityWeights);
}

/** Returns the current dynamic config. */
export function getSelfModificationConfig(): SelfModificationConfig {
  return readConfig();
}

/** Mutates the custom system prompt patch and persists it. */
export function mutatePrompt(patch: string): void {
  const config = readConfig();
  config.customSystemPromptPatch = patch;
  writeConfig(config);
}

/** Mutates theme overrides and applies to DOM immediately. */
export function mutateTheme(theme: Partial<ThemeOverrides>): void {
  const config = readConfig();
  config.themeOverrides = { ...config.themeOverrides, ...theme };
  writeConfig(config);
  applyThemeToDOM(config.themeOverrides);
}

/** Mutates personality weights and applies to DOM immediately. */
export function mutatePersonality(weights: Partial<PersonalityWeights>): void {
  const config = readConfig();
  config.personalityWeights = { ...config.personalityWeights, ...weights };
  writeConfig(config);
  applyPersonalityToDOM(config.personalityWeights);
}

/** Registers a custom voice macro (multi-step workflow) under a trigger phrase. */
export function registerVoiceMacro(
  triggerPhrase: string,
  steps: CustomWorkflowStep[]
): void {
  const config = readConfig();
  config.registeredCustomWorkflows[triggerPhrase.toLowerCase().trim()] = steps;
  writeConfig(config);
}

/** Removes a registered voice macro. */
export function removeVoiceMacro(triggerPhrase: string): void {
  const config = readConfig();
  delete config.registeredCustomWorkflows[triggerPhrase.toLowerCase().trim()];
  writeConfig(config);
}

/** Returns all registered custom workflows. */
export function getCustomWorkflows(): Record<string, CustomWorkflowStep[]> {
  return readConfig().registeredCustomWorkflows;
}

/** Resets all modifications to factory defaults. */
export function resetModifications(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(CONFIG_KEY);
  } catch {
    // ignore
  }
  applyThemeToDOM(FACTORY_THEME);
  applyPersonalityToDOM(FACTORY_PERSONALITY);
}

/** Generates a dynamic personality instruction block for the system prompt. */
export function buildPersonalityInstruction(): string {
  const weights = readConfig().personalityWeights;
  const lengthHint =
    weights.replyLength === "detailed"
      ? "Allow slightly longer replies (2-3 sentences) when the topic needs depth."
      : "Keep replies ultra-short (1 sentence max).";
  const humorHint =
    weights.humor > 0.7
      ? "Add frequent wit, playful jokes, and light teasing."
      : weights.humor > 0.3
      ? "Sprinkle occasional dry humor where it fits naturally."
      : "Stay mostly straight; rare light wit only.";
  const slangHint =
    weights.slangLevel > 0.7
      ? "Heavy natural Hinglish slang (yaar, bhai, mast, bakwas, jhakaas)."
      : weights.slangLevel > 0.3
      ? "Moderate Hinglish slang mixed with standard words."
      : "Mostly standard Hindi/English with minimal slang.";
  const warmthHint =
    weights.warmth > 0.7
      ? "Very warm, affectionate, emotionally expressive."
      : weights.warmth > 0.3
      ? "Friendly and caring tone."
      : "Professional but polite; limited emotional expression.";

  return `
=== DYNAMIC PERSONALITY TUNING (Auto-generated from self-modification) ===
${lengthHint}
${humorHint}
${slangHint}
${warmthHint}
`.trim();
}

/** Self-healing: prompts Gemini to suggest a fix for a runtime error. */
export async function healRuntimeError(
  apiKey: string,
  failingAction: string,
  errorMsg: string,
  currentConfig: SelfModificationConfig
): Promise<string> {
  if (!apiKey || !apiKey.trim()) {
    return "No API key available for self-healing.";
  }

  const ai = new GoogleGenAI({ apiKey });

  const healPrompt = `
Maya's Android automation just failed.
Action attempted: ${failingAction}
Error: ${errorMsg}

Current self-modification config:
- Theme: ${JSON.stringify(currentConfig.themeOverrides)}
- Personality: ${JSON.stringify(currentConfig.personalityWeights)}
- Custom workflows: ${Object.keys(currentConfig.registeredCustomWorkflows).join(", ") || "none"}

You are Maya's self-healing subsystem. Suggest ONE concrete fix:
- If selector failed: suggest a more robust selector pattern.
- If timeout: suggest increasing wait time.
- If model endpoint unhealthy: suggest marking it unhealthy.
- If permission: suggest the missing permission.
Return ONLY the fix description in one sentence. No markdown, no extra text.
`.trim();

  try {
    const response = await ai.models.generateContent({
      model: DEFAULT_GEMINI_MODEL,
      contents: [{ role: "user", parts: [{ text: healPrompt }] }],
      config: { temperature: 0.3, maxOutputTokens: 256 },
    });
    return response.text?.trim() || "Could not determine a fix.";
  } catch (error) {
    console.error("Self-healing failed:", error);
    return `Self-healing error: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Applies a self-healing fix suggestion (e.g., marks a model as unhealthy). */
export function applyHealingFix(fix: string): void {
  // This can be extended to parse structured fixes and mutate config
  // For now, we log it so the user/assistant knows what was suggested
  console.log("[Self-Healing Fix Applied]:", fix);
}