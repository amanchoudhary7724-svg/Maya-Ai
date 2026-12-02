/**
 * Grok / xAI Provider Adapter
 *
 * Wraps the existing Grok chat completions to implement the common
 * AIProvider interface. Never calls back into the IntelligentRouter.
 */

import {
  loadProviderConfig,
  type AIProviderConfig,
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

export class GrokProvider implements AIProvider {
  readonly id: ProviderId = "grok";
  readonly name = "xAI Grok";
  private config: AIProviderConfig;

  constructor() {
    this.config = loadProviderConfig("grok");
  }

  get isConfigured(): boolean {
    const cfg = loadProviderConfig("grok");
    return cfg.enabled && cfg.apiKey.length > 0;
  }

  get isEnabled(): boolean {
    return this.config.enabled;
  }

  async discoverModels(): Promise<ModelMetadata[]> {
    const config = loadProviderConfig("grok");
    const models: ModelMetadata[] = [];

    for (const modelId of config.availableModels) {
      models.push({
        id: modelId,
        provider: "grok",
        name: modelId,
        capabilities: inferGrokCapabilities(modelId),
        isFree: modelId.toLowerCase().includes("free") || modelId.toLowerCase().includes("mini"),
        isDeprecated: false,
        discoveredAt: Date.now(),
        lastValidatedAt: null,
        validationScore: null,
      });
    }
    return models;
  }

  async isModelAvailable(modelId: string): Promise<boolean> {
    if (!this.isConfigured) return false;
    try {
      const response = await fetch(`${this.config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: "user", content: "ping" }],
          max_tokens: 1,
          stream: false,
        }),
        signal: AbortSignal.timeout(10000),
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
    const config = loadProviderConfig("grok");
    if (!config.enabled || !config.apiKey) {
      throw new Error("Grok API key not configured. Add it in Settings.");
    }

    const model = options?.model ?? config.defaultModel;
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
        temperature: options?.temperature ?? 0.7,
        max_tokens: options?.maxOutputTokens ?? 120,
        stream: false,
      }),
      signal: AbortSignal.timeout(60000),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Grok error ${response.status}: ${text.slice(0, 200)}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content ?? "";

    return {
      text: content,
      provider: "grok",
      model,
    };
  }

  classifyError(error: unknown): ClassifiedProviderError {
    const e = error as any;
    const raw = String(e?.error?.message ?? e?.message ?? e ?? "");
    const status = e?.error?.status ?? e?.status ?? e?.code;

    if (status === 401 || status === 403) {
      return { type: "auth", retryable: false, retryAfterMs: null, message: raw };
    }
    if (status === 404) {
      return { type: "not_found", retryable: false, retryAfterMs: null, message: raw };
    }
    if (status === 429 || /rate.?limit|quota/i.test(raw)) {
      return { type: "quota", retryable: true, retryAfterMs: null, message: raw };
    }
    if (typeof status === "number" && status >= 500 && status < 600) {
      return { type: "server", retryable: true, retryAfterMs: null, message: raw };
    }
    if (/network|fetch|timeout/i.test(raw)) {
      return { type: "network", retryable: true, retryAfterMs: null, message: raw };
    }
    return { type: "unknown", retryable: false, retryAfterMs: null, message: raw };
  }

  getDefaultModel(): string {
    return this.config.defaultModel;
  }

  getConfiguredModels(): string[] {
    return [...this.config.availableModels];
  }
}

function inferGrokCapabilities(modelId: string): ModelCapabilities {
  const lower = modelId.toLowerCase();
  const isLarge = lower.includes("3") || lower.includes("large");

  return {
    reasoning: isLarge,
    coding: isLarge,
    debugging: isLarge,
    mathematics: isLarge,
    research: isLarge,
    longContext: lower.includes("128k") || isLarge,
    vision: lower.includes("vision") || isLarge,
    documentAnalysis: isLarge,
    toolCalling: true,
    structuredOutput: true,
    multilingual: true,
    streaming: true,
    free: lower.includes("free") || lower.includes("mini"),
  };
}
