import { describe, it, expect } from "vitest";
import { findWavData } from "./audioUtils";

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u16 = (n: number) => [n & 255, (n >> 8) & 255];
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255];

/**
 * Builds the exact container Gemini TTS returns: 44-byte canonical WAV header,
 * the PCM payload, then a trailing C2PA provenance chunk that is metadata and
 * must NEVER be played.
 */
function buildGeminiWav(payload: number[], trailing?: { id: string; bytes: number[] }): Uint8Array {
  const fmt = [
    ...ascii("fmt "),
    ...u32(16),
    ...u16(1), // PCM
    ...u16(1), // mono
    ...u32(24000),
    ...u32(48000), // byte rate
    ...u16(2), // block align
    ...u16(16), // bits per sample
  ];
  const data = [...ascii("data"), ...u32(payload.length), ...payload];
  const tail = trailing
    ? [...ascii(trailing.id), ...u32(trailing.bytes.length), ...trailing.bytes]
    : [];
  const body = [...ascii("WAVE"), ...fmt, ...data, ...tail];
  return new Uint8Array([...ascii("RIFF"), ...u32(body.length), ...body]);
}

const c2pa = { id: "C2PA", bytes: Array.from({ length: 6064 }, (_, i) => (i * 37) % 256) };

describe("findWavData", () => {
  it("returns the data payload and excludes the WAV header", () => {
    const payload = [1, 2, 3, 4, 5, 6, 7, 8];
    const wav = buildGeminiWav(payload);
    const r = findWavData(wav)!;
    expect(r).not.toBeNull();
    expect(r.start).toBe(44);
    expect(r.length).toBe(payload.length);
    expect([...wav.subarray(r.start, r.start + r.length)]).toEqual(payload);
  });

  it("excludes the trailing C2PA metadata chunk that was being played as static", () => {
    const payload = Array.from({ length: 134400 }, (_, i) => (i * 3) % 256);
    const wav = buildGeminiWav(payload, c2pa);
    const r = findWavData(wav)!;
    expect(r.length).toBe(payload.length);
    // the whole point: metadata bytes must lie OUTSIDE the returned range
    expect(r.start + r.length).toBeLessThanOrEqual(wav.length - c2pa.bytes.length);
    expect(wav.length).toBeGreaterThan(r.start + r.length);
    expect([...wav.subarray(r.start, r.start + r.length)]).toEqual(payload);
  });

  it("returns null for bare PCM (no RIFF magic) so raw callers keep old behaviour", () => {
    const raw = new Uint8Array([0x00, 0x10, 0xff, 0x7f, 0x00, 0x80, 0xff, 0xff]);
    expect(findWavData(raw)).toBeNull();
  });

  it("returns null for empty and too-short input", () => {
    expect(findWavData(new Uint8Array(0))).toBeNull();
    expect(findWavData(new Uint8Array(10))).toBeNull();
  });

  it("returns null for a RIFF file with no data chunk", () => {
    const bytes = new Uint8Array([...ascii("RIFF"), ...u32(12), ...ascii("WAVE"), ...ascii("LIST"), ...u32(0)]);
    expect(findWavData(bytes)).toBeNull();
  });

  it("word-aligns odd-sized chunks and still lands on an EVEN data offset", () => {
    // Int16Array requires an even byte offset; RIFF pads odd chunk sizes with a
    // pad byte, so the walk must add it or every later chunk misparses.
    const payload = [9, 8, 7, 6];
    const odd = { id: "JUNK", bytes: [1, 2, 3] }; // size 3 -> 1 pad byte
    const wav = buildGeminiWav(payload, odd);
    const r = findWavData(wav)!;
    expect(r.start % 2).toBe(0);
    expect([...wav.subarray(r.start, r.start + r.length)]).toEqual(payload);
  });

  it("clamps a data size that claims more bytes than the file holds", () => {
    const payload = [1, 2, 3, 4];
    const wav = buildGeminiWav(payload);
    // corrupt the data chunk size to 0xFFFFFFFF
    const view = new DataView(wav.buffer);
    view.setUint32(40, 0xffffffff, true);
    const r = findWavData(wav)!;
    expect(r.start).toBe(44);
    expect(r.length).toBe(wav.length - 44);
    expect(r.start + r.length).toBeLessThanOrEqual(wav.length);
  });

  it("terminates on a chunk chain that never reaches 'data'", () => {
    const bytes = new Uint8Array(200);
    bytes.set(ascii("RIFF"), 0);
    bytes.set(ascii("WAVE"), 8);
    bytes.set(ascii("fmt "), 12);
    new DataView(bytes.buffer).setUint32(16, 4, true);
    expect(findWavData(bytes)).toBeNull();
  });
});
