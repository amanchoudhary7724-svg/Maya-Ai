/**
 * Unified Provider Interface
 *
 * Every AI provider (Gemini, NVIDIA NIM, Grok, OpenAI, Local Llama, etc.)
 * implements this common interface. Providers are called directly by the
 * IntelligentRouter — they never call back into the router, preventing
 * recursive routing.
 */

import type {
  ChatMessage,
  ToolDefinition,
  AIProviderResponse,
  ChatTurnOptions,
  ProviderId,
} from "./aiProviderService";

export type { ProviderId } from "./aiProviderService";

/** Capability flags advertised by a provider/model. */
export interface ModelCapabilities {
  reasoning: boolean;
  coding: boolean;
  debugging: boolean;
  mathematics: boolean;
  research: boolean;
  longContext: boolean;
  vision: boolean;
  documentAnalysis: boolean;
  toolCalling: boolean;
  structuredOutput: boolean;
  multilingual: boolean;
  streaming: boolean;
  free: boolean;
}

/** Static metadata about a discovered model. */
export interface ModelMetadata {
  id: string;
  provider: ProviderId;
  name: string;
  capabilities: ModelCapabilities;
  contextWindow?: number;
  maxOutputTokens?: number;
  isFree: boolean;
  isDeprecated: boolean;
  discoveredAt: number;
  lastValidatedAt: number | null;
  validationScore: number | null;
}

/** Result of a provider call. */
export interface ProviderCallResult {
  text: string;
  provider: ProviderId;
  model: string;
  usage?: { promptTokens: number; completionTokens: number };
  toolCalls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

/** Error classification for routing decisions. */
export type ProviderErrorType =
  | "quota"
  | "rate_limit"
  | "auth"
  | "not_found"
  | "timeout"
  | "network"
  | "server"
  | "permanent"
  | "unknown";

export interface ClassifiedProviderError {
  type: ProviderErrorType;
  retryable: boolean;
  retryAfterMs: number | null;
  message: string;
}

/** Common interface every provider must implement. */
export interface AIProvider {
  readonly id: ProviderId;
  readonly name: string;
  readonly isConfigured: boolean;
  readonly isEnabled: boolean;

  /** Discover available models from the provider's catalog API. */
  discoverModels(): Promise<ModelMetadata[]>;

  /** Check if a specific model is available. */
  isModelAvailable(modelId: string): Promise<boolean>;

  /** Execute a chat completion. Never calls back into the router. */
  chat(
    messages: ChatMessage[],
    options?: ChatTurnOptions
  ): Promise<ProviderCallResult>;

  /** Classify an error from this provider. */
  classifyError(error: unknown): ClassifiedProviderError;

  /** Get the default model for this provider. */
  getDefaultModel(): string;

  /** Get configured models (static fallback). */
  getConfiguredModels(): string[];
}

/** Result of model discovery across all providers. */
export interface DiscoveryResult {
  provider: ProviderId;
  models: ModelMetadata[];
  newModels: string[];
  deprecatedModels: string[];
  freeModels: string[];
  errors: string[];
}

/** Usage tracking entry. */
export interface UsageEntry {
  provider: ProviderId;
  model: string;
  timestamp: number;
  promptTokens: number;
  completionTokens: number;
  cost: number;
  success: boolean;
  errorType: ProviderErrorType | null;
}

/** Free-tier limit tracking. */
export interface FreeTierLimit {
  provider: ProviderId;
  requestsPerDay: number | null;
  tokensPerDay: number | null;
  requestsUsedToday: number;
  tokensUsedToday: number;
  resetAt: number;
  isExhausted: boolean;
}
