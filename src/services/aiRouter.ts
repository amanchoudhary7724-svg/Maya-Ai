/**
 * AI Router
 *
 * Gemini is the primary provider. When Gemini quota is exhausted (HTTP 429),
 * the router falls back to NVIDIA NIM so Maya keeps answering even when the
 * Gemini free tier is spent.
 *
 * Retry policy:
 * - Retries transient errors (network, 5xx, timeouts) with exponential backoff
 * - Respects Retry-After when provided
 * - Max 3 retries
 * - Does not retry permanent errors (400, 401, 403, 404)
 * - On 429, falls back to NVIDIA NIM if configured; otherwise surfaces immediately
 */

import { GoogleGenAI, ThinkingLevel, type ThinkingConfig } from "@google/genai";
import { loadProviderConfig, isProviderConfigured, type AIProviderResponse, type ChatMessage, type ToolDefinition } from "./aiProviderService";
import { getCurrentMode, buildSystemInstruction, RelationshipMode } from "./relationshipService";
import { getGeminiApiKey } from "./geminiService";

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
  // Network errors (TypeError, AbortError, etc.)
  if (error instanceof TypeError || error?.name === "AbortError" || /network|fetch|timeout/i.test(raw)) {
    return true;
  }
  // HTTP 5xx
  if (typeof status === "number" && status >= 500 && status < 600) {
    return true;
  }
  // HTTP 429
  if (status === 429 || isGeminiQuotaError(error)) {
    return true;
  }
  return false;
}

/** Extracts Retry-After delay in milliseconds from error, if present */
function getRetryAfterMs(error: any): number | null {
  // Check for Retry-After in response headers or error message
  const raw = String(error?.error?.message ?? error?.message ?? error ?? "");
  // Try to parse "Please retry in Xs" or "Retry-After: X"
  const match = raw.match(/retry.?in\s+(\d+(?:\.\d+)?)\s*([hms])?/i);
  if (match) {
    const value = parseFloat(match[1]);
    const unit = (match[2] || "s").toLowerCase();
    const multipliers: Record<string, number> = { h: 3600000, m: 60000, s: 1000 };
    return Math.round(value * (multipliers[unit] || 1000));
  }
  // Check for standard Retry-After header format in statusText or custom property
  const retryAfter = error?.error?.retryAfter ?? error?.retryAfter;
  if (retryAfter) {
    const seconds = parseInt(String(retryAfter), 10);
    if (!isNaN(seconds)) return seconds * 1000;
  }
  return null;
}

/** Sleeps for specified milliseconds */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Converts Google GenAI tool format to OpenAI-compatible ToolDefinition */
function convertGoogleToolsToOpenAI(googleTools: any[]): ToolDefinition[] {
  return googleTools.flatMap((tool) => {
    // If tool has functionDeclarations, map each one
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
    // Otherwise, treat the tool itself as a function declaration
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

/** Retry configuration */
const RETRY_CONFIG = {
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 30000,
  jitterFactor: 0.3,
};

/** The SDK has no default request timeout; a stalled socket would hang a turn. */
const GEMINI_TIMEOUT_MS = 60000;

/** Calculates delay with exponential backoff and jitter */
function calculateRetryDelay(attempt: number, retryAfterMs: number | null): number {
  if (retryAfterMs !== null) {
    return Math.min(retryAfterMs, RETRY_CONFIG.maxDelayMs);
  }
  const exponentialDelay = RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt);
  const jitter = exponentialDelay * RETRY_CONFIG.jitterFactor * Math.random();
  return Math.min(exponentialDelay + jitter, RETRY_CONFIG.maxDelayMs);
}

/** Per-turn latency limits. Voice turns pass a small cap; long-form callers leave it unset. */
export interface ChatTurnOptions {
  model?: string;
  maxOutputTokens?: number;
  temperature?: number;
}

/**
 * Thinking is the first-token killer. 2.5 Flash/Lite can switch it off
 * completely; 2.5 Pro needs a small floor; 3.x uses a thinking level.
 */
export function fastThinkingConfig(model: string): ThinkingConfig {
  if (model.startsWith("gemini-2.5")) {
    return { thinkingBudget: model.includes("pro") ? 128 : 0 };
  }
  return {};
}

type GeminiTurn = { role: "user" | "model"; parts: Array<{ text: string }> };

/**
 * Converts OpenAI-style messages into Gemini history, keeping BOTH user and
 * model turns. Consecutive same-role messages are merged to preserve the
 * alternation Gemini requires; leading model turns and a trailing unanswered
 * user turn are dropped because the current prompt is sent separately.
 */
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
  const config = loadProviderConfig("gemini");
  if (!config.enabled || !config.apiKey) {
    throw new Error("Gemini API key not configured. Add it in Settings.");
  }

  const ai = new GoogleGenAI({ apiKey: config.apiKey });
  const mode = getCurrentMode();
  const model = turn?.model ?? config.defaultModel;
  const thinkingConfig = fastThinkingConfig(model);

  // Build system instruction
  const systemInstruction = buildSystemInstruction(mode);

  const prompt = messages[messages.length - 1]?.content ?? "";
  const history = buildGeminiHistory(messages.slice(0, -1));

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

    try {
      // Non-streaming
      if (!onDelta) {
        const session = ai.chats.create({
          model,
          config: {
            systemInstruction,
            thinkingConfig,
            maxOutputTokens: turn?.maxOutputTokens ?? 120,
            temperature: turn?.temperature,
            tools: tools ? [{ functionDeclarations: tools.map(t => t.function) }] : undefined,
            abortSignal: controller.signal,
          },
          history,
        });

        const response = await session.sendMessage({ message: prompt });
        clearTimeout(timer);
        const text = response.text || "";
        const toolCalls = response.functionCalls?.map((fc: any) => ({
          id: fc.id || crypto.randomUUID(),
          type: "function" as const,
          function: { name: fc.name, arguments: JSON.stringify(fc.args) },
        })) || [];

        return { text, toolCalls, provider: "gemini", model };
      }

      // Streaming
      const chat = ai.chats.create({
        model,
        config: {
          systemInstruction,
          thinkingConfig,
          maxOutputTokens: turn?.maxOutputTokens,
          temperature: turn?.temperature,
          tools: tools ? [{ functionDeclarations: tools.map(t => t.function) }] : undefined,
          abortSignal: controller.signal,
        },
        history,
      });

      const stream = await chat.sendMessageStream({ message: prompt });

      let accumulated = "";
      let toolCalls: AIProviderResponse["toolCalls"] = [];

      for await (const chunk of stream) {
        if (chunk.text) {
          accumulated += chunk.text;
          onDelta!(accumulated);
        }
        if (chunk.functionCalls && chunk.functionCalls.length > 0) {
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

    } catch (err: any) {
      clearTimeout(timer);
      lastError = err;

      // A spent quota is not transient here: retrying burns the voice loop.
      if (isGeminiQuotaError(err)) {
        console.error("[MAYA AI] Gemini quota exhausted; not retrying.", {
          attempt: attempt + 1,
          status: err?.error?.status ?? err?.status,
        });
        throw new QuotaExhaustedError();
      }

      // Check if we should retry
      const isLastAttempt = attempt >= RETRY_CONFIG.maxRetries;
      const retryable = isRetryableError(err) && !isPermanentError(err);

      if (!retryable || isLastAttempt) {
        console.error("[MAYA AI] Gemini request failed permanently:", {
          attempt: attempt + 1,
          error: err?.message,
          status: err?.error?.status ?? err?.status,
          retryable,
        });
        throw err;
      }

      // Calculate delay and retry
      const retryAfterMs = getRetryAfterMs(err);
      const delay = calculateRetryDelay(attempt, retryAfterMs);
      console.warn("[MAYA AI] Gemini request failed, retrying...", {
        attempt: attempt + 1,
        maxRetries: RETRY_CONFIG.maxRetries,
        delayMs: delay,
        error: err?.message,
        status: err?.error?.status ?? err?.status,
      });
      await sleep(delay);
    }
  }

  throw lastError || new Error("Gemini request failed after retries");
}

/** Calls NVIDIA NIM chat completions as a fallback when Gemini is exhausted. */
async function callNvidia(
  messages: ChatMessage[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions
): Promise<AIProviderResponse> {
  const config = loadProviderConfig("nvidia");
  if (!config.enabled || !config.apiKey) {
    throw new Error("NVIDIA API key not configured. Add it in Settings.");
  }

  const model = turn?.model ?? config.defaultModel;
  const nvidiaMessages = messages.map((m) => ({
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
      messages: nvidiaMessages,
      temperature: turn?.temperature ?? 0.7,
      max_tokens: turn?.maxOutputTokens ?? 120,
      stream: false,
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`NVIDIA NIM error ${response.status}: ${text.slice(0, 200)}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content ?? "";

  if (onDelta) {
    onDelta(content);
  }

  return { text: content, provider: "nvidia", model };
}

/**
 * Quieter Gemini models tried in order when the requested one 5xx's
 * ("high demand"). Each is a known-good model for new API keys.
 */
const GEMINI_FALLBACK_MODELS = ["gemini-2.5-flash-lite", "gemini-3.5-flash"];

/**
 * Main entry point. Tries Gemini first; on quota exhaustion (429), falls back
 * to NVIDIA NIM so Maya keeps answering.
 */
export async function executeWithFailover(
  messages: ChatMessage[],
  tools?: ToolDefinition[],
  onDelta?: (text: string) => void,
  turn?: ChatTurnOptions
): Promise<AIProviderResponse> {
  if (!isProviderConfigured("gemini") && !isProviderConfigured("nvidia")) {
    throw new Error(
      "No AI provider configured. Add a Gemini or NVIDIA API key in Settings."
    );
  }

  try {
    return await callGemini(messages, tools, onDelta, turn);
  } catch (err: any) {
    // Gemini 5xx (overload): the same model will likely still be down, so
    // retry once on a quieter model before giving up on Gemini entirely.
    if (isRetryableError(err) && !isGeminiQuotaError(err) && !isPermanentError(err)) {
      for (const fallback of GEMINI_FALLBACK_MODELS) {
        if (fallback === turn?.model) continue;
        console.warn(
          `[MAYA AI] Gemini ${turn?.model ?? "default"} unavailable; trying ${fallback}.`
        );
        try {
          return await callGemini(messages, tools, onDelta, { ...turn, model: fallback });
        } catch (fallbackErr: any) {
          if (isGeminiQuotaError(fallbackErr)) break;
        }
      }
    }

    // Only fall back to NVIDIA on quota exhaustion; everything else surfaces.
    if (!isGeminiQuotaError(err)) throw err;
    if (!isProviderConfigured("nvidia")) throw err;

    console.warn("[MAYA AI] Gemini quota exhausted; falling back to NVIDIA NIM.");
    return callNvidia(messages, onDelta, turn);
  }
}

/** Convenience: Non-streaming chat */
export async function chatWithFailover(
  messages: ChatMessage[],
  tools?: ToolDefinition[]
): Promise<AIProviderResponse> {
  return executeWithFailover(messages, tools, undefined);
}

/** Convenience: Streaming chat */
export async function streamWithFailover(
  messages: ChatMessage[],
  tools: ToolDefinition[] | undefined,
  onDelta: (text: string) => void
): Promise<AIProviderResponse> {
  return executeWithFailover(messages, tools, onDelta);
}

/** Options for legacyChatWithFailover (flat prompt+history call shape) */
export interface LegacyChatOptions extends ChatTurnOptions {
  prompt: string;
  history: Array<{ sender: "user" | "maya"; text: string }>;
  onDelta?: (accumulated: string) => void;
}

/** Converts legacy chat format to internal format and calls router */
export async function legacyChatWithFailover(options: LegacyChatOptions): Promise<string> {
  // Convert history to internal format
  const messages: ChatMessage[] = [
    { role: "system", content: buildSystemInstruction(getCurrentMode()) },
  ];

  // Only the last 4 turns (8 messages) matter for conversational latency.
  for (const msg of options.history.slice(-8)) {
    messages.push({
      role: msg.sender === "user" ? "user" : "assistant",
      content: msg.text,
    });
  }

  // Add current prompt
  messages.push({ role: "user", content: options.prompt });

  // Import tools from geminiService (avoid circular dependency)
  const { PHONE_AGENT_TOOLS } = await import("./geminiService");

  // Convert Google GenAI tools to OpenAI format
  const tools = convertGoogleToolsToOpenAI(PHONE_AGENT_TOOLS);

  const response = await executeWithFailover(messages, tools, options.onDelta, options);

  // Handle tool calls if any
  if (response.toolCalls && response.toolCalls.length > 0) {
    const { executeSelfModifyCall } = await import("./geminiService");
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
        const { saveAndOpenGeneratedWebsite } = await import("./nativeBridge");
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
