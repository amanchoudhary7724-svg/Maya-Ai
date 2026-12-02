/**
 * Calculates the peak amplitude of PCM16-LE audio data, normalized to 0-1.
 * Used for lip-sync: the avatar's mouth opens proportionally to the
 * actual TTS audio amplitude, giving realistic Hindi/English lip movement.
 */
export function calculatePcmAmplitude(buffer: ArrayBuffer): number {
  const view = new DataView(buffer);
  const sampleCount = buffer.byteLength / 2;
  let peak = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sample = Math.abs(view.getInt16(i * 2, true));
    if (sample > peak) peak = sample;
  }
  return peak / 32768;
}

