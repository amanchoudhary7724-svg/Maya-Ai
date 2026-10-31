/**
 * AI Provider Configuration & Environment Setup
 * Centralized configuration for all AI providers (Gemini, NVIDIA NIM, etc.)
 */

export interface AIProviderConfig {
  name: string;
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
  availableModels: string[];
  enabled: boolean;
}

/** Provider identifiers. Gemini is the primary provider; NVIDIA NIM is the fallback. */
export type ProviderId = "gemini" | "nvidia";

/** Configuration loaded from localStorage */
export const AI_PROVIDER_CONFIGS: Record<ProviderId, AIProviderConfig> = {
  gemini: {
    name: "Google Gemini",
    apiKey: "", // Loaded from localStorage at runtime
    baseUrl: "https://generativelanguage.googleapis.com",
    // Flash-Lite is the lowest-latency Gemini tier; voice turns cap its output
    // in aiRouter so the first token is not followed by a long tail.
    defaultModel: "gemini-2.5-flash-lite",
    availableModels: [
      "gemini-2.5-flash-lite",
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash",
      "gemini-3.5-pro",
    ],
    enabled: true,
  },
  nvidia: {
    name: "NVIDIA NIM",
    apiKey: "", // Loaded from localStorage at runtime
    baseUrl: "https://integrate.api.nvidia.com/v1",
    defaultModel: "meta/llama-3.1-8b-instruct",
    availableModels: ["meta/llama-3.1-8b-instruct"],
    enabled: true,
  },
};

/** Keys for localStorage persistence */
export const PROVIDER_KEYS = {
  gemini: "maya_gemini_api_key",
  nvidia: "maya_nvidia_api_key",
};

/** Loads the API key from localStorage. */
export function loadProviderConfig(provider: ProviderId): AIProviderConfig {
  const config = { ...AI_PROVIDER_CONFIGS[provider] };

  if (typeof window !== "undefined") {
    const stored = localStorage.getItem(PROVIDER_KEYS[provider]);
    if (stored && stored.trim()) {
      config.apiKey = stored.trim();
    }
  }

  config.enabled = config.apiKey.length > 0;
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
  AI_PROVIDER_CONFIGS[provider].apiKey = key;
  AI_PROVIDER_CONFIGS[provider].enabled = key.length > 0;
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

/** Validates that the Gemini provider is configured */
export function validateProviderSetup(): { valid: boolean; missing: ProviderId[] } {
  const missing: ProviderId[] = [];
  for (const provider of ["gemini", "nvidia"] as ProviderId[]) {
    if (!isProviderConfigured(provider)) {
      missing.push(provider);
    }
  }
  return { valid: missing.length === 0, missing };
}

/** Type for chat messages (OpenAI/Gemini compatible) */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Type for tool/function definitions (OpenAI compatible) */
export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

/** Response from AI provider */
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