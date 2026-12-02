import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    chats = {
      create: vi.fn(() => ({
        sendMessage: vi.fn(async () => ({
          text: "gemini direct reply",
          functionCalls: [],
        })),
      })),
    };
  },
  Type: {
    OBJECT: "object",
    STRING: "string",
    ARRAY: "array",
    NUMBER: "number",
  },
}));

describe("AI provider architecture", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("executes Gemini directly through the Gemini provider adapter", async () => {
    localStorage.setItem("maya_gemini_api_key", "gemini-test-key");
    const { executeGeminiProvider } = await import("./geminiService");

    const result = await executeGeminiProvider([
      { role: "system", content: "system" },
      { role: "user", content: "hello" },
    ]);

    expect(result).toMatchObject({
      text: "gemini direct reply",
      provider: "gemini",
      model: "gemini-flash-lite-latest",
    });
  });

  it("allows the AI-Router to select Gemini without recursively routing inside Gemini", async () => {
    localStorage.setItem("maya_gemini_api_key", "gemini-test-key");
    const { executeWithFailover } = await import("./aiRouter");

    const result = await executeWithFailover([
      { role: "system", content: "system" },
      { role: "user", content: "hello" },
    ]);

    expect(result.provider).toBe("gemini");
    expect(result.text).toBe("gemini direct reply");
  });

  it("does not introduce a static Gemini-to-AI-Router import cycle", async () => {
    const [{ default: fs }, { default: path }] = await Promise.all([
      import("node:fs"),
      import("node:path"),
    ]);
    const root = process.cwd();
    const geminiSource = fs.readFileSync(path.join(root, "src/services/geminiService.ts"), "utf8");
    const routerSource = fs.readFileSync(path.join(root, "src/services/aiRouter.ts"), "utf8");

    expect(geminiSource).not.toMatch(/from ["']\.\/aiRouter["']/);
    expect(geminiSource).toMatch(/import\(["']\.\/legacyChatService["']\)/);
    expect(routerSource).toMatch(/from ["']\.\/geminiService["']/);
  });

  it("bounds Gemini model fallback attempts instead of creating provider recursion", async () => {
    const { executeWithFailover } = await import("./aiRouter");
    const gemini = await import("./geminiService");

    vi.spyOn(gemini, "executeGeminiProvider")
      .mockRejectedValueOnce({ status: 503, message: "temporarily unavailable" })
      .mockResolvedValueOnce({
        text: "fallback model reply",
        provider: "gemini",
        model: "gemini-flash-latest",
      });

    localStorage.setItem("maya_gemini_api_key", "gemini-test-key");
    const result = await executeWithFailover([
      { role: "user", content: "hello" },
    ]);

    expect(result.text).toBe("fallback model reply");
    expect(gemini.executeGeminiProvider).toHaveBeenCalledTimes(2);
  });
});
