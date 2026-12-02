import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioStreamPlayer, START_DELAY_SECONDS } from "./audioService";

class FakeBuffer {
  duration: number;
  channel: Float32Array;

  constructor(length: number, sampleRate: number) {
    this.duration = length / sampleRate;
    this.channel = new Float32Array(length);
  }

  getChannelData(): Float32Array {
    return this.channel;
  }
}

class FakeSource {
  buffer: FakeBuffer | null = null;
  onended: (() => void) | null = null;
  startedAt = -1;
  connect = vi.fn();
  disconnect = vi.fn();
  stop = vi.fn(() => this.onended?.());
  start = vi.fn((when: number) => {
    this.startedAt = when;
  });
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];

  state: AudioContextState = "suspended";
  currentTime = 10;
  destination = {} as AudioDestinationNode;
  sources: FakeSource[] = [];
  options?: AudioContextOptions;
  resume = vi.fn(async () => {
    this.state = "running";
  });

  constructor(options?: AudioContextOptions) {
    this.options = options;
    FakeAudioContext.instances.push(this);
  }

  createBuffer = vi.fn(
    (_channels: number, length: number, sampleRate: number) =>
      new FakeBuffer(length, sampleRate)
  );

  createBufferSource = vi.fn(() => {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  });
}

const pcm16 = (...samples: number[]): ArrayBuffer => {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  samples.forEach((sample, i) => view.setInt16(i * 2, sample, true));
  return buffer;
};

beforeEach(() => {
  FakeAudioContext.instances = [];
  vi.stubGlobal("AudioContext", FakeAudioContext);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AudioStreamPlayer", () => {
  it("creates one 24 kHz context and resumes it inside a gesture", () => {
    const player = new AudioStreamPlayer();

    expect(player.init()).toBe(player.init());

    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0].options).toEqual({ sampleRate: 24000 });
    expect(FakeAudioContext.instances[0].resume).toHaveBeenCalled();
  });

  it("prepares the context without starting it, then resumes the same one", () => {
    const player = new AudioStreamPlayer();

    player.prepare();
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0].resume).not.toHaveBeenCalled();

    player.init();
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0].resume).toHaveBeenCalled();
  });

  it("queues chunks back to back and converts PCM16 to floats", () => {
    const player = new AudioStreamPlayer();
    const onStart = vi.fn();

    player.playChunk(pcm16(-32768, 0, 32767, 16384), onStart);
    player.playChunk(pcm16(0, 0), onStart);

    const ctx = FakeAudioContext.instances[0];
    expect(onStart).toHaveBeenCalledTimes(2);
    const firstStart = 10 + START_DELAY_SECONDS;
    expect(ctx.sources[0].startedAt).toBeCloseTo(firstStart);
    expect(ctx.sources[1].startedAt).toBeCloseTo(firstStart + 4 / 24000);

    const channel = (ctx.sources[0].buffer as FakeBuffer).channel;
    expect(channel[0]).toBeCloseTo(-1);
    expect(channel[1]).toBe(0);
    expect(channel[2]).toBeCloseTo(1);
    expect(channel[3]).toBeCloseTo(0.5, 3);
  });

  it("reports drain only after every scheduled chunk ends", async () => {
    const player = new AudioStreamPlayer();
    const ended = vi.fn();
    player.playChunk(pcm16(1, 2), undefined, ended);

    let drained = false;
    const drain = player.waitForDrain().then(() => {
      drained = true;
    });
    expect(drained).toBe(false);

    FakeAudioContext.instances[0].sources[0].onended?.();
    await drain;

    expect(ended).toHaveBeenCalledTimes(1);
    expect(player.isPlaying).toBe(false);
  });

  it("stops all sources and releases a pending drain", async () => {
    const player = new AudioStreamPlayer();
    player.playChunk(pcm16(1, 2));
    const drain = player.waitForDrain();

    player.stop();
    await drain;

    expect(FakeAudioContext.instances[0].sources[0].stop).toHaveBeenCalled();
    expect(player.isPlaying).toBe(false);
  });
});
