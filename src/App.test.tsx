import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  getGeminiApiKey,
  getMayaResponseStream,
  resetMayaSession,
  streamMayaAudio,
} from "./services/geminiService";
import { executeActionQueue } from "./services/androidBridge";
import { geminiPlayer } from "./services/geminiAudioPlayer";
import { playInstantGreeting } from "./services/instantAudioCache";
import { liveCanHandle, liveConversation } from "./services/liveConversationService";
import { micStream } from "./services/micStreamService";
import App from "./App";

vi.mock("./services/geminiService", () => ({
  getGeminiApiKey: vi.fn(),
  getMayaResponseStream: vi.fn(),
  getTtsFailure: vi.fn(() => null),
  resetMayaSession: vi.fn(),
  streamMayaAudio: vi.fn(),
}));

vi.mock("./services/geminiAudioPlayer", () => ({
  geminiPlayer: {
    prepareContext: vi.fn(),
    playChunk: vi.fn(),
    waitForDrain: vi.fn(),
    stop: vi.fn(),
  },
}));

vi.mock("./services/instantAudioCache", () => ({
  playInstantGreeting: vi.fn(() => false),
}));

vi.mock("./services/liveConversationService", () => ({
  FAST_VOICE_CONFIG: {
    model: "gemini-2.5-flash",
    generationConfig: { temperature: 0.6, maxOutputTokens: 80 },
    systemInstruction: { parts: [{ text: "" }] },
  },
  liveCanHandle: vi.fn(() => true),
  liveConversation: {
    ready: false,
    prepare: vi.fn(() => Promise.resolve(false)),
    respond: vi.fn(() => Promise.resolve(false)),
    interrupt: vi.fn(),
    startMic: vi.fn(() => true),
    stopMic: vi.fn(),
    sendMicChunk: vi.fn(),
  },
}));

vi.mock("./services/micStreamService", () => ({
  micStream: {
    start: vi.fn(() => Promise.resolve(true)),
    stop: vi.fn(),
    active: false,
    setVoiceActivityHandler: vi.fn(),
    setPlaybackState: vi.fn(),
  },
}));

// The real parser/extractor run; only the navigation side effect is watched.
vi.mock("./services/androidBridge", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./services/androidBridge")>();
  return { ...actual, executeActionQueue: vi.fn().mockResolvedValue([true]) };
});

// jsdom has no media element implementation; the component's play/pause calls
// are irrelevant to this stage test.
beforeAll(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});

afterAll(() => {
  vi.restoreAllMocks();
});

describe("App stage", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(getGeminiApiKey).mockReturnValue("test-key");
    vi.mocked(getMayaResponseStream).mockResolvedValue("Hello there.");
    vi.mocked(streamMayaAudio).mockImplementation(async function* () {
      return;
    });
    vi.mocked(geminiPlayer.playChunk).mockImplementation(
      (_buffer, onStart, onEnded) => {
        onStart?.();
        onEnded?.();
      }
    );
    vi.mocked(geminiPlayer.waitForDrain).mockResolvedValue(undefined);
    vi.mocked(playInstantGreeting).mockReturnValue(false);
    vi.mocked(liveConversation.prepare).mockResolvedValue(false);
    vi.mocked(liveConversation.respond).mockResolvedValue(false);
    vi.mocked(liveConversation.startMic).mockReturnValue(true);
    vi.mocked(micStream.start).mockResolvedValue(true);
    Object.defineProperty(liveConversation, "ready", {
      value: false,
      configurable: true,
    });
    vi.mocked(resetMayaSession).mockImplementation(() => {});
  });

  it("shows the character while speaking, and returns to idle after audio", async () => {
    vi.mocked(streamMayaAudio).mockImplementation(async function* () {
      yield new ArrayBuffer(4);
    });
    let finishSpeech: (() => void) | undefined;
    vi.mocked(geminiPlayer.playChunk).mockImplementation((_pcm, onStart) => {
      onStart?.();
    });
    vi.mocked(geminiPlayer.waitForDrain).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishSpeech = resolve;
        })
    );

    render(<App />);

    // Context construction happens at mount, not inside the first tap.
    expect(geminiPlayer.prepareContext).toHaveBeenCalled();
    expect(screen.getByRole("img", { name: "Maya" })).not.toBeNull();
    // The "MAYA" fallback text only renders when the videos fail; in
    // jsdom the video branch renders, with the idle PNG underneath.
    expect(
      screen.getByTestId("maya-character").querySelector("img")
    ).not.toBeNull();
    expect(screen.getByPlaceholderText("Talk to MAYA...")).not.toBeNull();
    expect(
      screen.getByTestId("maya-character").getAttribute("data-phase")
    ).toBe("idle");

    fireEvent.change(screen.getByTestId("message-input"), {
      target: { value: "tell me something" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() => expect(streamMayaAudio).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.getByTestId("maya-character").getAttribute("data-phase")
      ).toBe("speaking")
    );
    expect(screen.queryByText("Hello there.")).toBeNull();

    await act(async () => {
      finishSpeech?.();
    });
    await waitFor(() =>
      expect(
        screen.getByTestId("maya-character").getAttribute("data-phase")
      ).toBe("idle")
    );
  });

  it("answers a short greeting locally without calling the model", async () => {
    render(<App />);
    fireEvent.change(screen.getByTestId("message-input"), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    // Committed synchronously; no network turn was started, and no subtitle.
    expect(screen.queryByText(/boliye/)).toBeNull();
    expect(getMayaResponseStream).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(streamMayaAudio).toHaveBeenCalledWith(
        expect.stringMatching(/Hey|Hello|Batao|plan|help|karna|chal/),
        undefined,
        "Aoede"
      )
    );
  });

  it("plays a greeting from the embedded clip without any TTS request", async () => {
    vi.mocked(playInstantGreeting).mockImplementation((_text, onStart) => {
      onStart?.();
      return true;
    });

    render(<App />);
    fireEvent.change(screen.getByTestId("message-input"), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() =>
      expect(playInstantGreeting).toHaveBeenCalledWith(
        expect.stringMatching(/Hey|Hello|Batao|plan|help|karna|chal/),
        expect.any(Function)
      )
    );
    expect(getMayaResponseStream).not.toHaveBeenCalled();
    expect(streamMayaAudio).not.toHaveBeenCalled();
  });

  it("speaks a chat turn on the warm Live socket, without chat or TTS requests", async () => {
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });
    vi.mocked(liveConversation.respond).mockImplementation(
      async (_text, handlers) => {
        handlers?.onStart?.();
        handlers?.onText?.("Haan, main yahin hoon.");
        return true;
      }
    );

    render(<App />);
    fireEvent.change(screen.getByTestId("message-input"), {
      target: { value: "how are you doing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() =>
      expect(liveConversation.respond).toHaveBeenCalledWith(
        "how are you doing",
        expect.any(Object)
      )
    );
    expect(liveCanHandle).toHaveBeenCalledWith("how are you doing");
    expect(getMayaResponseStream).not.toHaveBeenCalled();
    expect(streamMayaAudio).not.toHaveBeenCalled();
  });

  it("streams the mic over the warm Live socket and keeps it open", async () => {
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));

    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalled());
    expect(micStream.start).toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Stop listening" })
    ).not.toBeNull();

    const handlers = vi.mocked(liveConversation.startMic).mock.calls[0][0];
    act(() => {
      handlers.onInput?.("kya haal hai");
    });

    // The live transcript is mirrored into the composer.
    expect(
      (screen.getByTestId("message-input") as HTMLInputElement).value
    ).toBe("kya haal hai");

    act(() => {
      handlers.onStart?.();
      handlers.onText?.("Sab badhiya.");
      handlers.onDone?.("Sab badhiya.");
    });

    // The utterance is committed, so the composer clears itself.
    expect(
      (screen.getByTestId("message-input") as HTMLInputElement).value
    ).toBe("");
    // The turn ended but the mic stays open for the next one.
    expect(
      screen.getByRole("button", { name: "Stop listening" })
    ).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Stop listening" }));

    expect(micStream.stop).toHaveBeenCalled();
    expect(liveConversation.stopMic).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Talk to Maya" })).not.toBeNull();
  });

  it("reconnects the Live mic once after a temporary socket drop", async () => {
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));
    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalledTimes(1));

    const handlers = vi.mocked(liveConversation.startMic).mock.calls[0][0];
    act(() => {
      handlers.onClosed?.();
    });

    // The conversation is not restarted from scratch, just re-opened.
    // The notice is state-only now (no status line in the UI), so the
    // DOM check is that the session UI stays intact during the window.
    expect(screen.getByTestId("maya-character")).not.toBeNull();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    await waitFor(() => expect(liveConversation.prepare).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(liveConversation.startMic).toHaveBeenCalledTimes(2)
    );
  });

  it("starts TTS on the first clause, before the stream ends", async () => {
    let finishStream: ((reply: string) => void) | undefined;
    vi.mocked(getMayaResponseStream).mockImplementation(
      (_prompt, _history, onDelta) => {
        onDelta?.("Hi there, Maya here. I am still");
        return new Promise<string>((resolve) => {
          finishStream = resolve;
        });
      }
    );

    render(<App />);
    fireEvent.change(screen.getByTestId("message-input"), {
      target: { value: "tell me something" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    // Four words + a boundary is enough; the half-written fragment waits.
    await waitFor(() =>
      expect(streamMayaAudio).toHaveBeenCalledWith(
        "Hi there, Maya here.",
        undefined,
        "Aoede"
      )
    );
    expect(streamMayaAudio).toHaveBeenCalledTimes(1);
    // Audio only: streamed tokens never reach the screen.
    expect(screen.queryByText(/I am still/)).toBeNull();

    await act(async () => {
      finishStream?.("Hi there, Maya here. I am still here.");
    });
    await waitFor(() => expect(streamMayaAudio).toHaveBeenCalledTimes(2));
    expect(vi.mocked(streamMayaAudio).mock.calls[1][0]).toBe("I am still here.");
  });

  it("switches to the talking loop while a chunk is audible", async () => {
    vi.mocked(getMayaResponseStream).mockImplementation((_prompt, _history, onDelta) => {
      onDelta?.("Hi there friend. How can I help?");
      return Promise.resolve("Hi there friend. How can I help?");
    });
    vi.mocked(streamMayaAudio).mockImplementation(async function* () {
      yield new ArrayBuffer(4);
    });
    let endChunk: (() => void) | undefined;
    vi.mocked(geminiPlayer.playChunk).mockImplementation((_pcm, onStart) => {
      onStart?.();
    });
    vi.mocked(geminiPlayer.waitForDrain).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          endChunk = resolve;
        })
    );

    render(<App />);
    fireEvent.change(screen.getByTestId("message-input"), {
      target: { value: "tell me something" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    });
    // The audio path was reached: streamMayaAudio produced chunks and
    // playChunk's onStart switched the character to its speaking state.
    await waitFor(() => expect(streamMayaAudio).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.getByTestId("maya-character").getAttribute("data-phase")
      ).toBe("speaking")
    );

    await act(async () => {
      endChunk?.();
    });
    await waitFor(() =>
      expect(
        screen.getByTestId("maya-character").getAttribute("data-phase")
      ).toBe("idle")
    );
  });

  it("speaks only the speakText field of a JSON action reply", async () => {
    vi.mocked(getMayaResponseStream).mockResolvedValue(
      '```json\n{"speakText":"Bhopal ka map khol rahi hoon.","type":"NONE","target":"Bhopal"}\n```'
    );

    render(<App />);
    fireEvent.change(screen.getByTestId("message-input"), {
      target: { value: "Bhopal ki navigation lagao" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() =>
      expect(streamMayaAudio).toHaveBeenCalledWith(
        "Bhopal ka map khol rahi hoon.",
        undefined,
        "Aoede"
      )
    );
    // No JSON/fence may ever reach the voice.
    expect(
      vi.mocked(streamMayaAudio).mock.calls.every(
        ([sentence]) => !String(sentence).includes('"type"')
      )
    ).toBe(true);
  });

  it("waits for Maya's audio before firing a phone action", async () => {
    vi.mocked(getMayaResponseStream).mockResolvedValue(
      '{"speakText":"Bhopal ka map khol rahi hoon.","type":"NAVIGATE","target":"Bhopal"}'
    );
    vi.mocked(streamMayaAudio).mockImplementation(async function* () {
      yield new ArrayBuffer(4);
    });
    let startAudio: (() => void) | undefined;
    vi.mocked(geminiPlayer.playChunk).mockImplementation((_pcm, onStart) => {
      startAudio = () => onStart?.();
    });

    render(<App />);
    fireEvent.change(screen.getByTestId("message-input"), {
      target: { value: "Bhopal ki navigation lagao" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    // The reply is in, but the TTS is still loading: do not navigate away yet.
    await waitFor(() => expect(streamMayaAudio).toHaveBeenCalled());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(executeActionQueue).not.toHaveBeenCalled();

    await act(async () => {
      startAudio?.();
    });
    // Wait for the 1200ms armAction delay + buffer
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    // Now the setTimeout callback should have fired; check the mock
    expect(executeActionQueue).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          type: "NAVIGATE",
          target: "Bhopal",
          speakText: "Bhopal ka map khol rahi hoon.",
        }),
      ])
    );
  }, 15000);
});
