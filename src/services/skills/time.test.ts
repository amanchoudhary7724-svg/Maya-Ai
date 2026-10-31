import { describe, expect, it } from "vitest";
import { timeSkill } from "./time";
import { reminderSkill } from "./reminder";

describe("time skill", () => {
  it("matches time queries", () => {
    expect(timeSkill.match("kya time hai")).toBe(0.95);
    expect(timeSkill.match("what time is it")).toBe(0.95);
    expect(timeSkill.match("hello")).toBeNull();
  });

  it("returns current time", async () => {
    const reply = await timeSkill.run("kya time hai");
    expect(reply.includes(":")).toBe(true);
  });
});

describe("reminder skill", () => {
  it("matches reminder queries", () => {
    expect(reminderSkill.match("remind me to call Rahul at 19:00")).toBe(0.8);
    expect(reminderSkill.match("yaad rakhna")).toBe(0.8);
    expect(reminderSkill.match("hello")).toBeNull();
  });
});
