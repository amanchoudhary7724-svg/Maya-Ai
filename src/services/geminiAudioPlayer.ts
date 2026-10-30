/**
 * Base64 PCM facade over the shared AudioStreamPlayer.
 *
 * Gemini TTS returns base64-encoded 16-bit PCM at 24 kHz. `AudioStreamPlayer`
 * already schedules chunks gaplessly on one long-lived AudioContext, so this
 * class only decodes and forwards — a second scheduler here would overlap
 * chunks instead of queueing them.
 */

import { audioStreamPlayer } from "./audioService";
import { decodePcmAudio } from "../utils/audioUtils";

export class GeminiAudioPlayer {
  /** Builds the shared context at page load so the first tap is not blocked. */
  prepareContext(): void {
    audioStreamPlayer.prepare();
  }

  /** Creates/resumes the shared 24 kHz context. Call from a user gesture. */
  initContext(): void {
    audioStreamPlayer.init();
  }

  /** Decodes and queues one base64 PCM/WAV chunk behind the previous one. */
  async playBase64Chunk(
    base64Data: string,
    onStart?: () => void,
    onEnded?: () => void
  ): Promise<void> {
    try {
      audioStreamPlayer.playChunk(decodePcmAudio(base64Data), onStart, onEnded);
    } catch (error) {
      console.error("Audio playback error:", error);
      onEnded?.();
    }
  }

  /** Queues already-decoded PCM16-LE bytes. */
  playChunk(
    pcm: ArrayBuffer,
    onStart?: () => void,
    onEnded?: () => void
  ): void {
    audioStreamPlayer.playChunk(pcm, onStart, onEnded);
  }

  /** Resolves once every queued chunk has finished sounding. */
  waitForDrain(): Promise<void> {
    return audioStreamPlayer.waitForDrain();
  }

  get isPlaying(): boolean {
    return audioStreamPlayer.isPlaying;
  }

  /** Stops everything now; the context stays warm for the next reply. */
  stop(): void {
    audioStreamPlayer.stop();
  }
}

export const geminiPlayer = new GeminiAudioPlayer();
