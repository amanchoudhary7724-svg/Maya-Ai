import { beforeEach, describe, expect, it, vi } from "vitest";

const { generateContent } = vi.hoisted(() => ({ generateContent: vi.fn() }));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));

import { generateAnimatedWebsite } from "./devAgentService";

describe("generateAnimatedWebsite", () => {
  beforeEach(() => {
    generateContent.mockReset();
  });

  it("sends the brief and strips fences plus leading prose", async () => {
    generateContent.mockResolvedValue({
      text: 'Here you go:\n```html\n<!DOCTYPE html><html><body>hi</body></html>\n```',
    });

    const html = await generateAnimatedWebsite("key", "gym site");

    expect(generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        contents: [{ role: "user", parts: [{ text: "gym site" }] }],
      })
    );
    expect(html).toBe("<!DOCTYPE html><html><body>hi</body></html>");
  });

  it("throws instead of opening a non-HTML reply", async () => {
    generateContent.mockResolvedValue({ text: "Sorry, I cannot do that." });

    await expect(generateAnimatedWebsite("key", "x")).rejects.toThrow(
      "not valid HTML"
    );
  });
});
