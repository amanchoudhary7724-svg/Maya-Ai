export interface VoiceTelemetrySnapshot {
  lastTurnEndMs: number | null;
  lastFirstChunkLatencyMs: number | null;
  gatePassCount: number;
  gateDropCount: number;
  bargeInStopCount: number;
}

export class MayaVoiceTelemetry {
  private enabled: boolean;
  private turnEndPerfMs: number | null = null;
  private waitingForFirstChunk = false;
  private gatePassCount = 0;
  private gateDropCount = 0;
  private bargeInStopCount = 0;
  private lastFirstChunkLatencyMs: number | null = null;

  constructor(enabled = true) {
    this.enabled = enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public logGateDecision(
    allowed: boolean,
    rms: number,
    thresholdRms: number,
    reason: string
  ): void {
    if (allowed) {
      this.gatePassCount += 1;
    } else {
      this.gateDropCount += 1;
    }

    if (!this.enabled) return;
    // Spam kam karne ke liye har 25th drop ya har pass log karein
    if (allowed || this.gateDropCount % 25 === 1) {
      console.debug(
        `[Maya Gate] ${allowed ? "PASS" : "DROP"} (${reason}) | rms=${rms.toFixed(4)} gate=${thresholdRms.toFixed(4)} | pass=${this.gatePassCount} drop=${this.gateDropCount}`
      );
    }
  }

  public markTurnEnd(now = performance.now()): void {
    this.turnEndPerfMs = now;
    this.waitingForFirstChunk = true;
    if (!this.enabled) return;
    console.log(`[Maya Latency] User turn ended at t=${now.toFixed(1)}ms — waiting for first TTS chunk...`);
  }

  public markFirstTtsChunk(now = performance.now()): number | null {
    if (!this.waitingForFirstChunk || this.turnEndPerfMs === null) return null;
    const latencyMs = Math.round(now - this.turnEndPerfMs);
    this.lastFirstChunkLatencyMs = latencyMs;
    this.waitingForFirstChunk = false;
    this.turnEndPerfMs = null;

    if (this.enabled) {
      console.log(`[Maya Latency] First 24kHz TTS chunk played in ${latencyMs}ms`);
    }
    return latencyMs;
  }

  public logBargeInStop(source: "server_interrupted" | "local_speech", clearedChunks: number, now = performance.now()): void {
    this.bargeInStopCount += 1;
    this.waitingForFirstChunk = false;
    this.turnEndPerfMs = null;

    if (!this.enabled) return;
    console.warn(
      `[Maya Barge-In #${this.bargeInStopCount}] Stopped playback via ${source} at t=${now.toFixed(1)}ms | flushedChunks=${clearedChunks}`
    );
  }

  public getSnapshot(): VoiceTelemetrySnapshot {
    return {
      lastTurnEndMs: this.turnEndPerfMs,
      lastFirstChunkLatencyMs: this.lastFirstChunkLatencyMs,
      gatePassCount: this.gatePassCount,
      gateDropCount: this.gateDropCount,
      bargeInStopCount: this.bargeInStopCount,
    };
  }
}

// Singleton instance for app-wide telemetry
export const voiceTelemetry = new MayaVoiceTelemetry(true);