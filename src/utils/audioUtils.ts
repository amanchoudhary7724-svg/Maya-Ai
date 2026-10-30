// Audio utilities: decode Gemini's base64 PCM/WAV payloads and control the
// shared stream player. Maya speaks through Gemini TTS only — there is no
// browser speech-synthesis fallback.

import { audioStreamPlayer } from "../services/audioService";

/**
 * Creates/resumes the shared AudioContext inside a user gesture. Android
 * WebView keeps audio blocked until playback is unlocked this way.
 */
export function unlockAudioPlayback(): void {
  audioStreamPlayer.init();
}

/** Stops whatever Maya is saying now; the context stays warm. */
export function stopSpokenAudio(): void {
  audioStreamPlayer.stop();
}

// ------------------------------------------------------------
// Base64 / PCM decoding helpers
// ------------------------------------------------------------

export function base64ToUint8Array(base64: string): Uint8Array {
  try {
    const cleanBase64 = base64.replace(/\s+/g, "");
    const binaryString = atob(cleanBase64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes;
  } catch (err) {
    throw new Error(
      `Failed to decode base64 audio data: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

/** Raw PCM bytes -> base64, the form the Live socket takes audio in. */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  // Chunked so a large buffer cannot overflow the argument limit.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * Locates the `data` chunk inside a RIFF/WAVE container and returns its exact
 * byte range. Gemini TTS appends a C2PA metadata chunk after the audio; if we
 * play the whole WAV body that metadata becomes loud static. Returns null for
 * bare PCM so raw callers keep their old behaviour.
 */
export function findWavData(
  bytes: Uint8Array
): { start: number; length: number } | null {
  if (!bytes || bytes.length < 12) return null;

  const idAt = (offset: number) =>
    String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);

  if (idAt(0) !== "RIFF" || idAt(8) !== "WAVE") return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;

  while (offset + 8 <= bytes.length) {
    const id = idAt(offset);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;

    if (id === "data") {
      const length = Math.min(size, bytes.length - dataStart);
      return length > 0 ? { start: dataStart, length } : null;
    }

    offset = dataStart + size + (size % 2);
    if (size > bytes.length) break;
  }

  return null;
}

/** Base64 Gemini audio -> raw PCM16 bytes, dropping any WAV/C2PA wrapper. */
export function decodePcmAudio(base64Data: string): ArrayBuffer {
  const decoded = base64ToUint8Array(base64Data);
  const wav = findWavData(decoded);
  const pcm = wav
    ? decoded.subarray(wav.start, wav.start + wav.length)
    : decoded;
  return pcm.buffer.slice(
    pcm.byteOffset,
    pcm.byteOffset + pcm.byteLength
  ) as ArrayBuffer;
}
