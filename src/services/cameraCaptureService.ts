/**
 * Camera capture for Maya's visual awareness.
 * Captures frames from the phone camera (front or rear) and converts them
 * to base64 JPEG for the Gemini Live vision turn.
 * Degrades gracefully on web without camera access.
 */

import { Capacitor } from "@capacitor/core";

export type CameraFacing = "user" | "environment";

export type CameraFrame = {
  base64: string;
  mimeType: string;
  width: number;
  height: number;
  timestamp: number;
};

export class CameraCaptureService {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private facing: CameraFacing = "user";
  private active = false;

  /** Whether camera hardware is available on this device. */
  get isAvailable(): boolean {
    return (
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices !== "undefined" &&
      typeof navigator.mediaDevices.getUserMedia === "function"
    );
  }

  /** Whether a camera stream is currently active. */
  get isActive(): boolean {
    return this.active;
  }

  /** Start the camera stream. Returns the facing mode actually in use. */
  async start(facing: CameraFacing = "user"): Promise<CameraFacing> {
    if (!this.isAvailable) {
      throw new Error("Camera API not available on this device.");
    }
    if (this.active) return this.facing;

    this.facing = facing;

    const constraints: MediaStreamConstraints = {
      audio: false,
      video: {
        facingMode: facing,
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.stream = stream;

      const video = document.createElement("video");
      video.srcObject = stream;
      video.setAttribute("playsinline", "true");
      video.style.display = "none";
      document.body.appendChild(video);
      await video.play();

      this.video = video;

      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      canvas.style.display = "none";
      document.body.appendChild(canvas);
      this.canvas = canvas;

      this.active = true;
      return this.facing;
    } catch (error) {
      console.error("Camera start failed:", error);
      throw error;
    }
  }

  /** Capture a single frame as base64 JPEG. */
  async captureFrame(): Promise<CameraFrame | null> {
    if (!this.active || !this.video || !this.canvas) return null;

    const video = this.video;
    const canvas = this.canvas;

    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;

    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
    const base64 = dataUrl.split(",")[1] ?? "";

    return {
      base64,
      mimeType: "image/jpeg",
      width: canvas.width,
      height: canvas.height,
      timestamp: Date.now(),
    };
  }

  /** Stop the camera stream and clean up. */
  stop(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.video) {
      this.video.pause();
      this.video.remove();
      this.video = null;
    }
    if (this.canvas) {
      this.canvas.remove();
      this.canvas = null;
    }
    this.active = false;
  }

  /** Toggle between front and rear camera. */
  async switchCamera(): Promise<CameraFacing> {
    const nextFacing = this.facing === "user" ? "environment" : "user";
    this.stop();
    return this.start(nextFacing);
  }

  /**
   * Continuously capture frames at an interval and call onFrame with each.
   * Returns a stop function.
   */
  startContinuousCapture(
    onFrame: (frame: CameraFrame) => void,
    intervalMs = 3000
  ): () => void {
    if (!this.active) {
      console.warn("Camera not active. Call start() first.");
      return () => {};
    }

    let running = true;
    const loop = async () => {
      if (!running) return;
      const frame = await this.captureFrame();
      if (frame && running) {
        onFrame(frame);
      }
      if (running) {
        setTimeout(loop, intervalMs);
      }
    };
    loop();

    return () => {
      running = false;
    };
  }
}

export const cameraCapture = new CameraCaptureService();
