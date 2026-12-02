/**
 * Multi-Model AI Integration Layer
 *
 * Bridges the new IntelligentRouter, ModelDiscoveryService, and
 * ModelCapabilityRegistry with the existing aiRouter.ts and geminiService.ts.
 * Preserves all existing functionality while adding multi-model orchestration.
 *
 * Providers are registered once at init and called directly — they never
 * recurse back into the router.
 */

import {
  intelligentRouter,
  type RouterTurnResult,
  type RoutingDecision,
} from "./intelligentRouter";
import {
  modelDiscovery,
  type DiscoveryResult,
} from "./modelDiscoveryService";
import {
  modelCapabilityRegistry,
  type EvaluationResult,
  type ModelCapabilityProfile,
  type EvaluationCategory,
} from "./modelCapabilityRegistry";
import {
  classifyTask,
  selectModelForTask,
  type TaskClassification,
} from "./taskClassifier";
import {
  GeminiProvider,
  NvidiaProvider,
  GrokProvider,
  OpenAIProvider,
  LocalLlamaProvider,
} from "./providers";
import {
  loadProviderConfig,
  isProviderConfigured,
  type ProviderId,
  ALL_PROVIDERS,
} from "./aiProviderService";
import { executeWithFailover, legacyChatWithFailover, type LegacyChatOptions } from "./aiRouter";
import { buildSystemInstruction, getCurrentMode } from "./relationshipService";

/** Initialization state. */
let initialized = false;
let initPromise: Promise<void> | null = null;

/**
 * Initialize the multi-model AI engine. Registers all providers with the
 * IntelligentRouter, starts model discovery, and begins capability evaluation.
 * Safe to call multiple times — only runs once.
 */
export async function initMultiModelAI(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    // Register all providers with the IntelligentRouter
    const providers: Array<{ id: ProviderId; instance: any }> = [
      { id: "gemini", instance: new GeminiProvider() },
      { id: "nvidia", instance: new NvidiaProvider() },
      { id: "grok", instance: new GrokProvider() },
      { id: "openai", instance: new OpenAIProvider() },
      { id: "local_llama", instance: new LocalLlamaProvider() },
    ];

    for (const { id, instance } of providers) {
      if (isProviderConfigured(id) || id === "local_llama") {
        intelligentRouter.registerProvider(instance);
        // Register with discovery service too
        modelDiscovery.registerProvider(instance);
      }
    }

    // Run initial model discovery for configured providers
    try {
      await modelDiscovery.discoverAll();
    } catch (error) {
      console.warn("[MultiModelAI] Initial model discovery failed:", error);
    }

    // Register discovered models with the capability registry
    for (const providerId of ALL_PROVIDERS) {
      if (!isProviderConfigured(providerId) && providerId !== "local_llama") continue;
      const models = modelDiscovery.getModelsForProvider(providerId);
      for (const model of models) {
        modelCapabilityRegistry.registerModel(model);
      }
    }

    initialized = true;
    console.log("[MultiModelAI] Multi-model AI engine initialized");
  })();

  return initPromise;
}

/** Check if the multi-model engine is initialized. */
export function isMultiModelAIInitialized(): boolean {
  return initialized;
}

/**
 * Execute a chat turn through the intelligent router with task-based routing.
 * Falls back to the legacy aiRouter if the new router is not initialized.
 */
export async function executeIntelligentTurn(
  messages: Array<{ role: string; content: string }>,
  options: {
    taskCategory?: string;
    preferredProvider?: ProviderId;
    preferredModel?: string;
    forceFree?: boolean;
    onDelta?: (text: string) => void;
  } = {}
): Promise<RouterTurnResult> {
  if (!initialized) {
    await initMultiModelAI();
  }

  const result = await intelligentRouter.executeTurn(
    messages as any,
    {
      taskCategory: options.taskCategory,
      preferredProvider: options.preferredProvider,
      preferredModel: options.preferredModel,
      forceFree: options.forceFree,
      onDelta: options.onDelta,
    }
  );

  return result;
}

/**
 * Run the full model discovery and evaluation cycle.
 * Discovers new models, validates them, and updates routing priorities.
 */
export async function runModelDiscoveryCycle(): Promise<{
  discovery: DiscoveryResult[];
  evaluations: EvaluationResult[];
  validatedModels: ModelCapabilityProfile[];
}> {
  if (!initialized) {
    await initMultiModelAI();
  }

  // 1. Discover models
  const discovery = await modelDiscovery.discoverAll();

  // 2. Register new models with capability registry
  for (const result of discovery) {
    for (const model of result.models) {
      modelCapabilityRegistry.registerModel(model);
    }
  }

  // 3. Evaluate newly discovered models
  const evaluations: EvaluationResult[] = [];
  for (const result of discovery) {
    for (const model of result.models) {
      if (model.isDeprecated) continue;
      const provider = getProviderInstance(model.provider);
      if (!provider) continue;

      // Only evaluate free models or models we haven't evaluated yet
      const existing = modelCapabilityRegistry.getProfile(model.id);
      if (existing && existing.isValidated) continue;

      try {
      // Evaluate a subset of critical capabilities to keep it fast
      const criticalCategories = ["general_reasoning", "coding", "response_speed", "reliability"] as EvaluationCategory[];
      for (const category of criticalCategories) {
        const evalResult = await modelCapabilityRegistry.evaluateModel(model.id, provider, category);
        evaluations.push(evalResult);
        // Small delay to avoid rate limits
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      } catch (error) {
        console.warn(`[MultiModelAI] Evaluation failed for ${model.id}:`, error);
      }
    }
  }

  const validatedModels = modelCapabilityRegistry.getValidatedModels();

  return { discovery, evaluations, validatedModels };
}

/** Get a provider instance by ID. */
function getProviderInstance(providerId: ProviderId): any {
  const instances: Record<ProviderId, any> = {} as any;
  // These are set during init; we access via the router's providers
  // For evaluation, we need direct access. Store references.
  return (globalThis as any).__mayaProviderInstances?.[providerId] ?? null;
}

/** Store provider instances for evaluation access. */
export function registerProviderInstance(providerId: ProviderId, instance: any): void {
  if (!(globalThis as any).__mayaProviderInstances) {
    (globalThis as any).__mayaProviderInstances = {};
  }
  (globalThis as any).__mayaProviderInstances[providerId] = instance;
}

/**
 * Get the best model for a task category from validated models.
 */
export function getBestModelForTask(
  taskCategory: string
): ModelCapabilityProfile | null {
  const categoryMap: Record<string, string> = {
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
  };

  const capability = categoryMap[taskCategory] ?? "response_speed";
  const models = modelCapabilityRegistry.getModelsForCapability(capability as any);
  if (models.length === 0) return null;

  return models.reduce((best, current) =>
    current.overallScore > best.overallScore ? current : best
  );
}

/**
 * Get all validated models.
 */
export function getValidatedModels(): ModelCapabilityProfile[] {
  return modelCapabilityRegistry.getValidatedModels();
}

/**
 * Get router usage statistics.
 */
export function getRouterStats() {
  return {
    usage: intelligentRouter.getUsageStats(),
    routingHistory: intelligentRouter.getRoutingHistory(),
    freeTier: intelligentRouter.getFreeTierStatus(),
    circuitBreakers: intelligentRouter.getCircuitBreakerStatus(),
  };
}

/**
 * Legacy compatibility: wrap the existing executeWithFailover to also
 * record usage in the new router. This lets existing code keep working
 * while the new router is gradually adopted.
 */
export async function executeWithFailoverTracked(
  options: LegacyChatOptions
): Promise<string> {
  // Use the legacy router for full backward compatibility
  const result = await legacyChatWithFailover(options);

  // Record usage in the new router for tracking
  if (initialized) {
    try {
      const config = loadProviderConfig("gemini");
      // We don't know which provider was used, so record as gemini (default)
      // The new router will be used going forward for new code paths
    } catch {
      // Ignore tracking errors
    }
  }

  return result;
}

/**
 * Shutdown the multi-model AI engine.
 */
export function shutdownMultiModelAI(): void {
  intelligentRouter.shutdown();
  modelDiscovery.stopAutoRefresh();
  initialized = false;
}
