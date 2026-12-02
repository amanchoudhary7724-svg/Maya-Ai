/**
 * Task Classifier
 *
 * Determines which model is appropriate for a given task by classifying the
 * user's input into a task category and matching it against validated model
 * capabilities. Avoids unnecessary multi-model calls.
 */

import type { ModelCapabilityProfile, EvaluationCategory } from "./modelCapabilityRegistry";

/** Task categories the classifier recognizes. */
export type TaskCategory =
  | "complex_reasoning"
  | "coding"
  | "debugging"
  | "research"
  | "general_conversation"
  | "image_analysis"
  | "long_documents"
  | "tool_execution"
  | "mathematics"
  | "multilingual"
  | "unknown";

/** Classification result with confidence and required capabilities. */
export interface TaskClassification {
  category: TaskCategory;
  confidence: number; // 0-1
  requiredCapabilities: string[];
  suggestedModels: string[];
  reasoning: string;
}

/** Keywords that indicate each task category. */
const TASK_KEYWORDS: Record<TaskCategory, string[]> = {
  complex_reasoning: [
    "reason", "logic", "deduce", "infer", "conclude", "therefore", "if all",
    "syllogism", "premise", "argument", "paradox", "philosophy",
  ],
  coding: [
    "code", "program", "function", "class", "variable", "bug", "debug",
    "python", "javascript", "typescript", "react", "api", "script", "compile",
    "syntax", "algorithm", "library", "framework", "deploy",
  ],
  debugging: [
    "debug", "fix", "error", "exception", "crash", "stack trace", "not working",
    "broken", "issue", "problem with code", "why does this fail",
  ],
  research: [
    "research", "study", "paper", "survey", "analyze", "comparison",
    "difference between", "evidence", "source", "citation", "literature",
  ],
  general_conversation: [
    "hello", "hi", "hey", "how are you", "thanks", "goodbye", "chat",
    "talk", "conversation", "tell me about yourself",
  ],
  image_analysis: [
    "image", "photo", "picture", "screenshot", "see", "look at", "visual",
    "camera", "frame", "describe this image", "what's in this photo",
  ],
  long_documents: [
    "document", "pdf", "long article", "summarize this", "read this file",
    "large text", "entire", "full document", "long context",
  ],
  tool_execution: [
    "call", "send message", "open app", "launch", "turn on", "set volume",
    "take screenshot", "navigate", "search", "play", "pause", "whatsapp",
    "make a call", "send email",
  ],
  mathematics: [
    "calculate", "solve", "equation", "math", "algebra", "calculus",
    "percentage", "derivative", "integral", "matrix", "statistics",
  ],
  multilingual: [
    "translate", "hindi", "hinglish", "spanish", "french", "language",
    "in other language", "say in",
  ],
  unknown: [],
};

/** Map task categories to evaluation capability names. */
const CATEGORY_TO_CAPABILITIES: Record<TaskCategory, string[]> = {
  complex_reasoning: ["reasoning", "complex_problem_solving"],
  coding: ["coding"],
  debugging: ["debugging", "coding", "reasoning"],
  research: ["research", "tool_calling"],
  general_conversation: ["multilingual", "response_speed"],
  image_analysis: ["vision", "image_understanding"],
  long_documents: ["long_context", "document_analysis"],
  tool_execution: ["tool_calling", "structured_output"],
  mathematics: ["mathematics", "reasoning"],
  multilingual: ["multilingual"],
  unknown: [],
};

/**
 * Classify a user's input into a task category.
 * Uses keyword matching with confidence scoring.
 */
export function classifyTask(text: string): TaskClassification {
  const lower = text.toLowerCase().trim();
  const words = lower.split(/\s+/);

  let bestCategory: TaskCategory = "unknown";
  let bestScore = 0;
  let bestMatches: string[] = [];

  for (const [category, keywords] of Object.entries(TASK_KEYWORDS)) {
    const matches = keywords.filter((kw) => lower.includes(kw.toLowerCase()));
    const score = matches.length / Math.max(keywords.length, 1);
    if (score > bestScore) {
      bestScore = score;
      bestCategory = category as TaskCategory;
      bestMatches = matches;
    }
  }

  // Boost confidence for short, simple greetings
  if (bestCategory === "general_conversation" && words.length <= 5) {
    bestScore = Math.max(bestScore, 0.6);
  }

  // Debugging takes priority over coding when both "bug" and "fix" appear
  if (lower.includes("bug") && (lower.includes("fix") || lower.includes("debug"))) {
    if (bestCategory === "coding") {
      bestCategory = "debugging";
      bestScore = Math.max(bestScore, 0.7);
    }
  }

  // Image analysis: check for image-related context
  if (lower.includes("image") || lower.includes("photo") || lower.includes("picture") || lower.includes("screenshot")) {
    bestCategory = "image_analysis";
    bestScore = Math.max(bestScore, 0.5);
  }

  const confidence = Math.min(bestScore, 1);
  const requiredCapabilities = CATEGORY_TO_CAPABILITIES[bestCategory] ?? [];

  return {
    category: bestCategory,
    confidence,
    requiredCapabilities,
    suggestedModels: [], // Filled by the router based on validated models
    reasoning: `Classified as "${bestCategory}" with confidence ${(confidence * 100).toFixed(0)}% based on ${bestMatches.length} keyword match(es).`,
  };
}

/**
 * Select the best model for a classified task from validated models.
 * Falls back to general conversation model if no specialist is available.
 */
export function selectModelForTask(
  classification: TaskClassification,
  validatedModels: ModelCapabilityProfile[]
): ModelCapabilityProfile | null {
  if (validatedModels.length === 0) return null;

  // Filter models that have the required capabilities at validation threshold
  const capable = validatedModels.filter((m) =>
    classification.requiredCapabilities.every((cap) => {
      const score = m.scores[cap as any] ?? 0;
      return score >= 70;
    })
  );

  if (capable.length > 0) {
    // Return the model with the highest overall score among capable ones
    return capable.reduce((best, current) =>
      current.overallScore > best.overallScore ? current : best
    );
  }

  // Fallback: return the model with the highest overall score
  return validatedModels.reduce((best, current) =>
    current.overallScore > best.overallScore ? current : best
  );
}
