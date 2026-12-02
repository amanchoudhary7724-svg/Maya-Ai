/**
 * Local Llama Provider Adapter
 *
 * Wraps the local uncensored Llama server (Ollama/Llama.cpp OpenAI-compatible
 * endpoint) to implement the common AIProvider interface. Always free.
 */

import {
  type ChatMessage,
  type ChatTurnOptions,
  type ToolDefinition,
  type ProviderId,
} from "../aiProviderService";
import type {
  AIProvider,
  ModelMetadata,
  ModelCapabilities,
  ProviderCallResult,
  ClassifiedProviderError,
  ProviderErrorType,
} from "../aiProviderInterface";

const LOCAL_LLAMA_BASE_URL = "http://127.0.0.1:11434/v1";

export class LocalLlamaProvider implements AIProvider {
  readonly id: ProviderId = "local_llama";
  readonly name = "Local Llama";
  private baseUrl: string;

  constructor() {
    if (typeof window !== "undefined") {
      try {
        const stored = localStorage.getItem("maya_local_llama_url");
        this.baseUrl = stored && stored.trim() ? stored.trim() : LOCAL_LLAMA_BASE_URL;
      } catch {
        this.baseUrl = LOCAL_LLAMA_BASE_URL;
      }
    } else {
      this.baseUrl = LOCAL_LLAMA_BASE_URL;
    }
  }

  get isConfigured(): boolean {
    // Local Llama is always "configured" — it's a local endpoint
    return true;
  }

  get isEnabled(): boolean {
    return true;
  }

  async discoverModels(): Promise<ModelMetadata[]> {
    const models: ModelMetadata[] = [];
    try {
      const response = await fetch(`${this.baseUrl}/models`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        const data = await response.json();
        const ids = data.data?.map((m: any) => m.id).filter(Boolean) || [];
        for (const modelId of ids) {
          models.push({
            id: modelId,
            provider: "local_llama",
            name: modelId,
            capabilities: inferLocalCapabilities(modelId),
            isFree: true,
            isDeprecated: false,
            discoveredAt: Date.now(),
            lastValidatedAt: null,
            validationScore: null,
          });
        }
        if (models.length > 0) return models;
      }
    } catch {
      // server not running
    }

    models.push({
      id: "local",
      provider: "local_llama",
      name: "local",
      capabilities: inferLocalCapabilities("local"),
      isFree: true,
      isDeprecated: false,
      discoveredAt: Date.now(),
      lastValidatedAt: null,
      validationScore: null,
    });
    return models;
  }

  async isModelAvailable(modelId: string): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: "user", content: "ping" }],
          max_tokens: 1,
          stream: false,
        }),
        signal: AbortSignal.timeout(5000),
      });
      return response.ok || response.status === 429;
    } catch {
      return false;
    }
  }

  async chat(
    messages: ChatMessage[],
    options?: ChatTurnOptions
  ): Promise<ProviderCallResult> {
    const model = options?.model ?? "local";
    const llamaMessages = messages.map((m) => ({
      role: m.role === "system" ? "system" : m.role === "user" ? "user" : "assistant",
      content: m.content,
    }));

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        model,
        messages: llamaMessages,
        temperature: options?.temperature ?? 0.7,
        max_tokens: options?.maxOutputTokens ?? 120,
        stream: false,
      }),
      signal: AbortSignal.timeout(60000),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Local Llama error ${response.status}: ${text.slice(0, 200)}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content ?? "";

    return {
      text: content,
      provider: "local_llama",
      model,
    };
  }

  classifyError(error: unknown): ClassifiedProviderError {
    const e = error as any;
    const raw = String(e?.error?.message ?? e?.message ?? e ?? "");
    const status = e?.error?.status ?? e?.status ?? e?.code;

    if (status === 404) {
      return { type: "not_found", retryable: false, retryAfterMs: null, message: raw };
    }
    if (typeof status === "number" && status >= 500 && status < 600) {
      return { type: "server", retryable: true, retryAfterMs: null, message: raw };
    }
    if (/network|fetch|timeout/i.test(raw) || error instanceof TypeError) {
      return { type: "network", retryable: true, retryAfterMs: null, message: raw };
    }
    return { type: "unknown", retryable: false, retryAfterMs: null, message: raw };
  }

  getDefaultModel(): string {
    return "local";
  }

  getConfiguredModels(): string[] {
    return ["local"];
  }
}

function inferLocalCapabilities(modelId: string): ModelCapabilities {
  const lower = modelId.toLowerCase();
  const isLarge = lower.includes("70b") || lower.includes("405b") || lower.includes("large");

  return {
    reasoning: isLarge,
    coding: isLarge,
    debugging: isLarge,
    mathematics: isLarge,
    research: false,
    longContext: lower.includes("128k") || isLarge,
    vision: lower.includes("vl") || lower.includes("vision"),
    documentAnalysis: isLarge,
    toolCalling: true,
    structuredOutput: true,
    multilingual: true,
    streaming: true,
    free: true,
  };
}

