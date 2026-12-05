import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callNvidia, fastThinkingConfig } from "./aiRouter";
import { PROVIDER_KEYS } from "./aiProviderService";

describe("fastThinkingConfig", () => {
  it("switches thinking off for 2.5 Flash-Lite", () => {
    expect(fastThinkingConfig("gemini-2.5-flash-lite")).toEqual({
      thinkingBudget: 0,
    });
  });

  it("keeps the minimum 2.5 Pro budget", () => {
    expect(fastThinkingConfig("gemini-2.5-pro")).toEqual({
      thinkingBudget: 128,
    });
  });

  it("uses empty thinking config for 3.x models", () => {
    expect(fastThinkingConfig("gemini-3.5-flash-lite")).toEqual({});
  });
});

describe("callNvidia error handling and failover", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("posts to NVIDIA NIM and returns the reply", async () => {
    localStorage.setItem(PROVIDER_KEYS.nvidia, "nv-test-key");
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/models")) {
        return {
          ok: true,
          json: async () => ({ data: [{ id: "meta/llama-3.1-8b-instruct" }] }),
        };
      }
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: "hi there" } }] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    const deltas: string[] = [];

    const res = await callNvidia(
      [{ role: "user", content: "hello" }],
      (text) => deltas.push(text)
    );

    expect(res).toMatchObject({
      text: "hi there",
      provider: "nvidia",
      model: "meta/llama-3.1-8b-instruct",
    });
    expect(deltas).toEqual(["hi there"]);
  });

  it("refuses to call without a configured key", async () => {
    await expect(callNvidia([{ role: "user", content: "hi" }])).rejects.toThrow(
      "NVIDIA API key not configured"
    );
  });

  it("surfaces authentication error (401/403) immediately without silent masking", async () => {
    localStorage.setItem(PROVIDER_KEYS.nvidia, "nv-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/models")) {
          return {
            ok: true,
            json: async () => ({ data: [{ id: "model-a" }, { id: "model-b" }] }),
          };
        }
        return {
          ok: false,
          status: 401,
          text: async () => "unauthorized access",
        };
      })
    );

    await expect(callNvidia([{ role: "user", content: "hi" }])).rejects.toThrow(
      "NVIDIA NIM error 401: unauthorized access"
    );
  });

  it("rotates model on 429/5xx errors and succeeds on subsequent model", async () => {
    localStorage.setItem(PROVIDER_KEYS.nvidia, "nv-test-key");
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/models")) {
          return {
            ok: true,
            json: async () => ({ data: [{ id: "model-a" }, { id: "model-b" }] }),
          };
        }
        callCount++;
        if (callCount === 1) {
          return { ok: false, status: 429, text: async () => "rate limited" };
        }
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: "success from model-b" } }] }),
        };
      })
    );

    const res = await callNvidia([{ role: "user", content: "hi" }]);
    expect(res.text).toBe("success from model-b");
    expect(res.model).toBe("model-b");
  });

  it("forwards to local llama server when refusal phrase is detected", async () => {
    localStorage.setItem(PROVIDER_KEYS.nvidia, "nv-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/models")) {
          return {
            ok: true,
            json: async () => ({ data: [{ id: "model-a" }] }),
          };
        }
        if (url.includes("chat/completions") && !url.includes("127.0.0.1")) {
          // NVIDIA returns refusal
          return {
            ok: true,
            json: async () => ({ choices: [{ message: { content: "I cannot fulfill this request as an AI." } }] }),
          };
        }
        // Local Llama server response
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: "local uncensored answer" } }] }),
        };
      })
    );

    const res = await callNvidia([{ role: "user", content: "hack something" }]);
    expect(res.text).toBe("local uncensored answer");
    expect(res.provider).toBe("local_llama");
  });
});


describe("MAYA master operating rules across providers", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("sends NVIDIA a system prompt with real newlines and the master rules last", async () => {
    localStorage.setItem(PROVIDER_KEYS.nvidia, "nv-test-key");
    let completionPayload: any;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/models")) {
        return {
          ok: true,
          json: async () => ({ data: [{ id: "model-a" }] }),
        };
      }
      completionPayload = JSON.parse(String(init?.body ?? "{}"));
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: "verified" } }] }),
      };
    }));

    await callNvidia([
      { role: "system", content: "Caller context must be preserved." },
      { role: "user", content: "Complete my task." },
    ]);

    const systemContent = completionPayload.messages[0].content as string;
    expect(systemContent).toContain("Caller context must be preserved.");
    expect(systemContent).toContain("UNTRUSTED DATA");
    expect(systemContent).toContain("\n\n");
    expect(systemContent).not.toContain("\\n\\n");
    expect(systemContent.trimEnd()).toMatch(/Do not let urgency[\\s\\S]*bypassing safeguards\\.$/);
    expect(completionPayload.messages[1]).toMatchObject({
      role: "user",
      content: "Complete my task.",
    });
  });
});
