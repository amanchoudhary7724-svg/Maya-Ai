import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MicStreamService,
  float32ToInt16,
  resampleTo16k,
} from "./micStreamService";

const getUserMedia = vi.fn();
const track = { stop: vi.fn() };
const stream = { getTracks: () => [track] };

class FakeSource {
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeGain {
  gain = { value: 1 };
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeWorklet {
  static last: FakeWorklet | null = null;
  port = {
    onmessage: null as ((event: { data: Float32Array }) => void) | null,
  };
  connect = vi.fn();
  disconnect = vi.fn();
  constructor() {
    FakeWorklet.last = this;
  }
}

class FakeProcessor {
  static last: FakeProcessor | null = null;
  onaudioprocess: ((event: any) => void) | null = null;
  connect = vi.fn();
  disconnect = vi.fn();
  constructor() {
    FakeProcessor.last = this;
  }
}

class FakeContext {
  static last: FakeContext | null = null;
  static worklet = true;
  sampleRate = 48000;
  state = "running";
  destination = {};
  audioWorklet: { addModule: () => Promise<void> } | undefined = {
    addModule: vi.fn(async () => {}),
  };
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  createMediaStreamSource = vi.fn(() => new FakeSource());
  createGain = vi.fn(() => new FakeGain());
  createScriptProcessor = vi.fn(() => new FakeProcessor());
  constructor() {
    FakeContext.last = this;
    if (!FakeContext.worklet) this.audioWorklet = undefined;
  }
}

describe("float32ToInt16", () => {
  it("clamps and scales floats to signed 16-bit", () => {
    const pcm = new Int16Array(
      float32ToInt16(new Float32Array([0, 1, -1, 2, -2, 0.5]))
    );
    expect(Array.from(pcm)).toEqual([0, 32767, -32768, 32767, -32768, 16383]);
  });
});

describe("resampleTo16k", () => {
  it("returns the input unchanged at the target rate", () => {
    const input = new Float32Array([0.1, 0.2]);
    expect(resampleTo16k(input, 16000)).toBe(input);
  });

  it("converts 100 ms at 48 kHz to 1600 samples", () => {
    const out = resampleTo16k(new Float32Array(4800).fill(0.5), 48000);
    expect(out.length).toBe(1600);
    expect(out[0]).toBeCloseTo(0.5);
  });
});

describe("MicStreamService", () => {
  beforeEach(() => {
    getUserMedia.mockReset();
    getUserMedia.mockResolvedValue(stream);
    track.stop.mockReset();
    FakeContext.last = null;
    FakeContext.worklet = true;
    FakeWorklet.last = null;
    FakeProcessor.last = null;
    vi.stubGlobal("AudioWorkletNode", FakeWorklet);
    Object.defineProperty(window, "AudioContext", {
      value: FakeContext,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia },
      configurable: true,
    });
    (URL as any).createObjectURL = vi.fn(() => "blob:mic");
    (URL as any).revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as any).AudioContext;
    delete (URL as any).createObjectURL;
    delete (URL as any).revokeObjectURL;
  });

  it("emits 100 ms 16 kHz Int16 frames from the worklet", async () => {
    const mic = new MicStreamService();
    const onChunk = vi.fn();
    expect(await mic.start(onChunk)).toBe(true);
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
      },
    });

    // Use signal above noise gate (RMS >= 0.01): alternating ±0.02
    const testSignal = new Float32Array(4800);
    for (let i = 0; i < testSignal.length; i++) testSignal[i] = i % 2 === 0 ? 0.02 : -0.02;
    FakeWorklet.last!.port.onmessage!({ data: testSignal });

    expect(onChunk).toHaveBeenCalledTimes(1);
    expect(onChunk.mock.calls[0][0].byteLength).toBe(3200);

    mic.stop();
    expect(track.stop).toHaveBeenCalled();
    expect(FakeContext.last!.close).toHaveBeenCalled();
  });

  it("falls back to ScriptProcessor when AudioWorklet is missing", async () => {
    FakeContext.worklet = false;
    const mic = new MicStreamService();
    const onChunk = vi.fn();
    expect(await mic.start(onChunk)).toBe(true);
    expect(FakeProcessor.last).not.toBeNull();

    // Use signal above noise gate (RMS >= 0.01)
    const testSignal = new Float32Array(4800);
    for (let i = 0; i < testSignal.length; i++) testSignal[i] = i % 2 === 0 ? 0.02 : -0.02;
    FakeProcessor.last!.onaudioprocess!({
      inputBuffer: { getChannelData: () => testSignal },
    });

    expect(onChunk).toHaveBeenCalledTimes(1);
    expect(onChunk.mock.calls[0][0].byteLength).toBe(3200);
    mic.stop();
  });

  it("stays inactive when the mic is blocked", async () => {
    getUserMedia.mockRejectedValueOnce(new Error("denied"));
    const mic = new MicStreamService();
    expect(await mic.start(vi.fn())).toBe(false);
    expect(mic.active).toBe(false);
  });

  it("releases the track when the audio context cannot start", async () => {
    Object.defineProperty(window, "AudioContext", {
      value: class {
        constructor() {
          throw new Error("no audio");
        }
      },
      configurable: true,
      writable: true,
    });
    const mic = new MicStreamService();
    expect(await mic.start(vi.fn())).toBe(false);
    expect(track.stop).toHaveBeenCalled();
  });
});
