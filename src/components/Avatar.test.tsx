import { render } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Avatar from "./Avatar";

const play = vi.fn(() => Promise.resolve());
const pause = vi.fn();

beforeAll(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause);
});

afterAll(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.clearAllMocks();
});

const video = (container: HTMLElement, role: "idle" | "talking") =>
  container.querySelector<HTMLVideoElement>(`[data-role="${role}"]`)!;

describe("Avatar", () => {
  it("shows the idle loop and keeps the talking loop hidden while silent", () => {
    const { container } = render(<Avatar isSpeaking={false} />);
    const idle = video(container, "idle");
    const talking = video(container, "talking");

    expect(idle).not.toBeNull();
    expect(talking).not.toBeNull();
    expect(idle.className).toContain("opacity-100");
    expect(talking.className).toContain("opacity-0");
    expect(idle.muted).toBe(true);
    expect(talking.muted).toBe(true);
    expect(idle.getAttribute("playsinline")).not.toBeNull();
    expect(talking.getAttribute("webkit-playsinline")).toBe("true");
    expect(play).toHaveBeenCalled();
  });

  it("restarts and plays the talking loop when speech starts", () => {
    const { container, rerender } = render(<Avatar isSpeaking={false} />);
    const idle = video(container, "idle");
    const talking = video(container, "talking");
    talking.currentTime = 2.4;

    rerender(<Avatar isSpeaking />);

    expect(talking.currentTime).toBe(0);
    expect(talking.className).toContain("opacity-100");
    expect(idle.className).toContain("opacity-0");
    expect(play).toHaveBeenCalled();
    expect(pause).toHaveBeenCalled();
  });

  it("cross-fades back to idle and rewinds the talking loop when speech ends", () => {
    const { container, rerender } = render(<Avatar isSpeaking />);
    const talking = video(container, "talking");
    talking.currentTime = 1.5;

    rerender(<Avatar isSpeaking={false} />);

    expect(talking.currentTime).toBe(0);
    expect(talking.className).toContain("opacity-0");
    expect(video(container, "idle").className).toContain("opacity-100");
    expect(play).toHaveBeenCalled();
  });
});
