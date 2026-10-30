import { describe, expect, it } from "vitest";
import {
  INSTANT_GREETING_RESPONSES,
  instantGreetingPcm,
} from "./instantAudioCache";
import { getInstantLocalReply } from "./fastResponseRouter";

describe("instant greeting cache", () => {
  it.each(["hi", "hello", "hey", "maya", "suno", "namaste"])(
    "has playable PCM for the %s reply",
    (input) => {
      const reply = getInstantLocalReply(input);
      expect(reply).not.toBeNull();
      expect(INSTANT_GREETING_RESPONSES).toContain(reply);

      const pcm = instantGreetingPcm(reply!);
      expect(pcm).not.toBeNull();
      expect(pcm!.byteLength % 2).toBe(0);
      // 24 kHz mono PCM16: > 0.5 s means the clip is real speech, not a blip.
      expect(pcm!.byteLength).toBeGreaterThan(24000);
    }
  );

  it("returns null for text without an embedded clip", () => {
    expect(instantGreetingPcm("what's the weather?")).toBeNull();
  });
});
