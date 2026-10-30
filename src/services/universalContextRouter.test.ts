import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  isNativeAndroid: vi.fn(() => true),
  getForegroundAppContext: vi.fn(),
  fastYouTubeAction: vi.fn(),
  youTubeNextVideo: vi.fn(),
  youTubeSkipAd: vi.fn(),
  youTubePlayPause: vi.fn(),
  typeInCurrentScreen: vi.fn(),
  clickInCurrentScreen: vi.fn(),
  getCallState: vi.fn(),
  toggleSpeakerphone: vi.fn(),
  endCall: vi.fn(),
}));

vi.mock("./nativeBridge", () => native);

import {
  armHotFollowUpWindow,
  clearHotFollowUpWindow,
  handleFollowUpCommand,
  isHotFollowUpWindowActive,
} from "./universalContextRouter";

const ok = { success: true, message: "" };

function foreground(packageName: string) {
  native.getForegroundAppContext.mockResolvedValue({
    packageName,
    activityName: "MainActivity",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  clearHotFollowUpWindow();
  native.isNativeAndroid.mockReturnValue(true);
  foreground("com.google.android.youtube");
  native.fastYouTubeAction.mockResolvedValue(ok);
  native.youTubeNextVideo.mockResolvedValue(ok);
  native.youTubeSkipAd.mockResolvedValue(ok);
  native.youTubePlayPause.mockResolvedValue(ok);
  native.typeInCurrentScreen.mockResolvedValue({ success: true });
  native.clickInCurrentScreen.mockResolvedValue({ success: true });
  native.getCallState.mockResolvedValue({
    success: true,
    speakerphoneOn: false,
    activeCall: true,
  });
  native.toggleSpeakerphone.mockResolvedValue(ok);
  native.endCall.mockResolvedValue(ok);
});

describe("handleFollowUpCommand", () => {
  it("runs a YouTube search without an LLM round-trip", async () => {
    const result = await handleFollowUpCommand("search lofi songs");

    expect(native.fastYouTubeAction).toHaveBeenCalledWith(
      "SEARCH_PLAY",
      "lofi songs"
    );
    expect(result.handled).toBe(true);
  });

  it("maps next/skip voice commands to YouTube controls", async () => {
    await handleFollowUpCommand("next video");
    expect(native.youTubeNextVideo).toHaveBeenCalled();

    await handleFollowUpCommand("skip ad");
    expect(native.youTubeSkipAd).toHaveBeenCalled();
  });

  it("types dictated text into an active WhatsApp chat", async () => {
    foreground("com.whatsapp");

    const result = await handleFollowUpCommand("likho I am coming");

    expect(native.typeInCurrentScreen).toHaveBeenCalledWith("I am coming");
    expect(result.handled).toBe(true);
  });

  it("taps the send button on a short send command", async () => {
    foreground("com.whatsapp");

    const result = await handleFollowUpCommand("भेज दो");

    expect(native.clickInCurrentScreen).toHaveBeenCalledWith(
      expect.arrayContaining(["send"])
    );
    expect(result.handled).toBe(true);
  });

  it("toggles the speakerphone in the dialer", async () => {
    foreground("com.google.android.dialer");

    const result = await handleFollowUpCommand("speaker off");

    expect(native.toggleSpeakerphone).toHaveBeenCalledWith(false);
    expect(result.handled).toBe(true);
  });

  it("falls through for a normal question", async () => {
    const result = await handleFollowUpCommand("what is the weather");

    expect(result.handled).toBe(false);
    expect(native.fastYouTubeAction).not.toHaveBeenCalled();
  });

  it("does nothing outside Android", async () => {
    native.isNativeAndroid.mockReturnValue(false);

    const result = await handleFollowUpCommand("search lofi songs");

    expect(result.handled).toBe(false);
    expect(native.getForegroundAppContext).not.toHaveBeenCalled();
  });
});

describe("hot follow-up window", () => {
  it("expires after 8 seconds", () => {
    vi.useFakeTimers();
    try {
      armHotFollowUpWindow();
      expect(isHotFollowUpWindowActive()).toBe(true);

      vi.advanceTimersByTime(8001);
      expect(isHotFollowUpWindowActive()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
