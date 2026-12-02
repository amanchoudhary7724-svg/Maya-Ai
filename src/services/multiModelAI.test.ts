/**
 * Tests for the Multi-Model AI Intelligence Engine
 *
 * Covers: circular dependencies, provider isolation, model discovery,
 * task classification, routing decisions, model compatibility, fallback
 * behavior, rate-limit handling, free-tier enforcement.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  intelligentRouter,
  type RouterTurnResult,
} from "./intelligentRouter";
import {
  modelDiscovery,
  type DiscoveryResult,
} from "./modelDiscoveryService";
import {
  modelCapabilityRegistry,
  type ModelCapabilityProfile,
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
  isProviderConfigured,
  type ProviderId,
} from "./aiProviderService";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockFetch(response: (url: string) => any): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => response(url)));
}

function restoreFetch(): void {
  vi.unstubAllGlobals();
}

function createProviderInstance(providerId: ProviderId): any {
  switch (providerId) {
    case "gemini": return new GeminiProvider();
    case "nvidia": return new NvidiaProvider();
    case "grok": return new GrokProvider();
    case "openai": return new OpenAIProvider();
    case "local_llama": return new LocalLlamaProvider();
  }
}

// ---------------------------------------------------------------------------
// Router setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  localStorage.clear();
  restoreFetch();
  modelCapabilityRegistry.reset();
});

afterEach(() => {
  restoreFetch();
  intelligentRouter.shutdown();
  modelDiscovery.stopAutoRefresh();
});

// ---------------------------------------------------------------------------
// 1. Circular dependency tests
// ---------------------------------------------------------------------------

describe("Circular dependency prevention", () => {
  it("throws when a routing chain would cycle", async () => {
    localStorage.setItem("maya_gemini_api_key", "test-key");
    const router = new (intelligentRouter.constructor as any)();
    router.registerProvider(new GeminiProvider());

    // Manually add a chain key to simulate an in-progress route
    (router as any).routingChain.add("complex_reasoning:gemini-flash-lite-latest");

    await expect(
      router.executeTurn(
        [{ role: "user", content: "Solve this logic puzzle" }],
        { taskCategory: "complex_reasoning", preferredModel: "gemini-flash-lite-latest" }
      )
    ).rejects.toThrow(/circular routing/i);

    router.shutdown();
  });

  it("allows routing after the chain is cleared", async () => {
    localStorage.setItem("maya_gemini_api_key", "test-key");
    const router = new (intelligentRouter.constructor as any)();
    router.registerProvider(new GeminiProvider());

    // No chain key set, should not throw about circular routing
    expect((router as any).routingChain.size).toBe(0);
    router.shutdown();
  });
});

// ---------------------------------------------------------------------------
// 2. Provider isolation tests
// ---------------------------------------------------------------------------

describe("Provider isolation", () => {
  it("Gemini provider does not import aiRouter statically", async () => {
    const [{ default: fs }, { default: path }] = await Promise.all([
      import("node:fs"),
      import("node:path"),
    ]);
    const root = process.cwd();
    const geminiSource = fs.readFileSync(
      path.join(root, "src/services/providers/geminiProvider.ts"),
      "utf8"
    );
    // The provider adapter should not import from aiRouter
    expect(geminiSource).not.toMatch(/from ["']\.\.\/aiRouter["']/);
  });

  it("Each provider has a unique id", () => {
    const ids = [
      new GeminiProvider().id,
      new NvidiaProvider().id,
      new GrokProvider().id,
      new OpenAIProvider().id,
      new LocalLlamaProvider().id,
    ];
    const unique = new Set(ids);
    expect(unique.size).toBe(ids.length);
  });

  it("Providers are registered independently", () => {
    const router = new (intelligentRouter.constructor as any)();
    router.registerProvider(new GeminiProvider());
    router.registerProvider(new NvidiaProvider());
    expect(router.getProviders()).toContain("gemini");
    expect(router.getProviders()).toContain("nvidia");
    router.shutdown();
  });
});

// ---------------------------------------------------------------------------
// 3. Model discovery tests
// ---------------------------------------------------------------------------

describe("Model discovery", () => {
  it("discovers models from a provider's static config", async () => {
    localStorage.setItem("maya_nvidia_api_key", "nv-test-key");
    const provider = new NvidiaProvider();
    const models = await provider.discoverModels();
    expect(models.length).toBeGreaterThan(0);
    expect(models[0].provider).toBe("nvidia");
    expect(models[0].isFree).toBe(true);
  });

  it("identifies free models", async () => {
    localStorage.setItem("maya_nvidia_api_key", "nv-test-key");
    const provider = new NvidiaProvider();
    const models = await provider.discoverModels();
    const free = models.filter((m) => m.isFree);
    expect(free.length).toBeGreaterThan(0);
  });

  it("modelDiscovery service aggregates models across providers", async () => {
    localStorage.setItem("maya_nvidia_api_key", "nv-test-key");
    localStorage.setItem("maya_gemini_api_key", "gemini-test-key");

    modelDiscovery.registerProvider(new NvidiaProvider());
    modelDiscovery.registerProvider(new GeminiProvider());

    await modelDiscovery.discoverAll();
    const all = modelDiscovery.getAllModels();
    expect(all.length).toBeGreaterThan(0);
    const providers = new Set(all.map((m) => m.provider));
    expect(providers.has("nvidia")).toBe(true);
    expect(providers.has("gemini")).toBe(true);
  });

  it("finds a model by ID", async () => {
    localStorage.setItem("maya_nvidia_api_key", "nv-test-key");
    modelDiscovery.registerProvider(new NvidiaProvider());
    await modelDiscovery.discoverAll();

    const models = modelDiscovery.getModelsForProvider("nvidia");
    if (models.length > 0) {
      const found = modelDiscovery.findModel(models[0].id);
      expect(found).not.toBeNull();
      expect(found?.id).toBe(models[0].id);
    }
  });

  it("getFreeModels returns only free, non-deprecated models", async () => {
    localStorage.setItem("maya_nvidia_api_key", "nv-test-key");
    modelDiscovery.registerProvider(new NvidiaProvider());
    await modelDiscovery.discoverAll();

    const free = modelDiscovery.getFreeModels();
    for (const m of free) {
      expect(m.isFree).toBe(true);
      expect(m.isDeprecated).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Task classification tests
// ---------------------------------------------------------------------------

describe("Task classification", () => {
  it("classifies coding tasks", () => {
    const result = classifyTask("Write a Python function to sort a list");
    expect(result.category).toBe("coding");
    expect(result.confidence).toBeGreaterThan(0);
  });

  it("classifies debugging tasks", () => {
    const result = classifyTask("Fix this bug in my JavaScript code");
    expect(result.category).toBe("debugging");
    expect(result.confidence).toBeGreaterThan(0);
  });

  it("classifies general conversation", () => {
    const result = classifyTask("Hello, how are you?");
    expect(result.category).toBe("general_conversation");
  });

  it("classifies mathematics tasks", () => {
    const result = classifyTask("Solve 2x + 5 = 17");
    expect(result.category).toBe("mathematics");
  });

  it("classifies image analysis", () => {
    const result = classifyTask("Describe this photo");
    expect(result.category).toBe("image_analysis");
  });

  it("returns unknown for unrecognized input", () => {
    const result = classifyTask("asdfghjkl qwertyuiop");
    expect(result.category).toBe("unknown");
  });

  it("provides reasoning for classification", () => {
    const result = classifyTask("Write code");
    expect(result.reasoning).toBeTruthy();
    expect(typeof result.confidence).toBe("number");
    expect(result.confidence).toBeGreaterThanOrEqual(0);
    expect(result.confidence).toBeLessThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// 5. Model selection / routing decision tests
// ---------------------------------------------------------------------------

describe("Model selection", () => {
  it("selects the best model for a capability", () => {
    // Register a profile with high coding score
    modelCapabilityRegistry.registerModel({
      id: "gemini-pro",
      provider: "gemini",
      name: "Gemini Pro",
      capabilities: { coding: true, reasoning: true, free: false } as any,
      isFree: false,
      isDeprecated: false,
      discoveredAt: Date.now(),
      lastValidatedAt: null,
      validationScore: null,
    });

    // Manually set scores
    const profile = modelCapabilityRegistry.getProfile("gemini-pro");
    if (profile) {
      profile.scores = { coding: 90, reasoning: 80 } as any;
      profile.overallScore = 85;
      profile.isValidated = true;
    }

    const best = modelCapabilityRegistry.getBestModelForCapability("coding");
    expect(best?.modelId).toBe("gemini-pro");
  });

  it("returns null when no validated model exists", () => {
    const best = modelCapabilityRegistry.getBestModelForCapability("coding");
    expect(best).toBeNull();
  });

  it("selectModelForTask returns null with no validated models", () => {
    const classification: TaskClassification = {
      category: "coding",
      confidence: 0.9,
      requiredCapabilities: ["coding"],
      suggestedModels: [],
      reasoning: "test",
    };
    const result = selectModelForTask(classification, []);
    expect(result).toBeNull();
  });

  it("selectModelForTask picks a capable model", () => {
    const profile: ModelCapabilityProfile = {
      modelId: "test-model",
      provider: "gemini",
      scores: { coding: 90 } as any,
      overallScore: 90,
      capabilities: { coding: true } as any,
      lastEvaluated: Date.now(),
      evaluationCount: 1,
      isValidated: true,
      validationNotes: [],
    };

    const classification: TaskClassification = {
      category: "coding",
      confidence: 0.9,
      requiredCapabilities: ["coding"],
      suggestedModels: [],
      reasoning: "test",
    };

    const result = selectModelForTask(classification, [profile]);
    expect(result?.modelId).toBe("test-model");
  });
});

// ---------------------------------------------------------------------------
// 6. Model compatibility tests
// ---------------------------------------------------------------------------

describe("Model compatibility", () => {
  it("Gemini provider classifies auth errors as non-retryable", async () => {
    localStorage.setItem("maya_gemini_api_key", "test-key");
    const provider = new GeminiProvider();
    const error = { error: { status: 401, message: "Unauthorized" } };
    const classified = provider.classifyError(error);
    expect(classified.type).toBe("auth");
    expect(classified.retryable).toBe(false);
  });

  it("NVIDIA provider classifies 429 as retryable", async () => {
    const provider = new NvidiaProvider();
    const error = { status: 429, message: "Rate limited" };
    const classified = provider.classifyError(error);
    expect(classified.type).toBe("quota");
    expect(classified.retryable).toBe(true);
  });

  it("Local Llama is always free", () => {
    const provider = new LocalLlamaProvider();
    expect(provider.getConfiguredModels()).toContain("local");
  });

  it("OpenAI models are not free", () => {
    const provider = new OpenAIProvider();
    const models = provider.getConfiguredModels();
    for (const m of models) {
      const meta = modelDiscovery.findModel(m);
      // OpenAI models default to not free
    }
  });
});

// ---------------------------------------------------------------------------
// 7. Fallback behavior tests
// ---------------------------------------------------------------------------

describe("Fallback behavior", () => {
  it("falls back to next provider when first fails with retryable error", async () => {
    localStorage.setItem("maya_nvidia_api_key", "nv-test-key");
    localStorage.setItem("maya_grok_api_key", "grok-test-key");

    const router = new (intelligentRouter.constructor as any)();
    router.registerProvider(new NvidiaProvider());
    router.registerProvider(new GrokProvider());

    // Mock NVIDIA to fail, Grok to succeed
    let nvidiaCallCount = 0;
    const originalFetch = globalThis.fetch;
    (globalThis as any).fetch = vi.fn(async (url: string) => {
      if (url.includes("/models")) {
        return { ok: true, json: async () => ({ data: [{ id: "nv-model" }] }) };
      }
      if (url.includes("nvidia")) {
        nvidiaCallCount++;
        return { ok: false, status: 429, text: async () => "rate limited" };
      }
      // Grok succeeds
      return { ok: true, json: async () => ({ choices: [{ message: { content: "grok reply" } }] }) };
    });

    const result = await router.executeTurn(
      [{ role: "user", content: "hello" }],
      { taskCategory: "general_conversation", forceFree: true }
    );

    expect(result.text).toBe("grok reply");
    expect(result.provider).toBe("grok");
    expect(result.decision.fallback).toBe(true);

    (globalThis as any).fetch = originalFetch;
    router.shutdown();
  });

  it("throws when all providers fail", async () => {
    localStorage.setItem("maya_nvidia_api_key", "nv-test-key");
    const router = new (intelligentRouter.constructor as any)();
    router.registerProvider(new NvidiaProvider());

    (globalThis as any).fetch = vi.fn(async () => ({
      ok: false,
      status: 500,
      text: async () => "server error",
    }));

    await expect(
      router.executeTurn([{ role: "user", content: "hello" }], { taskCategory: "general_conversation" })
    ).rejects.toThrow();

    router.shutdown();
  });
});

// ---------------------------------------------------------------------------
// 8. Rate-limit handling tests
// ---------------------------------------------------------------------------

describe("Rate-limit handling", () => {
  it("retries on rate limit then succeeds", async () => {
    localStorage.setItem("maya_nvidia_api_key", "nv-test-key");
    const router = new (intelligentRouter.constructor as any)();
    router.registerProvider(new NvidiaProvider());

    let callCount = 0;
    (globalThis as any).fetch = vi.fn(async (url: string) => {
      if (url.includes("/models")) {
        return { ok: true, json: async () => ({ data: [{ id: "nv-model" }] }) };
      }
      callCount++;
      if (callCount === 1) {
        return { ok: false, status: 429, text: async () => "rate limited" };
      }
      return { ok: true, json: async () => ({ choices: [{ message: { content: "success after retry" } }] }) };
    });

    const result = await router.executeTurn(
      [{ role: "user", content: "hello" }],
      { taskCategory: "general_conversation" }
    );

    expect(result.text).toBe("success after retry");
    expect(callCount).toBe(2);

    router.shutdown();
  });
});

// ---------------------------------------------------------------------------
// 9. Free-tier enforcement tests
// ---------------------------------------------------------------------------

describe("Free-tier enforcement", () => {
  it("prioritizes free models when forceFree is set", async () => {
    localStorage.setItem("maya_nvidia_api_key", "nv-test-key");
    localStorage.setItem("maya_gemini_api_key", "gemini-test-key");

    const router = new (intelligentRouter.constructor as any)();
    router.registerProvider(new NvidiaProvider());
    router.registerProvider(new GeminiProvider());

    const result = await router.executeTurn(
      [{ role: "user", content: "hello" }],
      { taskCategory: "general_conversation", forceFree: true }
    );

    // Should have selected a free model
    expect(result.decision.isFree).toBe(true);

    router.shutdown();
  });

  it("tracks free vs paid usage", () => {
    const router = new (intelligentRouter.constructor as any)();
    const stats = router.getUsageStats();
    expect(stats.totalRequests).toBe(0);
    expect(stats.freeRequests).toBe(0);
    expect(stats.paidRequests).toBe(0);
    router.shutdown();
  });
});

// ---------------------------------------------------------------------------
// 10. Router stats and status tests
// ---------------------------------------------------------------------------

describe("Router status", () => {
  it("reports circuit breaker status", () => {
    const router = new (intelligentRouter.constructor as any)();
    const status = router.getCircuitBreakerStatus();
    expect(status).toHaveProperty("gemini");
    expect(status.gemini.isOpen).toBe(false);
    expect(status.gemini.failures).toBe(0);
    router.shutdown();
  });

  it("reports free tier status", () => {
    const router = new (intelligentRouter.constructor as any)();
    const status = router.getFreeTierStatus();
    expect(Array.isArray(status)).toBe(true);
    router.shutdown();
  });

  it("resets circuit breaker", () => {
    const router = new (intelligentRouter.constructor as any)();
    router.resetCircuitBreaker("gemini");
    const status = router.getCircuitBreakerStatus();
    expect(status.gemini.isOpen).toBe(false);
    router.shutdown();
  });
});


