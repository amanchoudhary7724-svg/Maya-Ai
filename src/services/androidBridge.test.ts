import { describe, expect, it, vi } from "vitest";
import {
  actionUrlFor,
  executeAndroidAction,
  extractSpeakText,
  parseAssistantResponse,
  type AssistantAction,
} from "./androidBridge";
import { generateAnimatedWebsite } from "./devAgentService";
import { saveAndOpenGeneratedWebsite } from "./nativeBridge";

vi.mock("./geminiService", () => ({ getGeminiApiKey: () => "test-key" }));
vi.mock("./devAgentService", () => ({ generateAnimatedWebsite: vi.fn() }));
vi.mock("./nativeBridge", () => ({
  isNativeAndroid: () => false,
  sendToNativeAutomation: vi.fn(),
  saveAndOpenGeneratedWebsite: vi.fn(),
}));

function firstAction(response: AssistantAction | AssistantAction[]): AssistantAction {
  return Array.isArray(response) ? response[0] : response;
}

describe("parseAssistantResponse", () => {
  it("parses a fenced action and keeps only the spoken text", () => {
    const raw =
      '```json\n{"speakText":"Call mila rahi hoon.","type":"CALL","target":"+919876543210"}\n```';

    expect(firstAction(parseAssistantResponse(raw))).toEqual({
      type: "CALL",
      target: "+919876543210",
      payload: undefined,
      speakText: "Call mila rahi hoon.",
    });
  });

  it("falls back to the raw reply for normal conversation", () => {
    const action = parseAssistantResponse("Main theek hoon, aap bataiye?");

    expect(firstAction(action).type).toBe("NONE");
    expect(firstAction(action).speakText).toBe("Main theek hoon, aap bataiye?");
  });

  it("refuses an unknown action type but keeps the spoken text", () => {
    const action = parseAssistantResponse(
      '{"speakText":"Hmm, yeh nahi kar sakti.","type":"DELETE_EVERYTHING"}'
    );

    expect(firstAction(action).type).toBe("NONE");
    expect(firstAction(action).speakText).toBe("Hmm, yeh nahi kar sakti.");
  });

  it("parses multi-command array and returns all actions", () => {
    const raw = `[
      {"speakText":"Torch on, volume up.","type":"TORCH","enable":true},
      {"speakText":"","type":"VOLUME","volumeAction":"up"}
    ]`;

    const result = parseAssistantResponse(raw);
    expect(Array.isArray(result)).toBe(true);
    if (Array.isArray(result)) {
      expect(result.length).toBe(2);
      expect(result[0].type).toBe("TORCH");
      expect(result[1].type).toBe("VOLUME");
    }
  });
});

describe("executeAndroidAction", () => {
  it("generates and opens a site for DEV_AGENT_BUILD_WEBSITE", async () => {
    vi.mocked(generateAnimatedWebsite).mockResolvedValue(
      "<!DOCTYPE html><html></html>"
    );
    vi.mocked(saveAndOpenGeneratedWebsite).mockResolvedValue({
      success: true,
      message: "opened",
    });

    const ok = await executeAndroidAction({
      type: "DEV_AGENT_BUILD_WEBSITE",
      target: "gym website",
      speakText: "Bana rahi hoon.",
    });

    expect(ok).toBe(true);
    expect(generateAnimatedWebsite).toHaveBeenCalledWith(
      "test-key",
      "gym website"
    );
    expect(saveAndOpenGeneratedWebsite).toHaveBeenCalledWith(
      "<!DOCTYPE html><html></html>"
    );
  });

  it("falls back to payload.prompt when target is empty", async () => {
    vi.mocked(generateAnimatedWebsite).mockClear();
    vi.mocked(generateAnimatedWebsite).mockResolvedValue(
      "<!DOCTYPE html><html></html>"
    );
    vi.mocked(saveAndOpenGeneratedWebsite).mockResolvedValue({
      success: true,
      message: "opened",
    });

    await executeAndroidAction({
      type: "DEV_AGENT_BUILD_WEBSITE",
      payload: { prompt: "portfolio site" },
      speakText: "Bana rahi hoon.",
    });

    expect(generateAnimatedWebsite).toHaveBeenCalledWith(
      "test-key",
      "portfolio site"
    );
  });
});

describe("extractSpeakText", () => {
  it("returns the spoken value while the JSON is still streaming", () => {
    expect(extractSpeakText('```json\n{"speakText":"Bhopal ka ')).toBe(
      "Bhopal ka"
    );
    expect(
      extractSpeakText(
        '```json\n{"speakText":"Bhopal ka map khol rahi hoon.","type":"NAV'
      )
    ).toBe("Bhopal ka map khol rahi hoon.");
  });

  it("stays silent until speakText starts", () => {
    expect(extractSpeakText('```json\n{"type":"NAVIGATE"')).toBe("");
  });

  it("passes plain conversation through unchanged", () => {
    expect(extractSpeakText("Haan bilkul, bataiye.")).toBe(
      "Haan bilkul, bataiye."
    );
  });

  it("drops the vision mood tag so it is never shown or spoken", () => {
    expect(
      extractSpeakText("[VISION_MOOD: STRESSED] Sir, aap tension mein lag rahe hain.")
    ).toBe("Sir, aap tension mein lag rahe hain.");
  });
});

describe("actionUrlFor", () => {
  const action = (overrides: Partial<AssistantAction>): AssistantAction => ({
    type: "NONE",
    speakText: "",
    ...overrides,
  });

  it("dials only on mobile, with the number cleaned", () => {
    const call = action({ type: "CALL", target: "+91 98765 43210" });

    expect(actionUrlFor(call, true)).toBe("tel:+919876543210");
    // Desktop has no dialer: skip instead of navigating Maya's tab.
    expect(actionUrlFor(call, false)).toBeNull();
  });

  it("uses the WhatsApp app on mobile and the web sender on desktop", () => {
    const send = action({ type: "WHATSAPP", payload: "Main raste me hoon" });

    expect(actionUrlFor(send, true)).toBe(
      "whatsapp://send?text=Main%20raste%20me%20hoon"
    );
    expect(actionUrlFor(send, false)).toBe(
      "https://api.whatsapp.com/send?text=Main%20raste%20me%20hoon"
    );
  });

  it("returns only web URLs on desktop", () => {
    const actions: AssistantAction[] = [
      action({ type: "WHATSAPP", target: "919876543210", payload: "hi" }),
      action({ type: "NAVIGATE", target: "Bhopal" }),
      action({ type: "OPEN_URL", target: "example.com" }),
      action({ type: "SEARCH", payload: "weather Bhopal" }),
    ];

    for (const intent of actions) {
      expect(actionUrlFor(intent, false)).toMatch(/^https:\/\//);
    }
  });
});
