/**
 * Intelligent Router
 *
 * Central AI-Router that manages all providers. Every provider implements the
 * common interface and is called directly — providers never call back into the
 * router, preventing recursive routing.
 *
 * Features:
 * - Task-based routing to the best validated model
 * - Intelligent fallback with strict retry limits
 * - Free-tier prioritization
 * - Circular dependency prevention
 * - Provider isolation
 * - Usage and cost tracking
 */

import type {
  AIProvider,
  ModelMetadata,
  ModelCapabilities,
  ProviderCallResult,
  ClassifiedProviderError,
  ProviderErrorType,
  UsageEntry,
  FreeTierLimit,
  DiscoveryResult,
} from "./aiProviderInterface";
import type {
  ChatMessage,
  ToolDefinition,
  AIProviderResponse,
  ChatTurnOptions,
  ProviderId,
} from "./aiProviderService";
import {
  loadProviderConfig,
  isProviderConfigured,
  isGeminiQuotaError,
  isPermanentError,
  isRetryableError,
  ALL_PROVIDERS,
  DEFAULT_GEMINI_MODEL,
} from "./aiProviderService";
import { modelCapabilityRegistry, ModelCapabilityProfile } from "./modelCapabilityRegistry";
import { modelDiscovery } from "./modelDiscoveryService";
import {
  classifyTask,
  selectModelForTask,
  TaskClassification,
} from "./taskClassifier";

/** Routing decision result. */
export interface RoutingDecision {
  provider: ProviderId;
  model: string;
  taskCategory: string;
  reason: string;
  isFree: boolean;
  fallback: boolean;
}

/** Turn result from the router. */
export interface RouterTurnResult {
  text: string;
  provider: ProviderId;
  model: string;
  usage?: { promptTokens: number; completionTokens: number };
  toolCalls?: AIProviderResponse["toolCalls"];
  decision: RoutingDecision;
  attempts: number;
}

/** Router configuration. */
export interface RouterConfig {
  maxRetries: number;
  maxFallbackAttempts: number;
  retryBaseDelayMs: number;
  preventCircularRouting: boolean;
  prioritizeFree: boolean;
  allowPaid: boolean;
  circuitBreakerThreshold: number; // consecutive failures before circuit opens
  circuitBreakerResetMs: number;
}

const DEFAULT_CONFIG: RouterConfig = {
  maxRetries: 2,
  maxFallbackAttempts: 3,
  retryBaseDelayMs: 1000,
  preventCircularRouting: true,
  prioritizeFree: true,
  allowPaid: false,
  circuitBreakerThreshold: 3,
  circuitBreakerResetMs: 60000,
}

/** Circuit breaker state per provider. */
class CircuitBreaker {
  failures: number = 0;
  openedAt: number | null = null;

  isOpen(): boolean {
    if (this.openedAt === null) return false;
    if (Date.now() - this.openedAt > DEFAULT_CONFIG.circuitBreakerResetMs) {
      this.failures = 0;
      this.openedAt = null;
      return false;
    }
    return true;
  }
  recordFailure(): void {
    this.failures++;
    if (this.failures >= DEFAULT_CONFIG.circuitBreakerThreshold) {
      this.openedAt = Date.now();
    }
  }
  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = null;
  }
}

export class IntelligentRouter {
  private providers = new Map<ProviderId, AIProvider>();
  private config: RouterConfig;
  private circuitBreakers = new Map<ProviderId, CircuitBreaker>();
  private usageHistory: UsageEntry[] = [];
  private freeTierLimits = new Map<ProviderId, FreeTierLimit>();
  private routingHistory: RoutingDecision[] = [];
  private readonly maxRoutingHistory = 1000;
  private readonly routingChain = new Set<string>(); // tracks active routing chain to prevent cycles

  constructor(config: Partial<RouterConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.initializeCircuitBreakers();
    this.initializeFreeTierLimits();
  }

  /** Register a provider with the router. */
  registerProvider(provider: AIProvider): void {
    this.providers.set(provider.id, provider);
    if (!this.circuitBreakers.has(provider.id)) {
      this.circuitBreakers.set(provider.id, new CircuitBreaker());
    }
    if (!this.freeTierLimits.has(provider.id)) {
      this.freeTierLimits.set(provider.id, {
        provider: provider.id,
        requestsPerDay: null,
        tokensPerDay: null,
        requestsUsedToday: 0,
        tokensUsedToday: 0,
        resetAt: Date.now() + 86400000,
        isExhausted: false,
      });
    }
  }

  /** Get all registered providers. */
  getProviders(): ProviderId[] {
    return [...this.providers.keys()];
  }

  /** Check if a provider is registered and configured. */
  isProviderReady(providerId: ProviderId): boolean {
    const provider = this.providers.get(providerId);
    if (!provider) return false;
    const breaker = this.circuitBreakers.get(providerId);
    if (breaker?.isOpen()) return false;
    return provider.isConfigured && provider.isEnabled;
  }

  /**
   * Execute a chat turn with intelligent task-based routing.
   * Classifies the task, selects the best validated model, and handles fallback.
   */
  async executeTurn(
    messages: ChatMessage[],
    options: {
      taskCategory?: string;
      preferredProvider?: ProviderId;
      preferredModel?: string;
      forceFree?: boolean;
      tools?: ToolDefinition[];
      onDelta?: (text: string) => void;
    } = {}
  ): Promise<RouterTurnResult> {
    const { taskCategory, preferredProvider, preferredModel, forceFree = false, tools, onDelta } = options;

    // Classify the task if no category provided
    const classification = taskCategory
      ? { category: taskCategory as any, confidence: 1, requiredCapabilities: [], suggestedModels: [], reasoning: "Provided by caller" }
      : classifyTask(messages[messages.length - 1]?.content ?? "");

    // Prevent circular routing
    const chainKey = `${classification.category}:${preferredModel ?? "auto"}`;
    if (this.config.preventCircularRouting && this.routingChain.has(chainKey)) {
      throw new Error(`Circular routing detected for task "${classification.category}"`);
    }

    this.routingChain.add(chainKey);
    try {
      return await this.executeWithRouting(messages, classification, { preferredProvider, preferredModel, forceFree, tools, onDelta });
    } finally {
      this.routingChain.delete(chainKey);
    }
  }

  private async executeWithRouting(
    messages: ChatMessage[],
    classification: TaskClassification,
    options: {
      preferredProvider?: ProviderId;
      preferredModel?: string;
      forceFree?: boolean;
      tools?: ToolDefinition[];
      onDelta?: (text: string) => void;
    }
  ): Promise<RouterTurnResult> {
    const { preferredProvider, preferredModel, forceFree, tools, onDelta } = options;

    // Build candidate model list
    const candidates = this.buildCandidateList(classification, preferredProvider, preferredModel, forceFree);

    if (candidates.length === 0) {
      throw new Error("No available models for this task. Configure at least one AI provider.");
    }

    let lastError: Error | null = null;
    let attempts = 0;

    for (const candidate of candidates) {
      attempts++;
      const provider = this.providers.get(candidate.provider);
      if (!provider) continue;

      // Check circuit breaker
      const breaker = this.circuitBreakers.get(candidate.provider);
      if (breaker?.isOpen()) continue;

      // Check free-tier limits
      if (this.config.prioritizeFree && candidate.isFree) {
        const limit = this.freeTierLimits.get(candidate.provider);
        if (limit?.isExhausted) continue;
      }

      // Check if paid models are allowed
      if (!this.config.allowPaid && !candidate.isFree) continue;

      try {
        this.routingChain.add(`${candidate.provider}:${candidate.model}`);
        try {
          const result = await this.callProviderWithRetry(
            provider,
            candidate.model,
            messages,
            { tools, onDelta, ...(options as any) }
          );

          // Record success
          breaker?.recordSuccess();
          this.recordUsage(candidate.provider, candidate.model, result.usage, true, null);

          const decision: RoutingDecision = {
            provider: candidate.provider,
            model: candidate.model,
            taskCategory: classification.category,
            reason: `Selected ${candidate.provider}/${candidate.model} for ${classification.category} (confidence ${(classification.confidence * 100).toFixed(0)}%)`,
            isFree: candidate.isFree,
            fallback: attempts > 1,
          };
          this.recordRoutingDecision(decision);

          return {
            text: result.text,
            provider: candidate.provider,
            model: candidate.model,
            usage: result.usage,
            toolCalls: result.toolCalls,
            decision,
            attempts,
          };
        } finally {
          this.routingChain.delete(`${candidate.provider}:${candidate.model}`);
        }
      } catch (error: any) {
        lastError = error instanceof Error ? error : new Error(String(error));
        const classified = provider.classifyError(error);
        breaker?.recordFailure();
        this.recordUsage(candidate.provider, candidate.model, undefined, false, classified.type);

        // If permanent error, don't retry this model
        if (!classified.retryable && classified.type !== "rate_limit") {
          continue;
        }

        // If we've exhausted fallback attempts, stop
        if (attempts >= this.config.maxFallbackAttempts) break;

        // Brief delay before next fallback
        await this.delay(classified.retryAfterMs ?? this.config.retryBaseDelayMs * attempts);
      }
    }

    throw lastError || new Error("All providers failed for this task");
  }

  /** Build a prioritized list of candidate models for a task. */
  private buildCandidateList(
    classification: TaskClassification,
    preferredProvider?: ProviderId,
    preferredModel?: string,
    forceFree: boolean = false
  ): Array<{ provider: ProviderId; model: string; isFree: boolean }> {
    const candidates: Array<{ provider: ProviderId; model: string; isFree: boolean }> = [];
    const seen = new Set<string>();

    const addCandidate = (provider: ProviderId, model: string, isFree: boolean) => {
      const key = `${provider}:${model}`;
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push({ provider, model, isFree });
    };

    // 1. Preferred model/provider first
    if (preferredModel && preferredProvider) {
      addCandidate(preferredProvider, preferredModel, this.isModelFree(preferredProvider, preferredModel));
    } else if (preferredModel) {
      for (const providerId of this.getProviders()) {
        addCandidate(providerId, preferredModel, this.isModelFree(providerId, preferredModel));
      }
    } else if (preferredProvider) {
      const provider = this.providers.get(preferredProvider);
      if (provider) {
        for (const model of provider.getConfiguredModels()) {
          addCandidate(preferredProvider, model, this.isModelFree(preferredProvider, model));
        }
      }
    }

    // 2. Best validated model for the task category
    const capabilityCategory = this.mapTaskToCapability(classification.category);
    const bestModel = modelCapabilityRegistry.getBestModelForCapability(capabilityCategory);
    if (bestModel) {
      addCandidate(bestModel.provider, bestModel.modelId, bestModel.capabilities.free);
    }

    // 3. All validated models for the capability
    const capableModels = modelCapabilityRegistry.getModelsForCapability(capabilityCategory);
    for (const model of capableModels) {
      addCandidate(model.provider, model.modelId, model.capabilities.free);
    }

    // 4. All configured providers' default models (fallback)
    for (const providerId of ALL_PROVIDERS) {
      const provider = this.providers.get(providerId);
      if (!provider || !this.isProviderReady(providerId)) continue;
      addCandidate(providerId, provider.getDefaultModel(), this.isModelFree(providerId, provider.getDefaultModel()));
    }

    // 5. If forceFree, only keep free candidates
    if (forceFree) {
      return candidates.filter((c) => c.isFree);
    }

    // Sort: free first, then by validation score
    candidates.sort((a, b) => {
      const aFree = a.isFree ? 0 : 1;
      const bFree = b.isFree ? 0 : 1;
      if (aFree !== bFree) return aFree - bFree;
      return 0;
    });

    return candidates;
  }

  private mapTaskToCapability(taskCategory: string): any {
    const map: Record<string, string> = {
      complex_reasoning: "reasoning",
      coding: "coding",
      debugging: "debugging",
      research: "research",
      general_conversation: "response_speed",
      image_analysis: "vision",
      long_documents: "long_context",
      tool_execution: "tool_calling",
      mathematics: "mathematics",
      multilingual: "multilingual",
      unknown: "response_speed",
    };
    return map[taskCategory] ?? "response_speed";
  }

  private isModelFree(provider: ProviderId, model: string): boolean {
    const metadata = modelDiscovery.findModel(model);
    // Default to true when unknown: we can't confirm a model is paid,
    // and free endpoints are prioritized.
    return metadata?.isFree ?? true;
  }

  /** Call a provider with retry logic. */
  private async callProviderWithRetry(
    provider: AIProvider,
    model: string,
    messages: ChatMessage[],
    options: { tools?: ToolDefinition[]; onDelta?: (text: string) => void; [key: string]: any }
  ): Promise<ProviderCallResult> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      try {
        const result = await provider.chat(messages, {
          model,
          maxOutputTokens: 1000,
          temperature: 0.7,
        });
        return {
          text: result.text,
          provider: provider.id,
          model,
          usage: result.usage,
          toolCalls: result.toolCalls,
        };
      } catch (error: any) {
        lastError = error instanceof Error ? error : new Error(String(error));
        const classified = provider.classifyError(error);

        if (!classified.retryable) throw lastError;
        if (attempt >= this.config.maxRetries) throw lastError;

        await this.delay(classified.retryAfterMs ?? this.config.retryBaseDelayMs * (attempt + 1));
      }
    }

    throw lastError || new Error(`Provider ${provider.id} failed for model ${model}`);
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Record usage for cost/quota tracking. */
  private recordUsage(
    provider: ProviderId,
    model: string,
    usage: { promptTokens: number; completionTokens: number } | undefined,
    success: boolean,
    errorType: ProviderErrorType | null
  ): void {
    const entry: UsageEntry = {
      provider,
      model,
      timestamp: Date.now(),
      promptTokens: usage?.promptTokens ?? 0,
      completionTokens: usage?.completionTokens ?? 0,
      cost: 0, // Free endpoints prioritized; paid cost tracking would need pricing data
      success,
      errorType,
    };
    this.usageHistory.push(entry);
    if (this.usageHistory.length > 5000) {
      this.usageHistory = this.usageHistory.slice(-5000);
    }

    // Update free tier limits
    const limit = this.freeTierLimits.get(provider);
    if (limit) {
      limit.requestsUsedToday++;
      if (usage) limit.tokensUsedToday += usage.promptTokens + usage.completionTokens;
      if (limit.requestsPerDay && limit.requestsUsedToday >= limit.requestsPerDay) {
        limit.isExhausted = true;
      }
    }
  }

  /** Record a routing decision for audit. */
  private recordRoutingDecision(decision: RoutingDecision): void {
    this.routingHistory.push(decision);
    if (this.routingHistory.length > this.maxRoutingHistory) {
      this.routingHistory = this.routingHistory.slice(-this.maxRoutingHistory);
    }
  }

  private initializeCircuitBreakers(): void {
    for (const providerId of ALL_PROVIDERS) {
      this.circuitBreakers.set(providerId, new CircuitBreaker());
    }
  }

  private initializeFreeTierLimits(): void {
    for (const providerId of ALL_PROVIDERS) {
      this.freeTierLimits.set(providerId, {
        provider: providerId,
        requestsPerDay: null,
        tokensPerDay: null,
        requestsUsedToday: 0,
        tokensUsedToday: 0,
        resetAt: Date.now() + 86400000,
        isExhausted: false,
      });
    }
  }

  /** Get usage statistics. */
  getUsageStats(): {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    freeRequests: number;
    paidRequests: number;
    byProvider: Record<ProviderId, { requests: number; successes: number; failures: number }>;
  } {
    const totalRequests = this.usageHistory.length;
    const successfulRequests = this.usageHistory.filter((u) => u.success).length;
    const failedRequests = totalRequests - successfulRequests;
    const freeRequests = this.usageHistory.filter((u) => {
      const meta = modelDiscovery.findModel(u.model);
      return meta?.isFree ?? false;
    }).length;
    const paidRequests = totalRequests - freeRequests;

    const byProvider: Record<ProviderId, { requests: number; successes: number; failures: number }> = {} as any;
    for (const providerId of ALL_PROVIDERS) {
      byProvider[providerId] = { requests: 0, successes: 0, failures: 0 };
    }
    for (const entry of this.usageHistory) {
      const stats = byProvider[entry.provider];
      if (stats) {
        stats.requests++;
        if (entry.success) stats.successes++;
        else stats.failures++;
      }
    }

    return { totalRequests, successfulRequests, failedRequests, freeRequests, paidRequests, byProvider };
  }

  /** Get routing history. */
  getRoutingHistory(): RoutingDecision[] {
    return [...this.routingHistory];
  }

  /** Get free tier status. */
  getFreeTierStatus(): FreeTierLimit[] {
    return [...this.freeTierLimits.values()];
  }

  /** Get circuit breaker status. */
  getCircuitBreakerStatus(): Record<ProviderId, { failures: number; isOpen: boolean }> {
    const status: Record<ProviderId, { failures: number; isOpen: boolean }> = {} as any;
    for (const [providerId, breaker] of this.circuitBreakers) {
      status[providerId] = { failures: breaker.failures, isOpen: breaker.isOpen() };
    }
    return status;
  }

  /** Reset circuit breaker for a provider. */
  resetCircuitBreaker(providerId: ProviderId): void {
    const breaker = this.circuitBreakers.get(providerId);
    if (breaker) breaker.recordSuccess();
  }

  /** Shutdown the router. */
  shutdown(): void {
    this.providers.clear();
    this.routingChain.clear();
  }
}

export const intelligentRouter = new IntelligentRouter();

