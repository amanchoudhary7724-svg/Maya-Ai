export class JitterBufferEstimator {
  private lastArrivalMs: number | null = null;
  private gapsMs: number[] = [];
  private bufferMs = 80;  // lower default
  private readonly minMs = 20;  // lower minimum
  private readonly maxMs = 200;

  public onChunk(arrivalMs: number): number {
    if (this.lastArrivalMs !== null) {
      const gap = Math.max(0, arrivalMs - this.lastArrivalMs);
      if (this.gapsMs.length < 3) {
        this.gapsMs.push(gap);
        if (this.gapsMs.length === 3) {
          this.bufferMs = this.computeBuffer(this.gapsMs);
        }
      }
    }
    this.lastArrivalMs = arrivalMs;
    return this.bufferMs;
  }

  public getBufferMs(): number {
    return this.bufferMs;
  }

  private computeBuffer(gaps: number[]): number {
    const sorted = [...gaps].sort((a, b) => a - b);
    const p95 = sorted[sorted.length - 1];
    return Math.round(Math.min(this.maxMs, Math.max(this.minMs, p95 + 20)));
  }
}