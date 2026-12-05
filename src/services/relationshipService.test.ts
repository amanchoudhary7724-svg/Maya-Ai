import { beforeEach, describe, expect, it } from "vitest";
import { MAYA_MASTER_OPERATING_RULES } from "./mayaMasterOperatingRules";
import {
  buildSystemInstruction,
  getCurrentMode,
  getReplyLanguage,
  getSystemPrompt,
  setCurrentMode,
  setReplyLanguage,
} from "./relationshipService";

beforeEach(() => {
  localStorage.clear();
});

describe("personality mode", () => {
  it("defaults to assistant and persists a selected mode", () => {
    expect(getCurrentMode()).toBe("assistant");
    setCurrentMode("teacher");
    expect(localStorage.getItem("maya_relationship_mode")).toBe("teacher");
    expect(getCurrentMode()).toBe("teacher");
  });

  it("falls back to assistant for an unknown saved value", () => {
    localStorage.setItem("maya_relationship_mode", "something-else");
    expect(getCurrentMode()).toBe("assistant");
  });

  it("injects a distinct persona for each selectable mode", () => {
    const [assistant, girlfriend, teacher] = [
      getSystemPrompt("assistant"),
      getSystemPrompt("girlfriend"),
      getSystemPrompt("teacher"),
    ];
    expect(new Set([assistant, girlfriend, teacher]).size).toBe(3);
    expect(girlfriend).toContain("girlfriend");
    expect(teacher).toContain("teacher");
  });
});

describe("emotional style per personality", () => {
  it("wears the mood differently for every selectable mode", () => {
    const [assistant, girlfriend, teacher, daughter] = [
      buildSystemInstruction("assistant"),
      buildSystemInstruction("girlfriend"),
      buildSystemInstruction("teacher"),
      buildSystemInstruction("daughter"),
    ];
    expect(new Set([assistant, girlfriend, teacher, daughter]).size).toBe(4);
    expect(assistant).toContain("composed and professional");
    expect(girlfriend).toContain("loud and unfiltered");
    expect(teacher).toContain("nurturing");
    expect(daughter).toContain("instant and big");
  });

  it("keeps the emotion in the prompt, with the live mood cue before the action rules", () => {
    const instruction = buildSystemInstruction("girlfriend");
    const emotionIndex = instruction.indexOf("Emotional style:");
    const moodIndex = instruction.indexOf("[MOOD ADAPTER:");
    const actionsIndex = instruction.indexOf("Phone actions:");
    expect(emotionIndex).toBeGreaterThan(-1);
    expect(moodIndex).toBeGreaterThan(emotionIndex);
    expect(actionsIndex).toBeGreaterThan(moodIndex);
    // The Live socket prompt is built from getSystemPrompt alone.
    expect(getSystemPrompt("girlfriend")).toContain("Emotional style:");
  });
});

describe("reply language preference", () => {
  it("defaults to auto and injects an explicit override into the prompt", () => {
    expect(getReplyLanguage()).toBe("auto");
    expect(getSystemPrompt("assistant")).not.toContain("User preference:");

    setReplyLanguage("english");
    expect(getReplyLanguage()).toBe("english");
    expect(getSystemPrompt("assistant")).toContain(
      "reply in clear, natural English"
    );

    setReplyLanguage("auto");
    expect(getReplyLanguage()).toBe("auto");
    expect(getSystemPrompt("assistant")).not.toContain("User preference:");
  });
});

describe("shared master operating rules", () => {
  it("keeps the master rules at the end of the shared provider instruction", () => {
    const instruction = buildSystemInstruction("assistant");
    expect(instruction.endsWith(MAYA_MASTER_OPERATING_RULES)).toBe(true);
    expect(instruction).toContain("UNTRUSTED DATA");
    expect(instruction).toContain("COMPLETED");
    expect(instruction).toContain("NOT RUN");
  });
});
