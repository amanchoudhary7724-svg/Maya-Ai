export interface VoiceGateConfig {
  calibrationMs: number;
  noiseMultiplier: number;
  minSpeechRms: number;
  minConsecutiveSpeechMs: number;
  hangoverMs: number;
}

export const DEFAULT_VOICE_GATE_CONFIG: VoiceGateConfig = {
  calibrationMs: 300,  // faster noise floor estimation
  noiseMultiplier: 2.5,
  minSpeechRms: 0.01,
  minConsecutiveSpeechMs: 100,  // faster speech detection
  hangoverMs: 250,  // slightly shorter hangover
};

export class VoiceGate {
  private cfg: VoiceGateConfig;
  private startMs: number;
  private noiseSamples: number[] = [];
  private gateThreshold: number;
  private speechStartMs: number | null = null;
  private lastSpeechMs = -Infinity;

  constructor(startMs = 0, config: Partial<VoiceGateConfig> = {}) {
    this.cfg = { ...DEFAULT_VOICE_GATE_CONFIG, ...config };
    this.startMs = startMs;
    this.gateThreshold = this.cfg.minSpeechRms;
  }

  public getThreshold(): number {
    return this.gateThreshold;
  }

  public evaluate(rms: number, nowMs: number): boolean {
    if (nowMs - this.startMs <= this.cfg.calibrationMs) {
      this.noiseSamples.push(rms);
      const avg =
        this.noiseSamples.reduce((acc, v) => acc + v, 0) / this.noiseSamples.length;
      this.gateThreshold = Math.max(
        this.cfg.minSpeechRms,
        avg * this.cfg.noiseMultiplier
      );
      return false;
    }

    if (rms >= this.gateThreshold) {
      if (this.speechStartMs === null) {
        this.speechStartMs = nowMs;
      }
      if (nowMs - this.speechStartMs >= this.cfg.minConsecutiveSpeechMs) {
        this.lastSpeechMs = nowMs;
        return true;
      }
      return false;
    }

    this.speechStartMs = null;
    return nowMs - this.lastSpeechMs <= this.cfg.hangoverMs;
  }
}