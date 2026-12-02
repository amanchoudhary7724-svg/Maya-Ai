/**
 * Model Discovery Service
 *
 * Discovers newly released models from supported provider catalogs, detects
 * new model IDs and updated versions, identifies genuinely free endpoints,
 * detects deprecated/unavailable models, and refreshes the model catalog
 * automatically.
 *
 * Discovery is kept separate from production routing. Newly discovered models
 * are never automatically promoted — they must pass validation first.
 */

import type {
  AIProvider,
  ModelMetadata,
  DiscoveryResult,
  ModelCapabilities,
  ProviderId,
} from "./aiProviderInterface";
import {
  loadProviderConfig,
  isProviderConfigured,
  type AIProviderConfig,
  ALL_PROVIDERS,
  ProviderId as _ProviderId,
} from "./aiProviderService";

const DISCOVERY_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const CATALOG_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

interface CatalogEntry {
  provider: ProviderId;
  models: ModelMetadata[];
  fetchedAt: number;
}

export class ModelDiscoveryService {
  private catalog = new Map<ProviderId, CatalogEntry>();
  private listeners: Array<(result: DiscoveryResult) => void> = [];
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private isRefreshing = false;

  /** Register a provider for discovery. */
  registerProvider(provider: AIProvider): void {
    // Providers are discovered on demand via their discoverModels() method.
    void provider.discoverModels().then((models) => {
      this.catalog.set(provider.id, {
        provider: provider.id,
        models,
        fetchedAt: Date.now(),
      });
      this.emitDiscovery(provider.id, models);
    });
  }

  /** Discover models for all configured providers. */
  async discoverAll(): Promise<DiscoveryResult[]> {
    const results: DiscoveryResult[] = [];

    for (const providerId of ALL_PROVIDERS) {
      if (!isProviderConfigured(providerId)) continue;

      try {
        const config = loadProviderConfig(providerId);
        const models = await this.discoverProviderModels(providerId, config);
        const entry: CatalogEntry = {
          provider: providerId,
          models,
          fetchedAt: Date.now(),
        };
        this.catalog.set(providerId, entry);

        const previous = this.catalog.get(providerId);
        const previousIds = previous ? new Set(previous.models.map((m) => m.id)) : new Set();
        const currentIds = new Set(models.map((m) => m.id));

        const newModels = models
          .filter((m) => !previousIds.has(m.id))
          .map((m) => m.id);
        const deprecatedModels = models.filter((m) => m.isDeprecated).map((m) => m.id);
        const freeModels = models.filter((m) => m.isFree).map((m) => m.id);

        results.push({
          provider: providerId,
          models,
          newModels,
          deprecatedModels,
          freeModels,
          errors: [],
        });

        this.emitDiscovery(providerId, models);
      } catch (error) {
        results.push({
          provider: providerId,
          models: [],
          newModels: [],
          deprecatedModels: [],
          freeModels: [],
          errors: [error instanceof Error ? error.message : String(error)],
        });
      }
    }

    return results;
  }

  /** Discover models for a single provider using its catalog endpoint. */
  private async discoverProviderModels(
    providerId: ProviderId,
    config: AIProviderConfig
  ): Promise<ModelMetadata[]> {
    // Try the provider's /models endpoint first.
    try {
      const response = await fetch(`${config.baseUrl}/models`, {
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(10000),
      });

      if (response.ok) {
        const data = await response.json();
        return this.parseCatalogResponse(providerId, data, config);
      }
    } catch {
      // Fall through to static configured models.
    }

    // Fallback: use the statically configured model list.
    return config.availableModels.map((modelId) => ({
      id: modelId,
      provider: providerId,
      name: modelId,
      capabilities: defaultCapabilities(),
      isFree: false,
      isDeprecated: false,
      discoveredAt: Date.now(),
      lastValidatedAt: null,
      validationScore: null,
    }));
  }

  private parseCatalogResponse(
    providerId: ProviderId,
    data: any,
    config: AIProviderConfig
  ): ModelMetadata[] {
    const rawModels: Array<{ id: string; [key: string]: any }> =
      Array.isArray(data) ? data : data.data ?? [];

    return rawModels.map((m) => ({
      id: m.id,
      provider: providerId,
      name: m.id,
      capabilities: inferCapabilities(m.id),
      contextWindow: m.context_window ?? m.max_tokens,
      maxOutputTokens: m.max_output_tokens,
      isFree: this.isFreeModel(providerId, m.id),
      isDeprecated: Boolean(m.deprecated),
      discoveredAt: Date.now(),
      lastValidatedAt: null,
      validationScore: null,
    }));
  }

  /** Heuristic: identify genuinely free endpoints. */
  private isFreeModel(providerId: ProviderId, modelId: string): boolean {
    const lower = modelId.toLowerCase();
    // NVIDIA NIM offers free models (build.nvidia.com free tier)
    if (providerId === "nvidia") return true;
    // Local Llama is always free
    if (providerId === "local_llama") return true;
    // Grok free tier models
    if (providerId === "grok" && (lower.includes("free") || lower.includes("mini"))) return true;
    // OpenAI has no genuinely free chat models
    if (providerId === "openai") return false;
    // Gemini flash-lite is free tier
    if (providerId === "gemini" && (lower.includes("lite") || lower.includes("flash"))) return true;
    return false;
  }

  /** Get all discovered models across providers. */
  getAllModels(): ModelMetadata[] {
    const all: ModelMetadata[] = [];
    for (const entry of this.catalog.values()) {
      all.push(...entry.models);
    }
    return all;
  }

  /** Get models for a specific provider. */
  getModelsForProvider(providerId: ProviderId): ModelMetadata[] {
    return this.catalog.get(providerId)?.models ?? [];
  }

  /** Find a model by ID across all providers. */
  findModel(modelId: string): ModelMetadata | null {
    for (const entry of this.catalog.values()) {
      const found = entry.models.find((m) => m.id === modelId);
      if (found) return found;
    }
    return null;
  }

  /** Get free models only. */
  getFreeModels(): ModelMetadata[] {
    return this.getAllModels().filter((m) => m.isFree && !m.isDeprecated);
  }

  /** Check if the catalog is stale and needs refresh. */
  isStale(): boolean {
    if (this.catalog.size === 0) return true;
    const now = Date.now();
    for (const entry of this.catalog.values()) {
      if (now - entry.fetchedAt > CATALOG_CACHE_TTL_MS) return true;
    }
    return false;
  }

  /** Start automatic background refresh. */
  startAutoRefresh(intervalMs: number = DISCOVERY_INTERVAL_MS): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = setInterval(() => {
      if (!this.isRefreshing) {
        void this.discoverAll();
      }
    }, intervalMs);
  }

  /** Stop automatic refresh. */
  stopAutoRefresh(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  onDiscovery(listener: (result: DiscoveryResult) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private emitDiscovery(providerId: ProviderId, models: ModelMetadata[]): void {
    const result: DiscoveryResult = {
      provider: providerId,
      models,
      newModels: models.filter((m) => m.isDeprecated === false).map((m) => m.id),
      deprecatedModels: models.filter((m) => m.isDeprecated).map((m) => m.id),
      freeModels: models.filter((m) => m.isFree).map((m) => m.id),
      errors: [],
    };
    for (const listener of this.listeners) {
      try {
        listener(result);
      } catch {
        // Listener errors must not break discovery.
      }
    }
  }
}

export const modelDiscovery = new ModelDiscoveryService();
export type { DiscoveryResult } from "./aiProviderInterface";

/** Default capabilities when unknown. */
function defaultCapabilities(): ModelCapabilities {
  return {
    reasoning: false,
    coding: false,
    debugging: false,
    mathematics: false,
    research: false,
    longContext: false,
    vision: false,
    documentAnalysis: false,
    toolCalling: false,
    structuredOutput: false,
    multilingual: true,
    streaming: false,
    free: false,
  };
}

/** Infer capabilities from model ID naming conventions. */
function inferCapabilities(modelId: string): ModelCapabilities {
  const lower = modelId.toLowerCase();
  const isPro = lower.includes("pro") || lower.includes("ultra") || lower.includes("large");
  const isFlash = lower.includes("flash") || lower.includes("lite") || lower.includes("mini");
  const isVision = lower.includes("vision") || lower.includes("vl") || lower.includes("multimodal");
  const isCoding = lower.includes("code") || lower.includes("coder") || lower.includes("dev");

  return {
    reasoning: isPro || lower.includes("reasoning") || lower.includes("o1") || lower.includes("o3"),
    coding: isCoding || isPro,
    debugging: isPro,
    mathematics: isPro,
    research: isPro || lower.includes("research") || lower.includes("deep"),
    longContext: lower.includes("long") || lower.includes("128k") || lower.includes("1m") || lower.includes("2m"),
    vision: isVision || isPro,
    documentAnalysis: isPro || isVision,
    toolCalling: isPro || isFlash,
    structuredOutput: isPro || isFlash,
    multilingual: true,
    streaming: true,
    free: isFlash || lower.includes("free"),
  };
}
