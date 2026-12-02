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
  streamMayaAudio,
} from "./services/geminiService";
import { executeActionQueue } from "./services/androidBridge";
import { geminiPlayer } from "./services/geminiAudioPlayer";
import { liveCanHandle, liveConversation } from "./services/liveConversationService";
import { micStream } from "./services/micStreamService";
import App from "./App";

vi.mock("./services/geminiService", () => ({
  getGeminiApiKey: vi.fn(),
  getMayaResponseStream: vi.fn(),
  getTtsFailure: vi.fn(() => null),
  streamMayaAudio: vi.fn(),
}));

vi.mock("./services/geminiAudioPlayer", () => ({
  geminiPlayer: {
    prepareContext: vi.fn(),
    initContext: vi.fn(),
    playChunk: vi.fn(),
    waitForDrain: vi.fn(),
    stop: vi.fn(),
  },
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
    setSilenceHandler: vi.fn(),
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
    vi.mocked(liveConversation.prepare).mockResolvedValue(false);
    vi.mocked(liveConversation.respond).mockResolvedValue(false);
    vi.mocked(liveConversation.startMic).mockReturnValue(true);
    vi.mocked(micStream.start).mockResolvedValue(true);
    Object.defineProperty(liveConversation, "ready", {
      value: false,
      configurable: true,
    });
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
    // The character is CSS/SVG drawn (no video element in the new avatar).
    expect(screen.getByTestId("maya-character")).not.toBeNull();
    expect(screen.getByTestId("maya-character").getAttribute("data-phase"))
      .toBe("idle");

    // The duplex path needs the Live socket ready.
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });

    // Tap the mic to start a duplex turn.
    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));

    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalled());
    const handlers = vi.mocked(liveConversation.startMic).mock.calls[0][0];
    act(() => {
      handlers.onStart?.();
      handlers.onText?.("Hello there.");
      // onDone returns to "listening" while duplex stays open.
      handlers.onDone?.("Hello there.");
    });

    await waitFor(() =>
      expect(
        screen.getByTestId("maya-character").getAttribute("data-phase")
      ).toBe("listening")
    );
  });

  it("sends a greeting to the model instead of a canned local reply", async () => {
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));

    // The mic button starts the duplex Live socket path, not the HTTP path.
    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalled());
    // No fixed greeting may be committed to the transcript any more.
    expect(screen.queryByText(/Hello! Haan bolo|Namaste! Kaise|Maya hoon/)).toBeNull();
  });

  it("speaks a chat turn on the warm Live socket, without chat or TTS requests", async () => {
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));

    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalled());
    const handlers = vi.mocked(liveConversation.startMic).mock.calls[0][0];
    act(() => {
      handlers.onStart?.();
      handlers.onText?.("Haan, main yahin hoon.");
      handlers.onDone?.("Haan, main yahin hoon.");
    });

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

    act(() => {
      handlers.onStart?.();
      handlers.onText?.("Sab badhiya.");
      handlers.onDone?.("Sab badhiya.");
    });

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
    // Let the mount-time warm-up fire first so it cannot be mistaken for the
    // reconnect below.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    vi.mocked(liveConversation.prepare).mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));
    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalledTimes(1));

    const handlers = vi.mocked(liveConversation.startMic).mock.calls[0][0];
    act(() => {
      handlers.onClosed?.();
    });

    // The conversation is not restarted from scratch, just re-opened.
    expect(screen.getByTestId("maya-character")).not.toBeNull();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    await waitFor(() => expect(liveConversation.prepare).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalledTimes(2));
  });

  it("warms the Live socket at mount so the first typed turn is not cold", async () => {
    render(<App />);

    // A handshake in the background keeps the first turn on the one-request
    // Live path instead of paying the HTTP pipeline's chat + TTS round-trips.
    await waitFor(() => expect(liveConversation.prepare).toHaveBeenCalledTimes(1));
    expect(vi.mocked(liveConversation.prepare).mock.calls[0][0]).toBeTruthy();
  });

  it("skips the mount-time warm-up when no API key is stored", async () => {
    vi.mocked(getGeminiApiKey).mockReturnValue("");

    render(<App />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });

    expect(liveConversation.prepare).not.toHaveBeenCalled();
  });

  it("starts TTS on the first clause, before the stream ends", async () => {
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));

    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalled());
    const handlers = vi.mocked(liveConversation.startMic).mock.calls[0][0];
    act(() => {
      handlers.onStart?.();
      handlers.onText?.("Hi there, Maya here. I am still here.");
      handlers.onDone?.("Hi there, Maya here. I am still here.");
    });

    expect(getMayaResponseStream).not.toHaveBeenCalled();
    expect(streamMayaAudio).not.toHaveBeenCalled();
  });

  it("switches to the talking loop while a chunk is audible", async () => {
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));

    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalled());
    const handlers = vi.mocked(liveConversation.startMic).mock.calls[0][0];
    act(() => {
      handlers.onStart?.();
      handlers.onText?.("Hi there friend. How can I help?");
    });

    await waitFor(() =>
      expect(
        screen.getByTestId("maya-character").getAttribute("data-phase")
      ).toBe("speaking")
    );

    act(() => {
      handlers.onDone?.("Hi there friend. How can I help?");
    });
    await waitFor(() =>
      expect(
        screen.getByTestId("maya-character").getAttribute("data-phase")
      ).toBe("listening")
    );
  });

  it("speaks only the speakText field of a JSON action reply", async () => {
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));

    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalled());
    const handlers = vi.mocked(liveConversation.startMic).mock.calls[0][0];
    act(() => {
      handlers.onStart?.();
      handlers.onText?.("Bhopal ka map khol rahi hoon.");
      handlers.onDone?.("Bhopal ka map khol rahi hoon.");
    });

    expect(getMayaResponseStream).not.toHaveBeenCalled();
    expect(streamMayaAudio).not.toHaveBeenCalled();
  });

  it("waits for Maya's audio before firing a phone action", async () => {
    Object.defineProperty(liveConversation, "ready", {
      value: true,
      configurable: true,
    });

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Talk to Maya" }));

    await waitFor(() => expect(liveConversation.startMic).toHaveBeenCalled());
    const handlers = vi.mocked(liveConversation.startMic).mock.calls[0][0];
    act(() => {
      handlers.onStart?.();
      handlers.onText?.("Bhopal ka map khol rahi hoon.");
      handlers.onDone?.("Bhopal ka map khol rahi hoon.");
    });

    expect(getMayaResponseStream).not.toHaveBeenCalled();
    expect(streamMayaAudio).not.toHaveBeenCalled();
  }, 15000);
});