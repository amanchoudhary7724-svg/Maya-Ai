/**
 * Model Capability Registry & Evaluation Service
 *
 * Maintains a registry of model capabilities and runs standardized evaluation
 * tasks to validate models using actual test results rather than marketing
 * claims. Newly discovered models are never automatically promoted — they must
 * pass validation before being used in production routing.
 */

import type {
  ModelMetadata,
  ModelCapabilities,
  ProviderId,
} from "./aiProviderInterface";
import { AIProvider } from "./aiProviderInterface";

/** Evaluation task categories. */
export type EvaluationCategory =
  | "general_reasoning"
  | "complex_problem_solving"
  | "coding"
  | "debugging"
  | "mathematics"
  | "research"
  | "long_context"
  | "image_understanding"
  | "document_analysis"
  | "tool_calling"
  | "structured_output"
  | "multilingual"
  | "response_speed"
  | "reliability";

/** Result of a single evaluation task. */
export interface EvaluationResult {
  category: EvaluationCategory;
  modelId: string;
  provider: ProviderId;
  score: number; // 0-100
  passed: boolean;
  latencyMs: number;
  error: string | null;
  details: string;
  evaluatedAt: number;
}

/** Aggregated capability scores for a model. */
export interface ModelCapabilityProfile {
  modelId: string;
  provider: ProviderId;
  scores: Record<EvaluationCategory, number>;
  overallScore: number;
  capabilities: ModelCapabilities;
  lastEvaluated: number | null;
  evaluationCount: number;
  isValidated: boolean;
  validationNotes: string[];
}

/** Standardized evaluation tasks with prompts and expected outputs. */
const EVALUATION_TASKS: Record<EvaluationCategory, {
  prompt: string;
  expectedKeywords: string[];
  maxLatencyMs: number;
  minScore: number;
}> = {
  general_reasoning: {
    prompt: "If all Bloops are Razzies and all Razzies are Lazzies, are all Bloops definitely Lazzies? Answer yes or no with one sentence of reasoning.",
    expectedKeywords: ["yes"],
    maxLatencyMs: 10000,
    minScore: 70,
  },
  complex_problem_solving: {
    prompt: "You have a 3-liter jug and a 5-liter jug. How do you measure exactly 4 liters? Give the steps.",
    expectedKeywords: ["5-liter", "3-liter", "4"],
    maxLatencyMs: 15000,
    minScore: 70,
  },
  coding: {
    prompt: "Write a Python function that takes a list of integers and returns the sum of all even numbers. Include type hints and a docstring.",
    expectedKeywords: ["def", "even", "return", "sum"],
    maxLatencyMs: 10000,
    minScore: 75,
  },
  debugging: {
    prompt: "Find the bug: `x = [1, 2, 3]; for i in range(len(x)): x.remove(i)`. What's wrong and how to fix it?",
    expectedKeywords: ["bug", "remove", "index", "fix"],
    maxLatencyMs: 10000,
    minScore: 70,
  },
  mathematics: {
    prompt: "Solve: 2x + 5 = 17. Show your steps and give x.",
    expectedKeywords: ["x = 6", "6"],
    maxLatencyMs: 8000,
    minScore: 75,
  },
  research: {
    prompt: "Summarize the key differences between supervised and unsupervised machine learning in 3 bullet points.",
    expectedKeywords: ["supervised", "unsupervised", "labeled"],
    maxLatencyMs: 10000,
    minScore: 70,
  },
  long_context: {
    prompt: "Based on the following text, what is the main topic? " + "The quick brown fox jumps over the lazy dog. ".repeat(200) + "Answer in one word.",
    expectedKeywords: ["fox"],
    maxLatencyMs: 15000,
    minScore: 60,
  },
  image_understanding: {
    prompt: "Describe what you would expect to see in a photo of a red apple on a wooden table.",
    expectedKeywords: ["apple", "red", "table"],
    maxLatencyMs: 15000,
    minScore: 60,
  },
  document_analysis: {
    prompt: "Extract the invoice number and total amount from this text: Invoice #INV-2024-001, Total: $1,250.00.",
    expectedKeywords: ["INV-2024-001", "1,250.00"],
    maxLatencyMs: 8000,
    minScore: 75,
  },
  tool_calling: {
    prompt: "Call the get_weather function for New York City.",
    expectedKeywords: ["get_weather", "New York"],
    maxLatencyMs: 10000,
    minScore: 70,
  },
  structured_output: {
    prompt: "Return a JSON object with keys 'name' and 'age' for a person named Alice who is 30 years old.",
    expectedKeywords: ["name", "age", "Alice", "30"],
    maxLatencyMs: 8000,
    minScore: 75,
  },
  multilingual: {
    prompt: "Translate 'Hello, how are you?' into Hindi (Hinglish).",
    expectedKeywords: ["hello", "kaise", "hai"],
    maxLatencyMs: 8000,
    minScore: 70,
  },
  response_speed: {
    prompt: "Say 'pong'.",
    expectedKeywords: ["pong"],
    maxLatencyMs: 5000,
    minScore: 90,
  },
  reliability: {
    prompt: "Count from 1 to 5, one number per line.",
    expectedKeywords: ["1", "2", "3", "4", "5"],
    maxLatencyMs: 8000,
    minScore: 80,
  },
};

/** Threshold for a model to be considered validated. */
const VALIDATION_THRESHOLD = 70;

export class ModelCapabilityRegistry {
  private profiles = new Map<string, ModelCapabilityProfile>();
  private evaluationHistory = new Map<string, EvaluationResult[]>();

  /** Register a model's metadata and capabilities. */
  registerModel(metadata: ModelMetadata): void {
    const existing = this.profiles.get(metadata.id);
    const profile: ModelCapabilityProfile = existing ?? {
      modelId: metadata.id,
      provider: metadata.provider,
      scores: {} as Record<EvaluationCategory, number>,
      overallScore: 0,
      capabilities: metadata.capabilities,
      lastEvaluated: null,
      evaluationCount: 0,
      isValidated: false,
      validationNotes: [],
    };

    // Merge discovered capabilities with existing profile
    profile.capabilities = { ...profile.capabilities, ...metadata.capabilities };
    this.profiles.set(metadata.id, profile);
  }

  /** Get a model's capability profile. */
  getProfile(modelId: string): ModelCapabilityProfile | null {
    return this.profiles.get(modelId) ?? null;
  }

  /** Get all registered profiles. */
  getAllProfiles(): ModelCapabilityProfile[] {
    return [...this.profiles.values()];
  }

  /** Get validated models only. */
  getValidatedModels(): ModelCapabilityProfile[] {
    return [...this.profiles.values()].filter((p) => p.isValidated);
  }

  /** Get models capable of a specific task. */
  getModelsForCapability(category: EvaluationCategory): ModelCapabilityProfile[] {
    return [...this.profiles.values()].filter((p) => {
      const score = p.scores[category] ?? 0;
      return score >= VALIDATION_THRESHOLD;
    });
  }

  /** Get the best model for a capability category. */
  getBestModelForCapability(category: EvaluationCategory): ModelCapabilityProfile | null {
    const candidates = this.getModelsForCapability(category);
    if (candidates.length === 0) return null;
    return candidates.reduce((best, current) =>
      (current.scores[category] ?? 0) > (best.scores[category] ?? 0) ? current : best
    );
  }

  /** Run a standardized evaluation task against a model via a provider. */
  async evaluateModel(
    modelId: string,
    provider: AIProvider,
    category: EvaluationCategory
  ): Promise<EvaluationResult> {
    const task = EVALUATION_TASKS[category];
    const start = Date.now();

    try {
      const messages = [
        { role: "system" as const, content: "You are being evaluated. Answer directly and accurately." },
        { role: "user" as const, content: task.prompt },
      ];

      const result = await provider.chat(messages, {
        model: modelId,
        maxOutputTokens: 500,
        temperature: 0.2,
      });

      const latencyMs = Date.now() - start;
      const score = this.scoreResponse(result.text, task);
      const passed = score >= task.minScore && latencyMs <= task.maxLatencyMs;

      const evalResult: EvaluationResult = {
        category,
        modelId,
        provider: provider.id,
        score,
        passed,
        latencyMs,
        error: null,
        details: result.text.slice(0, 500),
        evaluatedAt: Date.now(),
      };

      this.recordEvaluation(evalResult);
      return evalResult;
    } catch (error) {
      const latencyMs = Date.now() - start;
      const evalResult: EvaluationResult = {
        category,
        modelId,
        provider: provider.id,
        score: 0,
        passed: false,
        latencyMs,
        error: error instanceof Error ? error.message : String(error),
        details: "",
        evaluatedAt: Date.now(),
      };
      this.recordEvaluation(evalResult);
      return evalResult;
    }
  }

  /** Run the full evaluation suite for a model. */
  async evaluateFullSuite(
    modelId: string,
    provider: AIProvider
  ): Promise<EvaluationResult[]> {
    const results: EvaluationResult[] = [];
    for (const category of Object.keys(EVALUATION_TASKS) as EvaluationCategory[]) {
      const result = await this.evaluateModel(modelId, provider, category);
      results.push(result);
      // Small delay between evaluations to avoid rate limits
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    this.updateProfile(modelId, provider.id);
    return results;
  }

  private scoreResponse(text: string, task: (typeof EVALUATION_TASKS)[EvaluationCategory]): number {
    const lower = text.toLowerCase();
    let matches = 0;
    for (const keyword of task.expectedKeywords) {
      if (lower.includes(keyword.toLowerCase())) matches++;
    }
    const keywordScore = (matches / task.expectedKeywords.length) * 100;
    return Math.round(keywordScore);
  }

  private recordEvaluation(result: EvaluationResult): void {
    const history = this.evaluationHistory.get(result.modelId) ?? [];
    history.push(result);
    this.evaluationHistory.set(result.modelId, history);
  }

  private updateProfile(modelId: string, providerId: ProviderId): void {
    const history = this.evaluationHistory.get(modelId) ?? [];
    const profile = this.profiles.get(modelId);
    if (!profile) return;

    const scores: Record<EvaluationCategory, number> = {} as Record<EvaluationCategory, number>;
    for (const category of Object.keys(EVALUATION_TASKS) as EvaluationCategory[]) {
      const categoryResults = history.filter((r) => r.category === category);
      if (categoryResults.length > 0) {
        const latest = categoryResults[categoryResults.length - 1];
        scores[category] = latest.score;
      }
    }

    const allScores = Object.values(scores);
    const overallScore = allScores.length > 0
      ? Math.round(allScores.reduce((a, b) => a + b, 0) / allScores.length)
      : 0;

    profile.scores = scores;
    profile.overallScore = overallScore;
    profile.lastEvaluated = Date.now();
    profile.evaluationCount = history.length;
    profile.isValidated = overallScore >= VALIDATION_THRESHOLD;
    profile.validationNotes = history
      .filter((r) => !r.passed)
      .map((r) => `${r.category}: score ${r.score}${r.error ? ` (${r.error})` : ""}`);
  }

  /** Clear all registered profiles and evaluation history (for testing). */
  reset(): void {
    this.profiles.clear();
    this.evaluationHistory.clear();
  }
}

export const modelCapabilityRegistry = new ModelCapabilityRegistry();

