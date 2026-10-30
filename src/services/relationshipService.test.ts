import { beforeEach, describe, expect, it } from "vitest";
import {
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
