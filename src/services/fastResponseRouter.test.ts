import { describe, expect, it } from "vitest";
import { getInstantLocalReply } from "./fastResponseRouter";

describe("getInstantLocalReply", () => {
  it.each(["hi", "Hii", "hello!", "hey", "maya", "suno", "Hi Maya", "hello there"])(
    "answers %s locally",
    (text) => {
      expect(getInstantLocalReply(text)).toBeTruthy();
    }
  );

  it.each(["hi play music", "suno song chalao", "what's the weather", ""])(
    "leaves %s to the AI path",
    (text) => {
      expect(getInstantLocalReply(text)).toBeNull();
    }
  );

  it("varies the reply across repeated greetings", () => {
    const replies = new Set(
      Array.from({ length: 6 }, () => getInstantLocalReply("hi"))
    );
    expect(replies.size).toBeGreaterThan(1);
  });
});
