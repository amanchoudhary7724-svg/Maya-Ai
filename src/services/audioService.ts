/**
 * Seamless playback for streamed Gemini TTS.
 *
 * One 24 kHz AudioContext is created lazily inside the first user gesture and
 * kept alive. Each PCM chunk is scheduled at the end of the previous one, so
 * sentence-sized TTS responses join without the click and gap that per-chunk
 * AudioContexts produced.
 */

import { voiceTelemetry } from "./voiceTelemetry";

const PCM_SAMPLE_RATE = 24000;
/**
 * Pre-buffer before the first chunk. 40 ms absorbs a scheduling hiccup without
 * adding a perceptible wait: this delay is paid on every reply's first word.
 * Exported so tests assert against the real value instead of a stale copy.
 */
export const START_DELAY_SECONDS = 0.04;

function audioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext ||
    null
  );
}

export class AudioStreamPlayer {
  private ctx: AudioContext | null = null;
  private sources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private drainWaiters: Array<() => void> = [];

  private createContext(): AudioContext | null {
    const Ctor = audioContextCtor();
    if (!Ctor) return null;
    try {
      return new Ctor({ sampleRate: PCM_SAMPLE_RATE });
    } catch {
      // Older WebViews reject the sample-rate hint; buffers still resample.
      try {
        return new Ctor();
      } catch {
        return null;
      }
    }
  }

  /**
   * Builds the context during idle load so the first tap does not pay its
   * ~90 ms construction. It stays suspended until `init()` runs in a gesture.
   */
  prepare(): void {
    if (!this.ctx) this.ctx = this.createContext();
  }

  /** Creates/resumes the shared context. Safe to call from any user gesture. */
  init(): AudioContext | null {
    this.prepare();
    if (!this.ctx) return null;
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  get isPlaying(): boolean {
    return this.sources.size > 0;
  }

  /**
   * Schedules one mono PCM16-LE chunk. `onStart` fires synchronously as the
   * chunk is queued (before its first sample), which is the earliest point the
   * caller can switch the avatar to its talking loop.
   */
  playChunk(
    buffer: ArrayBuffer,
    onStart?: () => void,
    onEnded?: () => void
  ): void {
    const ctx = this.init();
    const samples = Math.floor(buffer.byteLength / 2);
    if (!ctx || samples === 0) {
      onEnded?.();
      return;
    }

    const audioBuffer = ctx.createBuffer(1, samples, PCM_SAMPLE_RATE);
    const channel = audioBuffer.getChannelData(0);
    const view = new DataView(buffer);
    for (let i = 0; i < samples; i++) {
      channel[i] = view.getInt16(i * 2, true) / 32768.0;
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    // Schedule seamless consecutive playback without gaps/jitter
    const currentTime = ctx.currentTime;
    if (this.nextStartTime < currentTime) {
      this.nextStartTime = currentTime + START_DELAY_SECONDS;
    }
    const startAt = this.nextStartTime;
    this.nextStartTime += audioBuffer.duration;
    this.sources.add(source);

    // Mark first TTS chunk latency if we're waiting for it
    if (voiceTelemetry.getSnapshot().lastTurnEndMs !== null) {
      voiceTelemetry.markFirstTtsChunk();
    }

    source.onended = () => {
      try {
        source.disconnect();
      } catch {
        // Already disconnected.
      }
      this.sources.delete(source);
      if (this.sources.size === 0) {
        this.nextStartTime = 0;
        this.resolveDrained();
      }
      onEnded?.();
    };

    onStart?.();
    source.start(startAt);
  }

  /** Resolves once every scheduled chunk has finished. */
  waitForDrain(): Promise<void> {
    if (this.sources.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.drainWaiters.push(resolve));
  }

  /** Stops everything now; the context stays warm for the next reply. */
  stop(): void {
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Already stopped.
      }
    }
    this.sources.clear();
    this.nextStartTime = 0;
    this.resolveDrained();
  }

  private resolveDrained(): void {
    const waiters = this.drainWaiters;
    this.drainWaiters = [];
    for (const resolve of waiters) resolve();
  }
}

export const audioStreamPlayer = new AudioStreamPlayer();
