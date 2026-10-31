import { beforeEach, describe, expect, it, vi } from "vitest";

const { connect, playChunk, stop, execute } = vi.hoisted(() => ({
  connect: vi.fn(),
  playChunk: vi.fn(),
  stop: vi.fn(),
  execute: vi.fn(() => true),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    live = { connect };
  },
  Modality: { AUDIO: "AUDIO" },
  Type: { OBJECT: "OBJECT", STRING: "STRING" },
}));

vi.mock("./geminiService", () => ({ getGeminiApiKey: () => "test-key" }));
vi.mock("./relationshipService", () => ({
  getSystemPrompt: () => "persona",
  getCurrentMode: () => "assistant",
}));
vi.mock("./audioService", () => ({
  audioStreamPlayer: { playChunk, stop },
}));
vi.mock("./androidBridge", () => ({ executeAndroidAction: execute }));

import { LiveConversation, liveCanHandle } from "./liveConversationService";

// Four silent PCM16 samples: enough for the player, cheap to build.
const PCM = btoa(String.fromCharCode(0, 0, 0, 0));

describe("liveCanHandle", () => {
  it.each(["how are you", "tell me a joke", "kya kar rahi ho"])(
    "keeps chat (%s) on the Live socket",
    (text) => {
      expect(liveCanHandle(text)).toBe(true);
    }
  );

  it.each(["call mom", "whatsapp rahul ko bhej do", "open youtube", "torch on"])(
    "keeps the command (%s) on the action path",
    (text) => {
      expect(liveCanHandle(text)).toBe(false);
    }
  );
});

describe("LiveConversation", () => {
  let handlers: any;
  let session: {
    sendClientContent: ReturnType<typeof vi.fn>;
    sendRealtimeInput: ReturnType<typeof vi.fn>;
    sendToolResponse: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    handlers = undefined;
    session = {
      sendClientContent: vi.fn(),
      sendRealtimeInput: vi.fn(),
      sendToolResponse: vi.fn(),
      close: vi.fn(),
    };
    connect.mockReset();
    connect.mockImplementation(async (params: any) => {
      handlers = params.callbacks;
      return session;
    });
    playChunk.mockReset();
    stop.mockReset();
    execute.mockClear();
  });

  it("streams one turn's audio into the shared player", async () => {
    const live = new LiveConversation();
    expect(await live.prepare("Aoede")).toBe(true);
    expect(live.ready).toBe(true);

    const onStart = vi.fn();
    const onText = vi.fn();
    const turn = live.respond("hello", { onStart, onText });

    // The mood cue rides with the turn, ahead of the user's words.
    const payload = vi.mocked(session.sendClientContent).mock.calls[0][0];
    expect(payload.turnComplete).toBe(true);
    expect(payload.turns[0].parts[0].text).toContain("hello");
    expect(payload.turns[0].parts[0].text).toContain("[MOOD ADAPTER:");

    handlers.onmessage({ serverContent: { outputTranscription: { text: "Haan" } } });
    handlers.onmessage({
      serverContent: { modelTurn: { parts: [{ inlineData: { data: PCM } }] } },
    });
    handlers.onmessage({ serverContent: { turnComplete: true } });

    expect(await turn).toBe(true);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onText).toHaveBeenLastCalledWith("Haan");
    expect(playChunk).toHaveBeenCalledTimes(1);
  });

  it("answers false on a cold socket so the caller falls back", async () => {
    const live = new LiveConversation();
    expect(await live.respond("hello")).toBe(false);
    expect(connect).not.toHaveBeenCalled();
  });

  it("drops the pending turn when the socket closes", async () => {
    const live = new LiveConversation();
    await live.prepare("Aoede");
    const turn = live.respond("hello");

    handlers.onclose();

    expect(await turn).toBe(false);
    expect(live.ready).toBe(false);
  });

  it("reopens with the new voice when it changes", async () => {
    const live = new LiveConversation();
    await live.prepare("Aoede");
    await live.prepare("Kore");

    expect(session.close).toHaveBeenCalled();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(connect.mock.calls[1][0].config.speechConfig.voiceConfig.prebuiltVoiceConfig).toEqual({
      voiceName: "Kore",
    });
  });

  it("streams mic PCM and plays the answer without a text turn", async () => {
    const live = new LiveConversation();
    await live.prepare("Aoede");

    const onInput = vi.fn();
    const onStart = vi.fn();
    const onText = vi.fn();
    const onDone = vi.fn();
    expect(live.startMic({ onInput, onStart, onText, onDone })).toBe(true);

    live.sendMicChunk(new Uint8Array(4).buffer);
    expect(session.sendRealtimeInput).toHaveBeenCalledWith({
      audio: { data: "AAAAAA==", mimeType: "audio/pcm;rate=16000" },
    });

    handlers.onmessage({ serverContent: { inputTranscription: { text: "hello", finished: true } } });
    // A finished utterance resets the accumulator for the next one.
    handlers.onmessage({ serverContent: { inputTranscription: { text: "phir se" } } });
    handlers.onmessage({
      serverContent: { modelTurn: { parts: [{ inlineData: { data: PCM } }] } },
    });
    handlers.onmessage({ serverContent: { outputTranscription: { text: "Haan" } } });
    handlers.onmessage({ serverContent: { turnComplete: true } });

    expect(onInput).toHaveBeenCalledWith("hello");
    expect(onInput).toHaveBeenLastCalledWith("phir se");
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onText).toHaveBeenLastCalledWith("Haan");
    expect(onDone).toHaveBeenCalledWith("Haan");
    expect(playChunk).toHaveBeenCalledTimes(1);
  });

  it("ends the audio stream and ignores late mic frames after stop", async () => {
    const live = new LiveConversation();
    await live.prepare("Aoede");
    live.startMic({});

    live.stopMic();
    expect(session.sendRealtimeInput).toHaveBeenCalledWith({ audioStreamEnd: true });

    live.sendMicChunk(new Uint8Array(4).buffer);
    expect(session.sendRealtimeInput).toHaveBeenCalledTimes(1);
  });

  it("runs a Live phone action and acknowledges the tool call", async () => {
    const live = new LiveConversation();
    await live.prepare("Aoede");
    live.startMic({});

    handlers.onmessage({
      toolCall: {
        functionCalls: [
          {
            id: "call-1",
            name: "run_phone_action",
            args: { type: "TORCH", target: "on" },
          },
        ],
      },
    });
    // The action is awaited before the tool response goes back.
    await Promise.resolve();

    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ type: "TORCH", target: "on" })
    );
    expect(session.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [
        { id: "call-1", name: "run_phone_action", response: { result: "done" } },
      ],
    });
  });

  it("stops capture when the socket closes mid-conversation", async () => {
    const live = new LiveConversation();
    await live.prepare("Aoede");
    const onClosed = vi.fn();
    live.startMic({ onClosed });

    handlers.onclose();

    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(live.ready).toBe(false);
  });
});
