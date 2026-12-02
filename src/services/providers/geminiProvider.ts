/**
 * Gemini Provider Adapter
 *
 * Wraps the existing Gemini HTTP provider (executeGeminiProvider) to implement
 * the common AIProvider interface. Never calls back into the IntelligentRouter.
 */

import { GoogleGenAI, type ThinkingConfig } from "@google/genai";
import {
  loadProviderConfig,
  isGeminiQuotaError,
  isPermanentError,
  isRetryableError,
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
import { buildSystemInstruction, getCurrentMode } from "../relationshipService";

export class GeminiProvider implements AIProvider {
  readonly id: ProviderId = "gemini";
  readonly name = "Google Gemini";
  private config: AIProviderConfig;

  constructor() {
    this.config = loadProviderConfig("gemini");
  }

  get isConfigured(): boolean {
    const cfg = loadProviderConfig("gemini");
    return cfg.enabled && cfg.apiKey.length > 0;
  }

  get isEnabled(): boolean {
    return this.config.enabled;
  }

  async discoverModels(): Promise<ModelMetadata[]> {
    const config = loadProviderConfig("gemini");
    const models: ModelMetadata[] = [];

    for (const modelId of config.availableModels) {
      models.push({
        id: modelId,
        provider: "gemini",
        name: modelId,
        capabilities: inferGeminiCapabilities(modelId),
        contextWindow: modelId.includes("pro") ? 1048576 : 131072,
        maxOutputTokens: 8192,
        isFree: modelId.includes("lite") || modelId.includes("flash"),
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
      const ai = new GoogleGenAI({ apiKey: this.config.apiKey });
      await ai.models.generateContent({
        model: modelId,
        contents: [{ parts: [{ text: "ping" }] }],
        config: { maxOutputTokens: 1 },
      });
      return true;
    } catch {
      return false;
    }
  }

  async chat(
    messages: ChatMessage[],
    options?: ChatTurnOptions
  ): Promise<ProviderCallResult> {
    const config = loadProviderConfig("gemini");
    if (!config.enabled || !config.apiKey) {
      throw new Error("Gemini API key not configured. Add it in Settings.");
    }

    const ai = new GoogleGenAI({ apiKey: config.apiKey });
    const model = options?.model ?? config.defaultModel;
    const systemInstruction = buildSystemInstruction(getCurrentMode());
    const prompt = messages[messages.length - 1]?.content ?? "";
    const history = buildGeminiHistory(messages.slice(0, -1));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);

    try {
      const chat = ai.chats.create({
        model,
        config: {
          systemInstruction,
          thinkingConfig: fastThinkingConfig(model),
          maxOutputTokens: options?.maxOutputTokens ?? 120,
          temperature: options?.temperature,
          tools: options?.tools
            ? [{ functionDeclarations: options.tools.map((t) => t.function) }]
            : undefined,
          abortSignal: controller.signal,
        },
        history,
      });

      const response = await chat.sendMessage({ message: prompt });
      clearTimeout(timer);

      const text = response.text || "";
      const toolCalls = response.functionCalls?.map((call: any) => ({
        id: call.id || crypto.randomUUID(),
        type: "function" as const,
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      })) || [];

      return {
        text,
        provider: "gemini",
        model,
        toolCalls,
      };
    } catch (error: any) {
      clearTimeout(timer);
      if (isGeminiQuotaError(error)) throw error;
      throw error;
    }
  }

  classifyError(error: unknown): ClassifiedProviderError {
    const e = error as any;
    const raw = String(e?.error?.message ?? e?.message ?? e ?? "");
    const status = e?.error?.status ?? e?.status ?? e?.code;

    if (status === 401 || status === 403 || /API key|UNAUTHENTICATED|PERMISSION_DENIED/i.test(raw)) {
      return { type: "auth", retryable: false, retryAfterMs: null, message: raw };
    }
    if (status === 404 || /not found/i.test(raw)) {
      return { type: "not_found", retryable: false, retryAfterMs: null, message: raw };
    }
    if (status === 429 || status === "RESOURCE_EXHAUSTED" || /quota|rate.?limit/i.test(raw)) {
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

function buildGeminiHistory(messages: ChatMessage[]): Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> {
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

function fastThinkingConfig(model: string): ThinkingConfig | undefined {
  if (model.startsWith("gemini-2.5")) {
    return { thinkingBudget: model.includes("pro") ? 128 : 0 };
  }
  return {};
}

function inferGeminiCapabilities(modelId: string): ModelCapabilities {
  const lower = modelId.toLowerCase();
  const isPro = lower.includes("pro");
  const isFlash = lower.includes("flash") || lower.includes("lite");

  return {
    reasoning: isPro,
    coding: isPro,
    debugging: isPro,
    mathematics: isPro,
    research: isPro,
    longContext: lower.includes("pro") || lower.includes("128k"),
    vision: isPro || isFlash,
    documentAnalysis: isPro,
    toolCalling: isPro || isFlash,
    structuredOutput: isPro || isFlash,
    multilingual: true,
    streaming: true,
    free: isFlash || lower.includes("lite"),
  };
}
