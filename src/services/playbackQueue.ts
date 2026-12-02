export interface StoppableAudioNode {
  stop: () => void;
  disconnect: () => void;
}

export class PlaybackQueueFlusher {
  private activeNodes = new Set<StoppableAudioNode>();
  private nextPlayTimeSec = 0;

  public enqueue(node: StoppableAudioNode, startSec: number, durationSec: number): void {
    this.activeNodes.add(node);
    this.nextPlayTimeSec = startSec + durationSec;
  }

  public get activeCount(): number {
    return this.activeNodes.size;
  }

  public getNextPlayTime(): number {
    return this.nextPlayTimeSec;
  }

  public flush(currentTimeSec: number): number {
    let flushed = 0;
    for (const node of this.activeNodes) {
      node.stop();
      node.disconnect();
      flushed += 1;
    }
    this.activeNodes.clear();
    this.nextPlayTimeSec = currentTimeSec;
    return flushed;
  }
}