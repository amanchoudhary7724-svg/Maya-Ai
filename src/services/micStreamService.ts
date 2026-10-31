/**
 * Raw 16 kHz PCM capture for the Live socket.
 *
 * Web Speech only produces text after a recognizer round-trip. The Live model
 * takes PCM directly, so capture goes getUserMedia -> AudioWorklet -> 100 ms
 * Int16 frames, and the socket carries them as they are produced. The
 * ScriptProcessor path keeps older WebViews working.
 */

import { acousticMoodService } from "./acousticMoodService";
import { syncMood } from "./moodService";

const TARGET_RATE = 16000;
/** One WebSocket frame per 100 ms: fast enough for VAD, cheap to send. */
const CHUNK_MS = 100;
/** RMS threshold for local barge-in detection (adjustable per environment). */
const BARGE_IN_RMS_THRESHOLD = 0.015;
/** Consecutive frames above threshold needed to trigger barge-in. */
const BARGE_IN_CONSECUTIVE_FRAMES = 2;

export function float32ToInt16(buffer: Float32Array): ArrayBuffer {
  const pcm = new Int16Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    const s = Math.max(-1, Math.min(1, buffer[i]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return pcm.buffer as ArrayBuffer;
}

/** Calculates RMS of a Float32Array (range 0-1). */
export function calculateRMS(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

/** Linear resample to the 16 kHz the Live API expects. */
export function resampleTo16k(
  input: Float32Array,
  inputRate: number
): Float32Array {
  if (inputRate === TARGET_RATE) return input;
  const length = Math.round((input.length * TARGET_RATE) / inputRate);
  const out = new Float32Array(length);
  const step = inputRate / TARGET_RATE;
  for (let i = 0; i < length; i++) {
    const position = i * step;
    const index = Math.floor(position);
    const fraction = position - index;
    const first = input[index] ?? 0;
    const second = input[index + 1] ?? first;
    out[i] = first + (second - first) * fraction;
  }
  return out;
}

// Worklets must load from a URL; keep the processor inline so the APK has no
// extra asset to ship and no path to resolve.
const WORKLET_SOURCE = `
class MayaMicProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) this.port.postMessage(channel.slice(0));
    return true;
  }
}
registerProcessor("maya-mic", MayaMicProcessor);
`;

function audioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext ||
    null
  );
}

export class MicStreamService {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private onChunk: ((pcm: ArrayBuffer) => void) | null = null;
  private onVoiceActivity: ((rms: number) => void) | null = null;
  private inputRate = TARGET_RATE;
  private raw: Float32Array[] = [];
  private rawLength = 0;
  private bargeInFrames = 0;
  private isPlaying = false;

  get active(): boolean {
    return this.stream !== null;
  }

  /** Sets the playback state for barge-in detection. */
  setPlaybackState(playing: boolean): void {
    this.isPlaying = playing;
    if (!playing) this.bargeInFrames = 0;
  }

  /** Sets a callback for local voice activity detection (barge-in). */
  setVoiceActivityHandler(handler: (rms: number) => void): void {
    this.onVoiceActivity = handler;
  }

  /** Opens the mic and emits 16 kHz mono Int16-LE frames. Call inside a tap. */
  async start(onChunk: (pcm: ArrayBuffer) => void): Promise<boolean> {
    if (this.stream) return true;
    const media =
      typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!media?.getUserMedia) return false;

    let stream: MediaStream;
    try {
      stream = await media.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: TARGET_RATE,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
    } catch (error) {
      console.warn("Mic capture blocked:", error);
      return false;
    }

    const Ctor = audioContextCtor();
    if (!Ctor) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }

    try {
      const ctx = new Ctor();
      this.stream = stream;
      this.ctx = ctx;
      this.inputRate = ctx.sampleRate;
      this.raw = [];
      this.rawLength = 0;
      this.onChunk = onChunk;
      // A suspended context produces no frames; resume inside the tap.
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});

      const source = ctx.createMediaStreamSource(stream);
      const sink = ctx.createGain();
      sink.gain.value = 0; // keep the graph pulled without echoing the mic
      sink.connect(ctx.destination);

      let node: AudioWorkletNode | ScriptProcessorNode;
      if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
        const url = URL.createObjectURL(
          new Blob([WORKLET_SOURCE], { type: "application/javascript" })
        );
        try {
          await ctx.audioWorklet.addModule(url);
        } finally {
          URL.revokeObjectURL(url);
        }
        const worklet = new AudioWorkletNode(ctx, "maya-mic");
        worklet.port.onmessage = (event: MessageEvent<Float32Array>) =>
          this.push(event.data);
        node = worklet;
      } else {
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) =>
          this.push(event.inputBuffer.getChannelData(0));
        node = processor;
      }

      source.connect(node);
      node.connect(sink);
      this.source = source;
      this.node = node;
      this.sink = sink;
      console.log("[Maya] Always-On Mic Active: Direct PCM streaming started.");
      return true;
    } catch (error) {
      console.warn("Mic capture failed:", error);
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Already stopped.
        }
      });
      return false;
    }
  }

  stop(): void {
    const node = this.node;
    if (node) {
      if ("port" in node) node.port.onmessage = null;
      else node.onaudioprocess = null;
      try {
        node.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    try {
      this.source?.disconnect();
      this.sink?.disconnect();
    } catch {
      // Already disconnected.
    }
    this.stream?.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Already stopped.
      }
    });
    this.stream = null;
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        // Already closed.
      }
      this.ctx = null;
    }
    this.node = null;
    this.source = null;
    this.sink = null;
    this.onChunk = null;
    this.raw = [];
    this.rawLength = 0;
  }

  /** Buffers raw frames and emits one resampled chunk per 100 ms. */
  private push(samples: Float32Array): void {
    acousticMoodService.processAudioChunk(samples, this.inputRate);
    syncMood();
    if (!this.onChunk) return;

    // Local barge-in detection: calculate RMS on raw 16kHz samples
    if (this.isPlaying && this.onVoiceActivity) {
      const rms = calculateRMS(samples);
      if (rms > BARGE_IN_RMS_THRESHOLD) {
        this.bargeInFrames++;
        if (this.bargeInFrames >= BARGE_IN_CONSECUTIVE_FRAMES) {
          this.onVoiceActivity(rms);
          this.bargeInFrames = 0; // Reset after triggering
        }
      } else {
        this.bargeInFrames = 0;
      }
    }

    this.raw.push(samples.slice());
    this.rawLength += samples.length;

    const block = Math.round((this.inputRate * CHUNK_MS) / 1000);
    while (this.rawLength >= block) {
      const merged = new Float32Array(this.rawLength);
      let offset = 0;
      for (const part of this.raw) {
        merged.set(part, offset);
        offset += part.length;
      }
      this.onChunk(
        float32ToInt16(resampleTo16k(merged.subarray(0, block), this.inputRate))
      );
      const rest = merged.slice(block);
      this.raw = rest.length ? [rest] : [];
      this.rawLength = rest.length;
    }
  }
}

export const micStream = new MicStreamService();
