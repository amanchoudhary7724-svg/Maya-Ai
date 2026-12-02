/**
 * Application-level flow control for Live API sessions.
 *
 * The Google GenAI SDK doesn't expose WebSocket.bufferedAmount, so we track
 * pending bytes ourselves and apply backpressure when the estimated pending
 * queue exceeds a threshold. This prevents mic chunks from piling up and
 * causing latency spikes on slow networks.
 */

export interface FlowControlConfig {
  /** Max estimated pending bytes before apply backpressure (default 256 KiB). */
  maxPendingBytes: number;
  /** Rough bytes per 100ms mic chunk at 16kHz mono Int16 (3200 bytes). */
  chunkSizeBytes: number;
}

export const DEFAULT_FLOW_CONFIG: FlowControlConfig = {
  maxPendingBytes: 128 * 1024, // 128 KiB (less buffering)
  chunkSizeBytes: 1600, // 50ms @ 16kHz mono Int16 (smaller chunks = more responsive)
};

/**
 * Simple token-bucket style flow controller.
 * Tracks estimated pending bytes; call `acquire()` before each send.
 * Returns `true` if send should proceed, `false` if caller should wait/drop.
 */
export class FlowController {
  private pending = 0;
  private lastDrainMs = 0;
  private readonly maxPending: number;
  private readonly chunkBytes: number;
  private readonly drainRateBytesPerMs: number;

  constructor(config: Partial<FlowControlConfig> = {}) {
    this.maxPending = config.maxPendingBytes ?? DEFAULT_FLOW_CONFIG.maxPendingBytes;
    this.chunkBytes = config.chunkSizeBytes ?? DEFAULT_FLOW_CONFIG.chunkSizeBytes;
    // Assume ~10 Mbps effective uplink for drain estimation
    this.drainRateBytesPerMs = 10_000_000 / 8 / 1000; // ~1250 bytes/ms
  }

  /** Call before sending a chunk. Returns true if send should proceed. */
  acquire(chunkBytes = this.chunkBytes): boolean {
    const now = performance.now();
    // Estimate how much has drained since last check
    if (this.lastDrainMs > 0) {
      const elapsed = now - this.lastDrainMs;
      const drained = elapsed * this.drainRateBytesPerMs;
      this.pending = Math.max(0, this.pending - drained);
    }
    this.lastDrainMs = now;

    if (this.pending + chunkBytes > this.maxPending) {
      return false; // Backpressure: drop or wait
    }

    this.pending += chunkBytes;
    return true;
  }

  /** Call when server acknowledges (e.g., on turnComplete or ack). */
  acknowledge(bytes: number): void {
    this.pending = Math.max(0, this.pending - bytes);
  }

  /** Reset on new turn / reconnect. */
  reset(): void {
    this.pending = 0;
    this.lastDrainMs = 0;
  }

  /** Current estimated pending bytes. */
  getPending(): number {
    return this.pending;
  }

  /** Whether we're currently under backpressure. */
  isBackpressured(): boolean {
    return this.pending >= this.maxPending;
  }
}

/**
 * Wrapper around Live Session that applies flow control to sendRealtimeInput.
 * Usage:
 *   const controlled = new ControlledSession(session, flowController);
 *   controlled.sendMicChunk(pcm);
 */
export class ControlledSession {
  private session: {
    sendRealtimeInput: (payload: unknown) => void;
    sendClientContent: (payload: unknown) => void;
  };
  private flow: FlowController;

  constructor(
    session: {
      sendRealtimeInput: (payload: unknown) => void;
      sendClientContent: (payload: unknown) => void;
    },
    flow?: FlowController
  ) {
    this.session = session;
    this.flow = flow ?? new FlowController();
  }

  /** Sends mic chunk if flow control allows; returns false if dropped. */
  sendMicChunk(base64Pcm: string): boolean {
    if (!this.flow.acquire()) return false;
    this.session.sendRealtimeInput({
      audio: { data: base64Pcm, mimeType: "audio/pcm;rate=16000" },
    });
    return true;
  }

  /** Pass through other session methods. */
  sendClientContent(payload: unknown): void {
    this.session.sendClientContent(payload);
  }

  sendRealtimeInput(payload: unknown): void {
    this.session.sendRealtimeInput(payload);
  }

  getFlowController(): FlowController {
    return this.flow;
  }
}

// Singleton for the app
export const flowController = new FlowController();
export const controlledSession = new ControlledSession(
  {
    sendRealtimeInput: () => {},
    sendClientContent: () => {},
  }, // placeholder, set real session later
  flowController
);