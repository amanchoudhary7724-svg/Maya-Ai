/**
 * AI Provider Configuration & Environment Setup
 * Centralized configuration for all AI providers (Gemini, NVIDIA NIM, Grok, OpenAI, etc.)
 */

export interface AIProviderConfig {
  name: string;
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
  availableModels: string[];
  enabled: boolean;
}

/** Provider identifiers. All providers are independent; none routes through another. */
export type ProviderId = "gemini" | "nvidia" | "grok" | "openai" | "local_llama";

/**
 * Gemini model used when a caller names none.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-flash-lite-latest";

export const DEFAULT_NVIDIA_MODELS = [
  "meta/llama-3.1-8b-instruct",
  "meta/llama-3.1-70b-instruct",
];

export const DEFAULT_GROK_MODELS = ["grok-3", "grok-2-latest"];

export const DEFAULT_OPENAI_MODELS = ["gpt-4o-mini", "gpt-4o", "gpt-3.5-turbo"];

export async function fetchAvailableNvidiaModels(apiKey?: string): Promise<string[]> {
  return DEFAULT_NVIDIA_MODELS;
}

export async function fetchAvailableGrokModels(apiKey?: string): Promise<string[]> {
  return DEFAULT_GROK_MODELS;
}

export async function fetchAvailableOpenAIModels(apiKey?: string): Promise<string[]> {
  return DEFAULT_OPENAI_MODELS;
}

export function isLocalUncensoredMode(): boolean {
  return false;
}

/** Configuration loaded from localStorage */
export const AI_PROVIDER_CONFIGS: Record<ProviderId, AIProviderConfig> = {
  gemini: {
    name: "Google Gemini",
    apiKey: "", // Loaded from localStorage at runtime
    baseUrl: "https://generativelanguage.googleapis.com",
    defaultModel: DEFAULT_GEMINI_MODEL,
    availableModels: [
      "gemini-flash-lite-latest",
      "gemini-flash-latest",
      "gemini-pro-latest",
      "gemini-3.1-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash",
      "gemini-3.8-flash",
    ],
    enabled: true,
  },
  nvidia: {
    name: "NVIDIA NIM",
    apiKey: "", // Loaded from localStorage at runtime
    baseUrl: "https://integrate.api.nvidia.com/v1",
    defaultModel: "meta/llama-3.1-8b-instruct",
    availableModels: DEFAULT_NVIDIA_MODELS,
    enabled: true,
  },
  grok: {
    name: "xAI Grok",
    apiKey: "", // Loaded from localStorage at runtime
    baseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-3",
    availableModels: DEFAULT_GROK_MODELS,
    enabled: true,
  },
  openai: {
    name: "OpenAI",
    apiKey: "", // Loaded from localStorage at runtime
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    availableModels: DEFAULT_OPENAI_MODELS,
    enabled: true,
  },
  local_llama: {
    name: "Local Llama",
    apiKey: "",
    baseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "local",
    availableModels: ["local"],
    enabled: true,
  },
};

/** Keys for localStorage persistence */
export const PROVIDER_KEYS: Record<ProviderId, string> = {
  gemini: "maya_gemini_api_key",
  nvidia: "maya_nvidia_api_key",
  grok: "maya_grok_api_key",
  openai: "maya_openai_api_key",
  local_llama: "maya_local_llama_api_key",
};

/** Loads provider config from localStorage. */
export function loadProviderConfig(provider: ProviderId): AIProviderConfig {
  const config = { ...AI_PROVIDER_CONFIGS[provider] };

  if (typeof window !== "undefined") {
    const stored = localStorage.getItem(PROVIDER_KEYS[provider]);
    if (stored && stored.trim()) {
      config.apiKey = stored.trim();
    }
    config.enabled = config.apiKey.length > 0;
  }

  return config;
}

/** Saves API key to localStorage */
export function saveProviderConfig(provider: ProviderId, apiKey: string): void {
  if (typeof window === "undefined") return;
  const key = apiKey.trim();
  if (key) {
    localStorage.setItem(PROVIDER_KEYS[provider], key);
  } else {
    localStorage.removeItem(PROVIDER_KEYS[provider]);
  }
}

/** Checks if a provider is configured and enabled */
export function isProviderConfigured(provider: ProviderId): boolean {
  const config = loadProviderConfig(provider);
  return config.enabled && config.apiKey.length > 0;
}

/** Gets the current active provider config (for runtime use) */
export function getActiveProviderConfig(provider: ProviderId): AIProviderConfig {
  return loadProviderConfig(provider);
}

/** All providers that can be selected through the AI-Router. */
export const ALL_PROVIDERS: ProviderId[] = [
  "gemini",
  "nvidia",
  "grok",
  "openai",
  "local_llama",
];

/** Validates that at least one provider is configured */
export function validateProviderSetup(): { valid: boolean; missing: ProviderId[] } {
  const missing: ProviderId[] = [];
  for (const provider of ALL_PROVIDERS) {
    if (!isProviderConfigured(provider)) {
      missing.push(provider);
    }
  }
  return { valid: missing.length === 0, missing };
}

export interface ChatTurnOptions {
  model?: string;
  maxOutputTokens?: number;
  temperature?: number;
  provider?: ProviderId;
  tools?: ToolDefinition[];
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

export interface AIProviderResponse {
  text: string;
  toolCalls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  provider: ProviderId;
  model: string;
  usage?: { promptTokens: number; completionTokens: number };
}

export function isGeminiQuotaError(error: any): boolean {
  const code = error?.error?.code ?? error?.code ?? error?.status;
  const status = error?.error?.status ?? error?.status;
  const raw = String(error?.error?.message ?? error?.message ?? error ?? "");
  return (
    code === 429 ||
    status === 429 ||
    status === "RESOURCE_EXHAUSTED" ||
    /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(raw)
  );
}

export function isPermanentError(error: any): boolean {
  const status = error?.error?.status ?? error?.status ?? error?.code;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 429;
}

export function isRetryableError(error: any): boolean {
  const status = error?.error?.status ?? error?.status ?? error?.code;
  const raw = String(error?.error?.message ?? error?.message ?? error ?? "");
  if (error instanceof TypeError || error?.name === "AbortError" || /network|fetch|timeout/i.test(raw)) {
    return true;
  }
  if (typeof status === "number" && status >= 500 && status < 600) return true;
  if (status === 429 || isGeminiQuotaError(error)) return true;
  return false;
}