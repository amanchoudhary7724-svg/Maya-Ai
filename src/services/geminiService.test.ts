import { describe, it, expect } from "vitest";
import { formatTtsError, getTtsFailure, describeTtsFailure } from "./geminiService";

// Byte-for-byte shape the Gemini SDK actually threw during the real 429:
// it wraps everything under `.error`, NOT `.message` at the top level.
const quotaError = {
  error: {
    code: 429,
    status: "RESOURCE_EXHAUSTED",
    message:
      "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/rate-limit. \n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 10, model: gemini-3.8-flash-lite-tts\nPlease retry in 9h12m59.355038972s.",
    details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "33179s" }],
  },
};

describe("formatTtsError", () => {
  it("explains a quota failure in Hindi and includes the reset delay", () => {
    const msg = formatTtsError(quotaError);
    expect(msg).toMatch(/quota/i);
    expect(msg).toContain("~9h"); // from the SDK's own "Please retry in 9h12m..." value
    // The "Maya stays silent" tail belongs to describeTtsFailure, not here.
    expect(msg).not.toMatch(/jawab|browser/i);
  });

  it("never leaks fractional seconds or a trailing dot into the delay", () => {
    // Regression: the first version captured "9h4m41.664263389s." whole and
    // printed it verbatim, dot included.
    const msg = formatTtsError(quotaError);
    expect(msg).not.toContain("41.664");
    expect(msg).not.toMatch(/\d\.\d+s/);
    expect(msg).not.toMatch(/\.\s*baad/);
  });

  it("handles a sub-hour retry delay too", () => {
    const short = { error: { code: 429, message: "Quota exceeded. Please retry in 40.5123s." } };
    const msg = formatTtsError(short);
    expect(msg).toContain("~41s");
    expect(msg).not.toMatch(/\d\.\d/);
  });

  it("never dumps the raw URL-laden SDK payload into the banner", () => {
    const msg = formatTtsError(quotaError);
    expect(msg).not.toContain("ai.google.dev");
    expect(msg).not.toContain("retryDelay");
    expect(msg.length).toBeLessThan(200);
  });

  it("stays on ONE line so the banner does not break its layout", () => {
    // The real payload contains literal \n bullets; a banner must not.
    for (const e of [quotaError, new Error("boom\nsecond line")]) {
      expect(formatTtsError(e)).not.toMatch(/[\r\n]/);
    }
  });

  it("points at Settings when the key is missing or rejected", () => {
    expect(formatTtsError({ error: { code: 401, status: "UNAUTHENTICATED", message: "API key not valid" } })).toMatch(/Settings/);
    expect(formatTtsError(new Error("API key not valid"))).toMatch(/Settings/);
  });

  it("falls back to a short message for unknown errors", () => {
    const msg = formatTtsError(new Error("network exploded"));
    expect(msg).toContain("network exploded");
    expect(msg).not.toMatch(/[\r\n]/);
  });

  it("handles a plain string and undefined without throwing", () => {
    expect(typeof formatTtsError("plain failure")).toBe("string");
    expect(typeof formatTtsError(undefined)).toBe("string");
  });
});

describe("getTtsFailure", () => {
  it("is exported and starts clear (no stale banner on a fresh load)", () => {
    expect(typeof getTtsFailure).toBe("function");
    expect(getTtsFailure()).toBeNull();
  });
});

describe("describeTtsFailure", () => {
  const reason = "Gemini TTS free-tier quota khatam (10 requests/day), ~9h baad reset.";

  it("admits silence because there is no system-voice fallback", () => {
    const msg = describeTtsFailure(reason);
    expect(msg).toContain(reason);
    expect(msg).toMatch(/bina awaaz/i);
    expect(msg).not.toMatch(/browser/i);
  });

  it("never produces a multi-line banner", () => {
    expect(describeTtsFailure(reason)).not.toMatch(/[\r\n]/);
  });
});
