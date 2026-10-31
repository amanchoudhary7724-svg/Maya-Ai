import { describe, expect, it } from "vitest";
import { register, matchSkill, runSkill } from "./registry";

describe("skill registry", () => {
  it("matches and runs the best skill", async () => {
    const called: string[] = [];
    register({
      id: "greet",
      name: "Greet",
      match: (t) => (t.includes("namaste") ? 0.9 : null),
      run: async () => {
        called.push("greet");
        return "Namaste!";
      },
    });
    register({
      id: "bye",
      name: "Bye",
      match: (t) => (t.includes("namaste") ? 0.5 : null),
      run: async () => {
        called.push("bye");
        return "Bye!";
      },
    });

    expect(matchSkill("namaste")!.id).toBe("greet");
    expect(await runSkill("namaste")).toBe("Namaste!");
    expect(called).toEqual(["greet"]);
    expect(await runSkill("hello kya haal hai")).toBeNull();
  });
});
