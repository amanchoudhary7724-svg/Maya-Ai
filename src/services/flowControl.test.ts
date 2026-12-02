import { describe, expect, it, vi } from "vitest";
import { FlowController, ControlledSession } from "./flowControl";

describe("FlowController", () => {
  it("allows sends under threshold and backpressures over", () => {
    const fc = new FlowController({ maxPendingBytes: 10000, chunkSizeBytes: 1000 });
    // Disable time-based drain for synchronous test
    (fc as any).drainRateBytesPerMs = 0;
    expect(fc.acquire()).toBe(true);
    expect(fc.acquire()).toBe(true);
    // Fill up
    for (let i = 0; i < 10; i++) fc.acquire(1000);
    expect(fc.isBackpressured()).toBe(true);
    expect(fc.acquire()).toBe(false);
  });

  it("drains via acknowledge", () => {
    const fc = new FlowController({
      maxPendingBytes: 10000,
      chunkSizeBytes: 1000,
    });
    (fc as any).drainRateBytesPerMs = 0;
    fc.acquire(5000);
    expect(fc.getPending()).toBe(5000);
    fc.acknowledge(3000);
    expect(fc.getPending()).toBe(2000);
  });

  it("resets pending to zero", () => {
    const fc = new FlowController();
    (fc as any).drainRateBytesPerMs = 0;
    fc.acquire(5000);
    fc.reset();
    expect(fc.getPending()).toBe(0);
    expect(fc.isBackpressured()).toBe(false);
  });
});

describe("ControlledSession", () => {
  it("sends mic chunk when flow allows and drops when backpressured", () => {
    const mockSession = {
      sendRealtimeInput: vi.fn(),
      sendClientContent: vi.fn(),
    };
    // Use very low drain rate so time-based drain doesn't interfere in sync test
    const flow = new FlowController({
      maxPendingBytes: 1000,
      chunkSizeBytes: 500,
    });
    // Override drain rate for test (effectively disable time-based drain)
    (flow as any).drainRateBytesPerMs = 0;
    const controlled = new ControlledSession(mockSession, flow);

    // First chunk succeeds
    expect(controlled.sendMicChunk("AAAA")).toBe(true);
    expect(mockSession.sendRealtimeInput).toHaveBeenCalledTimes(1);

    // Fill buffer: 3 more chunks = 3 * 500 = 1500, total 2000 > 1000
    for (let i = 0; i < 3; i++) controlled.sendMicChunk("BBBB");
    expect(flow.isBackpressured()).toBe(true);

    // Next chunk dropped
    expect(controlled.sendMicChunk("CCCC")).toBe(false);
    expect(mockSession.sendRealtimeInput).toHaveBeenCalledTimes(2); // only first + one more
  });

  it("passes through sendClientContent", () => {
    const mockSession = { sendRealtimeInput: vi.fn(), sendClientContent: vi.fn() };
    const controlled = new ControlledSession(mockSession);
    controlled.sendClientContent({ test: true });
    expect(mockSession.sendClientContent).toHaveBeenCalledWith({ test: true });
  });
});