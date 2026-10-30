import { describe, expect, it } from "vitest";
import { ThinkingLevel } from "@google/genai";
import { fastThinkingConfig } from "./aiRouter";

describe("fastThinkingConfig", () => {
  it("switches thinking off for 2.5 Flash-Lite", () => {
    expect(fastThinkingConfig("gemini-2.5-flash-lite")).toEqual({
      thinkingBudget: 0,
    });
  });

  it("keeps the minimum 2.5 Pro budget", () => {
    expect(fastThinkingConfig("gemini-2.5-pro")).toEqual({
      thinkingBudget: 128,
    });
  });

  it("uses a thinking level for 3.x models", () => {
    expect(fastThinkingConfig("gemini-3.5-flash-lite")).toEqual({
      thinkingLevel: ThinkingLevel.MINIMAL,
    });
  });
});
