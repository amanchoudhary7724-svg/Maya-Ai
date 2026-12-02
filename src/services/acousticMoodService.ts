export type AcousticMood = "EXCITED" | "STRESSED" | "TIRED" | "CALM" | "NEUTRAL" | "HAPPY" | "SAD" | "ANGRY" | "PLAYFUL" | "CONFUSED" | "FLIRTY" | "CARING" | "EMOTIONAL";

export interface AcousticMetrics {
  pitchHz: number;
  rmsEnergy: number;
  energyVariance: number;
  pitchVariance: number;
  tempoScore: number;
}

export class AcousticMoodService {
  private pitchHistory: number[] = [];
  private energyHistory: number[] = [];
  private maxHistoryFrames = 30; // ~3 seconds at 100ms frames

  /**
   * Root Mean Square (RMS) calculation for frame energy/loudness
   */
  public calculateRMS(pcmData: Float32Array): number {
    let sumSquares = 0;
    for (let i = 0; i < pcmData.length; i++) {
      sumSquares += pcmData[i] * pcmData[i];
    }
    return Math.sqrt(sumSquares / pcmData.length);
  }

  /**
   * YIN Algorithm (Difference Function + Parabolic Interpolation)
   * Real-time Fundamental Frequency (F0) estimation for human speech
   */
  public detectPitchYIN(pcmData: Float32Array, sampleRate: number): number {
    const minFreq = 75; // Lowest human fundamental vocal range
    const maxFreq = 400; // Highest normal vocal inflection range
    const minPeriod = Math.floor(sampleRate / maxFreq);
    const maxPeriod = Math.floor(sampleRate / minFreq);

    const diff = new Float32Array(maxPeriod);

    // Step 1: Squared Difference Function
    for (let tau = 0; tau < maxPeriod; tau++) {
      for (let i = 0; i < maxPeriod; i++) {
        const delta = pcmData[i] - pcmData[i + tau];
        diff[tau] += delta * delta;
      }
    }

    // Step 2: Cumulative Mean Normalized Difference Function
    const cmndf = new Float32Array(maxPeriod);
    cmndf[0] = 1;
    let runningSum = 0;

    for (let tau = 1; tau < maxPeriod; tau++) {
      runningSum += diff[tau];
      cmndf[tau] = (diff[tau] * tau) / runningSum;
    }

    // Step 3: Absolute Thresholding
    const threshold = 0.15;
    let tauEstimate = -1;

    for (let tau = minPeriod; tau < maxPeriod; tau++) {
      if (cmndf[tau] < threshold) {
        while (tau + 1 < maxPeriod && cmndf[tau + 1] < cmndf[tau]) {
          tau++;
        }
        tauEstimate = tau;
        break;
      }
    }

    if (tauEstimate === -1) return 0; // Unvoiced frame or noise

    // Step 4: Parabolic Interpolation for exact fractional period
    const x0 = tauEstimate > 0 ? tauEstimate - 1 : tauEstimate;
    const x2 = tauEstimate + 1 < maxPeriod ? tauEstimate + 1 : tauEstimate;
    let betterTau = tauEstimate;

    if (x0 !== tauEstimate && x2 !== tauEstimate) {
      const s0 = cmndf[x0];
      const s1 = cmndf[tauEstimate];
      const s2 = cmndf[x2];
      betterTau = tauEstimate + (s2 - s0) / (2 * (2 * s1 - s2 - s0));
    }

    return sampleRate / betterTau;
  }

  /**
   * Process incoming raw PCM chunk (Float32Array) from mic stream
   */
  public processAudioChunk(chunk: Float32Array, sampleRate = 16000): AcousticMetrics {
    const rms = this.calculateRMS(chunk);
    let pitch = 0;

    // Filter silence/noise gate before calculating pitch
    if (rms > 0.015) {
      pitch = this.detectPitchYIN(chunk, sampleRate);
    }

    if (pitch > 0) {
      this.pitchHistory.push(pitch);
      if (this.pitchHistory.length > this.maxHistoryFrames) this.pitchHistory.shift();
    }

    this.energyHistory.push(rms);
    if (this.energyHistory.length > this.maxHistoryFrames) this.energyHistory.shift();

    const energyVar = this.calculateVariance(this.energyHistory);
    const pitchVar = this.calculateVariance(this.pitchHistory);

    return {
      pitchHz: pitch,
      rmsEnergy: rms,
      energyVariance: energyVar,
      pitchVariance: pitchVar,
      tempoScore: this.energyHistory.filter((v) => v > 0.03).length / this.energyHistory.length,
    };
  }

  /**
   * Classify speaker mood based on variance heuristics
   */
  public classifyAcousticMood(): AcousticMood {
    if (this.energyHistory.length < 5) return "NEUTRAL";

    const avgEnergy = this.energyHistory.reduce((a, b) => a + b, 0) / this.energyHistory.length;
    const energyVar = this.calculateVariance(this.energyHistory);
    const avgPitch =
      this.pitchHistory.length > 0
        ? this.pitchHistory.reduce((a, b) => a + b, 0) / this.pitchHistory.length
        : 120;
    const pitchVar = this.calculateVariance(this.pitchHistory);
    const tempoScore = this.energyHistory.filter((v) => v > 0.03).length / this.energyHistory.length;

    // High pitch + wide pitch swings + elevated energy = Excitement/Joy
    if (avgPitch > 190 && pitchVar > 600 && avgEnergy > 0.05) {
      return "EXCITED";
    }

    // High energy + sharp pitch variance + erratic bursts = Anger / Frustration
    if (avgEnergy > 0.06 && pitchVar > 300 && energyVar > 0.0015) {
      return "ANGRY";
    }

    // High energy + narrow pitch modulation + erratic bursts = Agitation / Stress
    if (avgEnergy > 0.06 && energyVar > 0.0015 && pitchVar < 250) {
      return "STRESSED";
    }

    // Moderate-high energy + steady warm pitch + light variance = Happy / Content
    if (avgEnergy > 0.035 && avgEnergy <= 0.06 && avgPitch > 140 && avgPitch <= 200 && pitchVar >= 150 && pitchVar <= 400) {
      return "HAPPY";
    }

    // Moderate energy + warm pitch with gentle variation + lighter tempo = Flirty / Teasing
    if (avgEnergy > 0.03 && avgEnergy <= 0.06 && avgPitch > 150 && avgPitch <= 220 && pitchVar >= 100 && pitchVar <= 350 && tempoScore > 0.4) {
      return "FLIRTY";
    }

    // Low-medium energy + smooth pitch + gentle steady variance = Caring / Attentive
    if (avgEnergy >= 0.025 && avgEnergy < 0.05 && avgPitch > 110 && avgPitch <= 170 && pitchVar >= 80 && pitchVar < 250 && tempoScore <= 0.5) {
      return "CARING";
    }

    // Low-medium energy + lower steady pitch + emotional weight + slower tempo = Emotional / Heartfelt
    if (avgEnergy >= 0.02 && avgEnergy < 0.05 && avgPitch > 90 && avgPitch <= 150 && pitchVar >= 50 && pitchVar < 200 && tempoScore <= 0.45) {
      return "EMOTIONAL";
    }

    // Low-moderate energy + low pitch + irregular/hesitant variance = Confused
    if (avgEnergy >= 0.02 && avgEnergy < 0.04 && avgPitch > 0 && avgPitch < 150 && pitchVar >= 200 && pitchVar < 450) {
      return "CONFUSED";
    }

    // Very low energy + low pitch + minimal variance = Fatigue / Low energy
    if (avgEnergy < 0.025 && avgPitch < 130 && pitchVar < 150) {
      return "TIRED";
    }

    // Low energy + low pitch + low variance = Sad / Down
    if (avgEnergy < 0.03 && avgPitch < 140 && pitchVar < 200) {
      return "SAD";
    }

    // Steady moderate energy + smooth variance = Calm / Grounded
    if (avgEnergy >= 0.025 && avgEnergy <= 0.05 && pitchVar < 300) {
      return "CALM";
    }

    return "NEUTRAL";
  }

  private calculateVariance(data: number[]): number {
    if (data.length <= 1) return 0;
    const mean = data.reduce((a, b) => a + b, 0) / data.length;
    return data.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / data.length;
  }

  public reset(): void {
    this.pitchHistory = [];
    this.energyHistory = [];
  }
}

export const acousticMoodService = new AcousticMoodService();
