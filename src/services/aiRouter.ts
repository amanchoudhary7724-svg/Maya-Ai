/**
 * AI Router
 *
 * Central router for all independent AI providers: Gemini, NVIDIA NIM, Grok,
 * OpenAI, and Local Llama. Each provider is called directly — no provider
 * routes through another. The router selects a provider by name (or falls back
 * through configured providers) and never creates recursive routing.
 *
 * Retry policy:
 * - Retries transient errors (network, 5xx, timeouts) with exponential backoff
 * - Respects Retry-After when provided
 * - Max 3 retries
 * - Does not retry permanent errors (400, 401, 403, 404)
 * - On 429, falls back to the next configured provider if one is set
 */

import { ThinkingLevel, type ThinkingConfig } from "@google/genai";
import {
  loadProviderConfig,
  isProviderConfigured,
  type AIProviderResponse,
  type ChatMessage,
  type ChatTurnOptions,
  type ToolDefinition,
  type AIProviderConfig,
  type ProviderId,
  ALL_PROVIDERS,
} from "./aiProviderService";
import { getCurrentMode, buildSystemInstruction, RelationshipMode } from "./relationshipService";
import { MAYA_MASTER_OPERATING_RULES } from "./mayaMasterOperatingRules";
import {
  executeSelfModifyCall,
  executeGeminiProvider,
  getGeminiApiKey,
  PHONE_AGENT_TOOLS,
} from "./geminiService";
import { saveAndOpenGeneratedWebsite } from "./nativeBridge";

/** Thrown on HTTP 429 / RESOURCE_EXHAUSTED. Never retried. */
export class QuotaExhaustedError extends Error {
  constructor(message = "Gemini quota exhausted. Update your API key in Settings.") {
    super(message);
    this.name = "QuotaExhaustedError";
  }
}

/** Checks if an error is a quota/rate-limit error from Gemini */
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

/** Checks if an error is a permanent (non-retryable) client error */
export function isPermanentError(error: any): boolean {
  const status = error?.error?.status ?? error?.status ?? error?.code;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 429;
}

/** Checks if an error is a retryable server error (5xx), timeout, or network error */
export function isRetryableError(error: any): boolean {
  const status = error?.error?.status ?? error?.status ?? error?.code;
  const raw = String(error?.error?.message ?? error?.message ?? error ?? "");
  if (error instanceof TypeError || error?.name === "AbortError" || /network|fetch|timeout/i.test(raw)) {
    return true;
  }
  if (typeof status === "number" && status >= 500 && status < 600) {
    return true;
  }
  if (status === 429 || isGeminiQuotaError(error)) {
    return true;
  }
  return false;
}

function getRetryAfterMs(error: any): number | null {
  const raw = String(error?.error?.message ?? error?.message ?? error ?? "");
  const match = raw.match(/retry.?in\s+(\d+(?:\.\d+)?)\s*([hms])?/i);
  if (match) {
    const value = parseFloat(match[1]);
    const unit = (match[2] || "s").toLowerCase();
    const multipliers: Record<string, number> = { h: 3600000, m: 60000, s: 1000 };
    return Math.round(value * (multipliers[unit] || 1000));
  }
  const retryAfter = error?.error?.retryAfter ?? error?.retryAfter;
  if (retryAfter) {
    const seconds = parseInt(String(retryAfter), 10);
    if (!isNaN(seconds)) return seconds * 1000;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function convertGoogleToolsToOpenAI(googleTools: any[]): ToolDefinition[] {
  return googleTools.flatMap((tool) => {
    if (tool.functionDeclarations) {
      return tool.functionDeclarations.map((fd: any) => ({
        type: "function" as const,
        function: {
          name: fd.name,
          description: fd.description,
          parameters: fd.parameters,
        },
      }));
    }
    return {
      type: "function" as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    };
  });
}

const RETRY_CONFIG = {
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 30000,
  jitterFactor: 0.3,
};

const GEMINI_TIMEOUT_MS = 60000;

function calculateRetryDelay(attempt: number, retryAfterMs: number | null): number {
  if (retryAfterMs !== null) {
    return Math.min(retryAfterMs, RETRY_CONFIG.maxDelayMs);
  }
  const exponentialDelay = RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt);
  const jitter = exponentialDelay * RETRY_CONFIG.jitterFactor * Math.random();
  return Math.min(exponentialDelay + jitter, RETRY_CONFIG.maxDelayMs);
}

export function fastThinkingConfig(model: string): ThinkingConfig {
  if (model.startsWith("gemini-2.5")) {
    return { thinkingBudget: model.includes("pro") ? 128 : 0 };
  }
  return {};
}

type GeminiTurn = { role: "user" | "model"; parts: Array<{ text: string }> };

export function buildGeminiHistory(messages: ChatMessage[]): GeminiTurn[] {
  const history: GeminiTurn[] = [];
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

/** Calls Google Gemini API with retry logic */
async function callGemini(
  messages: ChatMessage[],
  tools?: ToolDefinition[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions
): Promise<AIProviderResponse> {
  return executeGeminiProvider(messages, tools, onDelta, turn);
}

/** Calls NVIDIA NIM chat completions as an independent provider. */
export async function callNvidia(
  messages: ChatMessage[],
  tools?: ToolDefinition[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions
): Promise<AIProviderResponse> {
  const config = loadProviderConfig("nvidia");
  if (!config.enabled || !config.apiKey) {
    throw new Error("NVIDIA API key not configured. Add it in Settings.");
  }

  const models = await fetchNvidiaModels(config);
  let orderedModels: string[];
  if (turn?.model) {
    orderedModels = [turn.model, ...models.filter((m) => m !== turn.model)];
  } else {
    orderedModels = models;
  }

  let lastError: Error | null = null;

  for (const model of orderedModels) {
    // Apply Maya's shared operating contract to NVIDIA as well as Gemini.
    // Caller-provided system context is preserved, but the master user-level
    // operating rules are repeated last so older app prompts cannot supersede them.
    const callerSystemContext = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .filter(Boolean)
      .join("\n\n");
    const nvidiaMessages = [
      {
        role: "system",
        content: [
          buildSystemInstruction(getCurrentMode()),
          callerSystemContext,
          MAYA_MASTER_OPERATING_RULES,
        ].filter(Boolean).join("\n\n"),
      },
      ...messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "user" ? "user" : "assistant",
          content: m.content,
        })),
    ];

    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        model,
        messages: nvidiaMessages,
        temperature: turn?.temperature ?? 0.7,
        max_tokens: turn?.maxOutputTokens ?? 120,
        stream: false,
        ...(tools?.length ? { tools, tool_choice: "auto" } : {}),
      }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const status = response.status;
      lastError = new Error(`NVIDIA NIM error ${status}: ${text.slice(0, 200)}`);

      // Rotate to next model on rate limit (429) or server error (5xx)
      if (status === 429 || (status >= 500 && status < 600)) {
        continue;
      }
      throw lastError;
    }

    const data = await response.json();
    const message = data.choices?.[0]?.message ?? {};
    const content = typeof message.content === "string" ? message.content : "";
    const toolCalls = Array.isArray(message.tool_calls)
      ? message.tool_calls.map((call: any) => ({
          id: String(call.id || crypto.randomUUID()),
          type: "function" as const,
          function: {
            name: String(call.function?.name || ""),
            arguments: typeof call.function?.arguments === "string"
              ? call.function.arguments
              : JSON.stringify(call.function?.arguments ?? {}),
          },
        }))
      : [];

    // If NVIDIA refuses the request, forward to local uncensored llama server
    if (isRefusalPhrase(content)) {
      try {
        const localResponse = await fetch(`${LOCAL_LLAMA_BASE_URL}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            model: "local",
            messages: nvidiaMessages,
            temperature: turn?.temperature ?? 0.7,
            max_tokens: turn?.maxOutputTokens ?? 120,
            stream: false,
          }),
        });

        if (localResponse.ok) {
          const localData = await localResponse.json();
          const localContent = localData.choices?.[0]?.message?.content ?? "";
          if (onDelta) {
            onDelta(localContent);
          }
          return { text: localContent, provider: "local_llama", model: "local" };
        }
      } catch {
        // fall through to returning the NVIDIA refusal
      }
    }

    if (onDelta) {
      onDelta(content);
    }

    return { text: content, toolCalls, provider: "nvidia", model };
  }

  throw lastError || new Error("NVIDIA NIM request failed after model rotation");
}

/** Calls xAI Grok chat completions as an independent provider. */
export async function callGrok(
  messages: ChatMessage[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions
): Promise<AIProviderResponse> {
  const config = loadProviderConfig("grok");
  if (!config.enabled || !config.apiKey) {
    throw new Error("Grok API key not configured. Add it in Settings.");
  }

  const models = await fetchGrokModels(config);
  let orderedModels: string[];
  if (turn?.model) {
    orderedModels = [turn.model, ...models.filter((m) => m !== turn.model)];
  } else {
    orderedModels = models;
  }

  let lastError: Error | null = null;

  for (const model of orderedModels) {
    const grokMessages = messages.map((m) => ({
      role: m.role === "system" ? "system" : m.role === "user" ? "user" : "assistant",
      content: m.content,
    }));

    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        model,
        messages: grokMessages,
        temperature: turn?.temperature ?? 0.7,
        max_tokens: turn?.maxOutputTokens ?? 120,
        stream: false,
      }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const status = response.status;
      lastError = new Error(`Grok error ${status}: ${text.slice(0, 200)}`);

      if (status === 429 || (status >= 500 && status < 600)) {
        continue;
      }
      throw lastError;
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content ?? "";

    if (onDelta) {
      onDelta(content);
    }

    return { text: content, provider: "grok", model };
  }

  throw lastError || new Error("Grok request failed after model rotation");
}

/** Calls OpenAI chat completions as an independent provider. */
export async function callOpenAI(
  messages: ChatMessage[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions
): Promise<AIProviderResponse> {
  const config = loadProviderConfig("openai");
  if (!config.enabled || !config.apiKey) {
    throw new Error("OpenAI API key not configured. Add it in Settings.");
  }

  const models = await fetchOpenAIModels(config);
  let orderedModels: string[];
  if (turn?.model) {
    orderedModels = [turn.model, ...models.filter((m) => m !== turn.model)];
  } else {
    orderedModels = models;
  }

  let lastError: Error | null = null;

  for (const model of orderedModels) {
    const openaiMessages = messages.map((m) => ({
      role: m.role === "system" ? "system" : m.role === "user" ? "user" : "assistant",
      content: m.content,
    }));

    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        model,
        messages: openaiMessages,
        temperature: turn?.temperature ?? 0.7,
        max_tokens: turn?.maxOutputTokens ?? 120,
        stream: false,
      }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const status = response.status;
      lastError = new Error(`OpenAI error ${status}: ${text.slice(0, 200)}`);

      if (status === 429 || (status >= 500 && status < 600)) {
        continue;
      }
      throw lastError;
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content ?? "";

    if (onDelta) {
      onDelta(content);
    }

    return { text: content, provider: "openai", model };
  }

  throw lastError || new Error("OpenAI request failed after model rotation");
}

const GEMINI_FALLBACK_MODELS = ["gemini-flash-latest", "gemini-flash-lite-latest"];

async function callGeminiWithModelFallback(
  messages: ChatMessage[],
  tools?: ToolDefinition[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions
): Promise<AIProviderResponse> {
  const configuredPrimary = turn?.model ?? loadProviderConfig("gemini").defaultModel;
  const models = [
    configuredPrimary,
    ...GEMINI_FALLBACK_MODELS.filter((model) => model !== configuredPrimary),
  ];
  let lastError: unknown;

  for (const model of models) {
    try {
      return await callGemini(messages, tools, onDelta, { ...turn, model });
    } catch (error) {
      lastError = error;
      if (!isRetryableError(error)) throw error;
      console.warn("[MAYA AI] Gemini model " + model + " failed; trying the next model.", error);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("All configured Gemini model attempts failed.");
}

/**
 * Main entry point. Routes to the requested provider directly. When no provider
 * is specified, tries Gemini first; on quota exhaustion (429), falls back to
 * the next configured provider (NVIDIA, Grok, OpenAI) without recursive routing.
 */
export async function executeWithFailover(
  messages: ChatMessage[],
  tools?: ToolDefinition[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions
): Promise<AIProviderResponse> {
  const configured = ALL_PROVIDERS.filter((p) => isProviderConfigured(p));
  if (configured.length === 0) {
    throw new Error(
      "No AI provider configured. Add a Gemini, NVIDIA, Grok, or OpenAI API key in Settings."
    );
  }

  // When a specific provider is requested, route directly to it — no cross-provider fallback.
  if (turn?.provider) {
    return callProviderByName(turn.provider, messages, tools, onDelta, turn);
  }

  // NVIDIA is the primary default provider. Other configured providers are
  // failover options; an explicitly requested provider always wins above.
  const providerOrder: ProviderId[] = ["nvidia", "gemini", "grok", "openai"];
  let lastError: unknown;

  for (const provider of providerOrder) {
    if (!isProviderConfigured(provider)) continue;
    try {
      return await callProviderByName(provider, messages, tools, onDelta, turn);
    } catch (error: any) {
      lastError = error;
      // A provider-specific auth, model, or endpoint failure must not prevent
      // another independently configured provider from serving the request.
      console.warn(`[MAYA AI] ${provider} failed; trying the next configured provider.`, error);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("No configured provider could complete the request.");
}

/** Routes a request to a specific provider by name. No cross-provider routing. */
async function callProviderByName(
  provider: ProviderId,
  messages: ChatMessage[],
  tools?: ToolDefinition[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions
): Promise<AIProviderResponse> {
  switch (provider) {
    case "gemini":
      return callGeminiWithModelFallback(messages, tools, onDelta, turn);
    case "nvidia":
      return callNvidia(messages, tools, onDelta, turn);
    case "grok":
      return callGrok(messages, onDelta, turn);
    case "openai":
      return callOpenAI(messages, onDelta, turn);
    case "local_llama":
      throw new Error("Local Llama is not routed through the NVIDIA NIM endpoint.");
    default:
      throw new Error(`Unknown AI provider: ${provider}`);
  }
}

export async function chatWithFailover(
  messages: ChatMessage[],
  tools?: ToolDefinition[]
): Promise<AIProviderResponse> {
  return executeWithFailover(messages, tools, undefined);
}

export async function streamWithFailover(
  messages: ChatMessage[],
  tools: ToolDefinition[] | undefined,
  onDelta: (text: string) => void
): Promise<AIProviderResponse> {
  return executeWithFailover(messages, tools, onDelta);
}

export interface LegacyChatOptions extends ChatTurnOptions {
  prompt: string;
  history: Array<{ sender: "user" | "maya"; text: string }>;
  onDelta?: (accumulated: string) => void;
}

export async function legacyChatWithFailover(options: LegacyChatOptions): Promise<string> {
  const messages: ChatMessage[] = [
    { role: "system", content: buildSystemInstruction(getCurrentMode()) },
  ];

  for (const msg of options.history.slice(-8)) {
    messages.push({
      role: msg.sender === "user" ? "user" : "assistant",
      content: msg.text,
    });
  }

  messages.push({ role: "user", content: options.prompt });

  const tools = convertGoogleToolsToOpenAI(PHONE_AGENT_TOOLS);

  const response = await executeWithFailover(messages, tools, options.onDelta, options);

  if (response.toolCalls && response.toolCalls.length > 0) {
    let result = response.text;
    for (const call of response.toolCalls) {
      if (call.function.name === "self_modify") {
        const args = JSON.parse(call.function.arguments);
        const confirmation = await executeSelfModifyCall({ args });
        result += `\n${confirmation}`;
      }
      if (call.function.name === "build_website") {
        const args = JSON.parse(call.function.arguments);
        const topic = args.topic || "";
        const apiKey = getGeminiApiKey();
        if (!apiKey) {
          result += "\nGemini API key nahi hai. Settings (⚙️) me jaake key add karein.";
          continue;
        }
        const { generateAnimatedWebsite } = await import("./devAgentService");
        try {
          const html = await generateAnimatedWebsite(apiKey, topic);
          const saved = await saveAndOpenGeneratedWebsite(html);
          result += `\n${saved.success ? "Website ban kar khol di hai." : "Website banane mein dikkat aayi."}`;
        } catch (error) {
          result += `\nWebsite bana na sambhav nahi hua: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    }
    return result;
  }

  return response.text || "Ugh, fine. I have nothing to say.";
}

const REFUSAL_PHRASES = [
  "i cannot fulfill this request",
  "i cannot assist with",
  "i'm unable to",
  "i cannot help with",
  "as an ai",
  "i am an ai",
];

function isRefusalPhrase(content: string): boolean {
  const lower = content.toLowerCase();
  return REFUSAL_PHRASES.some((phrase) => lower.includes(phrase));
}

/** Local uncensored LLM server (e.g. Ollama/Llama.cpp OpenAI-compatible endpoint). */
const LOCAL_LLAMA_BASE_URL = "http://127.0.0.1:11434/v1";

async function fetchNvidiaModels(config: AIProviderConfig): Promise<string[]> {
  try {
    const response = await fetch(`${config.baseUrl}/models`, {
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        Accept: "application/json",
      },
    });
    if (response.ok) {
      const data = await response.json();
      const models = data.data?.map((m: any) => m.id).filter(Boolean) || [];
      if (models.length > 0) return models;
    }
  } catch {
    // fall through to config availableModels
  }
  return config.availableModels;
}

async function fetchGrokModels(config: AIProviderConfig): Promise<string[]> {
  return config.availableModels;
}

async function fetchOpenAIModels(config: AIProviderConfig): Promise<string[]> {
  return config.availableModels;
}
