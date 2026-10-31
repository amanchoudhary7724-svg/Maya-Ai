import { describe, expect, it } from "vitest";
import { STAGE_CSS } from "./stageCss";

/**
 * The mood classes are plain CSS strings, so nothing but these rules keeps the
 * stage wired to moodService's vocabulary.
 */
describe("stage mood styling", () => {
  it.each(["excited", "stressed", "tired", "calm"] as const)(
    "styles the wash, floor pool and speaking pulse for the %s mood",
    (mood) => {
      expect(STAGE_CSS).toContain(`.maya-mood-${mood}::after`);
      expect(STAGE_CSS).toContain(`.maya-mood-${mood} .maya-floor-pool`);
      expect(STAGE_CSS).toContain(`.maya-mood-${mood} .maya-speaking-glow`);
    }
  );

  it("leaves neutral to the plain black stage", () => {
    expect(STAGE_CSS).not.toContain(".maya-mood-neutral");
  });
});
