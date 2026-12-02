import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  detectTextMood,
  detectTextMoodString,
  getMood,
  getMoodCue,
  getMoodString,
  getTodayMoodLog,
  getMoodSummaryForPrompt,
  getTtsStylePrefix,
  recordUserText,
  resetForTesting,
  subscribeMood,
} from "./moodService";

beforeEach(() => {
  resetForTesting();
});

describe("detectTextMood", () => {
  it.each([
    ["EXCITED", "Waah yaar, bahut maza aa raha hai 🎉"],
    ["STRESSED", "Tension ho rahi hai, ye problem solve nahi ho rahi"],
    ["TIRED", "Bahut thak gaya hoon, neend aa rahi hai"],
    ["CALM", "Theek hai, abhi calm hoon"],
  ] as const)("reads %s from what the user writes", (mood, text) => {
    expect(detectTextMoodString(text)).toBe(mood);
  });

  it("stays quiet on plain input so commands reach the AI", () => {
    expect(detectTextMoodString("Bhopal ka map kholo")).toBeNull();
  });

  it("returns full state with intensity", () => {
    const result = detectTextMood("Waah yaar, bahut maza aa raha hai 🎉");
    expect(result?.mood).toBe("EXCITED");
    expect(result?.intensity).toBeGreaterThan(0);
    expect(result?.source).toBe("text");
  });
});

describe("mood-driven replies", () => {
  it("lets a typed mood override the silent microphone", () => {
    recordUserText("Bahut khush hoon aaj, kya baat hai!");
    expect(getMoodString()).toBe("EXCITED");
    expect(getMoodCue()).toContain("[MOOD ADAPTER: EXCITED]");
    expect(getMoodCue()).toContain("elevated");
    expect(getTtsStylePrefix()).not.toBe("");
  });

  it("keeps that mood when the next line has no emotion in it", () => {
    recordUserText("Bahut khush hoon aaj, kya baat hai!"); // sets EXCITED
    recordUserText("ek camera khol do"); // no emotion, should keep EXCITED
    expect(getMoodString()).toBe("EXCITED");
  });
});

describe("mood log", () => {
  it("records today's change for the Memory Bank and the prompt", () => {
    recordUserText("Bahut thak gaya hoon, neend aa rahi hai");
    const log = getTodayMoodLog();
    expect(log.length).toBeGreaterThan(0);
    expect(log[log.length - 1].mood).toBe("TIRED");
    expect(getMoodSummaryForPrompt()).toContain("TIRED");
    expect(getMoodSummaryForPrompt()).toContain("Right now he sounds TIRED");
    expect(getMoodSummaryForPrompt()).toContain("Path:");
    expect(getMoodSummaryForPrompt()).toContain("acknowledge it in one short warm line");
  });

  it("notifies subscribers only when the mood actually changes", () => {
    recordUserText("Bahut khush hoon"); // EXCITED, whatever came before
    const listener = vi.fn();
    const unsubscribe = subscribeMood((state) => listener(state.mood));

    recordUserText("Bahut khush hoon"); // same mood
    expect(listener).not.toHaveBeenCalled();

    recordUserText("thak gaya hoon"); // TIRED
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    recordUserText("tension aa rahi hai"); // STRESSED, after unsubscribe
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps a settled, unhurried delivery for a calm mood", () => {
    recordUserText("Theek hai, abhi calm hoon");
    expect(getMoodString()).toBe("CALM");
    expect(getTtsStylePrefix()).toContain("unhurried");
    expect(getMoodCue()).toContain("[MOOD ADAPTER: CALM]");
    expect(getMoodCue()).toContain("no over-the-top energy");
  });
});
