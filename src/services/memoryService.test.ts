import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAllMemories,
  getMemories,
  saveMemory,
} from "./memoryService";

describe("memoryService cache", () => {
  beforeEach(() => {
    localStorage.clear();
    clearAllMemories(true);
  });

  it("seeds defaults and returns them from cache", () => {
    const memories = getMemories();
    expect(memories.length).toBeGreaterThan(0);
    // Same array instance on repeat calls = cache hit, no re-parse.
    expect(getMemories()).toBe(memories);
  });

  it("reflects new memories immediately", () => {
    const before = getMemories().length;
    saveMemory("Sir likes espresso", "preferences");
    const after = getMemories();
    expect(after.length).toBe(before + 1);
    expect(after[0].fact).toBe("Sir likes espresso");
  });

  it("falls back to defaults when storage is emptied", () => {
    clearAllMemories(false);
    expect(getMemories().length).toBeGreaterThan(0);
  });
});
