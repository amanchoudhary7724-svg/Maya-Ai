/**
 * Vision service: sends captured camera frames to Gemini Live for visual
 * understanding and returns Maya's spoken response (text + audio).
 * Uses the existing Live socket when available; otherwise falls back to
 * the HTTP chat path with image content.
 */

import { liveConversation } from "./liveConversationService";
import { getGeminiApiKey } from "./geminiService";
import { DEFAULT_GEMINI_MODEL } from "./aiProviderService";
import { getMoodCue } from "./moodService";
import { getSystemPrompt } from "./relationshipService";
import { arrayBufferToBase64 } from "../utils/audioUtils";
import { cameraCapture, type CameraFrame } from "./cameraCaptureService";
import { GoogleGenAI } from "@google/genai";

export interface VisionTurnResult {
  speakText: string;
  audio?: ArrayBuffer;
  success: boolean;
}

interface ImagePart {
  inlineData: {
    data: string;
    mimeType: string;
  };
}

interface TextPart {
  text: string;
}

interface UserTurn {
  role: "user";
  parts: Array<TextPart | ImagePart>;
}

export class VisionService {
  private processing = false;
  private watchStop: (() => void) | null = null;
  private watchFrameCount = 0;

  /** Whether a vision turn is currently in flight. */
  get isProcessing(): boolean {
    return this.processing;
  }

  /** Whether Maya is continuously watching the camera. */
  get isWatching(): boolean {
    return this.watchStop !== null;
  }

  /**
   * Send a camera frame to Maya for visual understanding.
   * Tries the Live socket first; falls back to HTTP chat with image.
   */
  async analyzeFrame(
    frame: CameraFrame,
    options: {
      mood?: string;
      intensity?: number;
      facing?: string;
      userPrompt?: string;
      recentContext?: string;
    }
  ): Promise<VisionTurnResult> {
    if (this.processing) {
      return { speakText: "", success: false };
    }

    this.processing = true;

    try {
      const mood = options.mood ?? "NEUTRAL";
      const intensity = options.intensity ?? 0.5;
      const facing = options.facing ?? "user";
      const userPrompt = options.userPrompt ?? "What am I doing?";
      const recentContext = options.recentContext ?? "";

      // Build the vision prompt with all template variables filled
      const visionPrompt = this.buildVisionPrompt({
        mood,
        intensity,
        facing,
        userPrompt,
        recentContext,
      });

      // Try Live socket first (native audio + vision)
      if (liveConversation.ready) {
        const result = await this.sendToLiveSocket(frame, visionPrompt);
        if (result.success) return result;
      }

      // Fallback: HTTP chat with image via Gemini
      const apiKey = getGeminiApiKey();
      if (apiKey) {
        const result = await this.sendToHttpChat(frame, visionPrompt, apiKey);
        if (result.success) return result;
      }

      return {
        speakText: "Camera dekh nahi pa rahi. Thoda lighting adjust karke try karo.",
        success: false,
      };
    } catch (error) {
      console.error("Vision turn failed:", error);
      return {
        speakText: "Arre, camera frame process karne mein dikkat aayi. Dobara try karo.",
        success: false,
      };
    } finally {
      this.processing = false;
    }
  }

  private buildVisionPrompt(options: {
    mood: string;
    intensity: number;
    facing: string;
    userPrompt: string;
    recentContext: string;
  }): string {
    const intensityLabel = options.intensity > 0.7 ? "high" : options.intensity > 0.4 ? "medium" : "low";
    return `
[CAMERA_VISION_TURN]
Active Mood: ${options.mood} (${intensityLabel} intensity)
Camera Facing: ${options.facing} (user = front camera, environment = rear camera)
User Spoken/Typed Request: "${options.userPrompt}"
Recent Context: "${options.recentContext}"

Look at the attached photo and reply in 1-2 short, natural Hinglish sentences as Maya in the ${options.mood} tone.

IMPORTANT: Also look at the user's face expression if visible. Notice:
- Smiling/laughing → they seem happy, match with warmth
- Frowning/tired eyes → they seem stressed or tired, speak softly and caring
- Neutral/blank → normal conversation tone
- Excited/wide eyes → match their energy

Directly answer what the user is doing or what is in front of the camera so it is ready for TTS playback. Never say "In this image" or "The frame shows".
`.trim();
  }

  /**
   * Send frame + text to the Live socket as a multimodal turn.
   * Gemini Live supports image input via sendClientContent with inlineData.
   */
  private async sendToLiveSocket(
    frame: CameraFrame,
    visionPrompt: string
  ): Promise<VisionTurnResult> {
    const session = liveConversation.session;
    if (!session) return { speakText: "", success: false };

    return new Promise<VisionTurnResult>((resolve) => {
      let resolved = false;
      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          resolve({ speakText: "", success: false });
        }
      }, 8000);

      const imagePart: ImagePart = {
        inlineData: {
          data: frame.base64,
          mimeType: frame.mimeType,
        },
      };

      const textPart: TextPart = { text: visionPrompt };

      const userTurn: UserTurn = {
        role: "user",
        parts: [imagePart, textPart],
      };

      try {
        session.sendClientContent({
          turns: [userTurn],
          turnComplete: true,
        });

        // The Live socket will stream audio back through the existing
        // receive() handler. We resolve success here; audio plays
        // through the shared player automatically.
        resolved = true;
        clearTimeout(timer);
        resolve({ speakText: visionPrompt, success: true });
      } catch (error) {
        console.error("Live socket vision send failed:", error);
        resolved = true;
        clearTimeout(timer);
        resolve({ speakText: "", success: false });
      }
    });
  }

  /**
   * Fallback: send frame + text to Gemini via HTTP chat (generateContent).
   * Returns text only; caller can use getMayaAudio for TTS if needed.
   */
  private async sendToHttpChat(
    frame: CameraFrame,
    visionPrompt: string,
    apiKey: string
  ): Promise<VisionTurnResult> {
    try {
      const ai = new GoogleGenAI({ apiKey });

      const response = await ai.models.generateContent({
        model: DEFAULT_GEMINI_MODEL,
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  data: frame.base64,
                  mimeType: frame.mimeType,
                },
              },
              { text: visionPrompt },
            ],
          },
        ],
        config: {
          temperature: 0.7,
          maxOutputTokens: 100,
        },
      });

      const text = response.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      if (text.trim()) {
        return { speakText: text.trim(), success: true };
      }

      return { speakText: "", success: false };
    } catch (error) {
      console.error("HTTP vision chat failed:", error);
      return { speakText: "", success: false };
    }
  }

  /**
   * Start continuous watching: capture frames periodically and let Maya
   * comment on what she sees. Calls onSpeak whenever Maya has something
   * to say. Returns a stop function.
   */
  startWatching(
    onSpeak: (text: string) => void,
    options: {
      mood?: string;
      intensity?: number;
      facing?: string;
      intervalMs?: number;
    } = {}
  ): () => void {
    if (this.watchStop) return this.watchStop;

    const mood = options.mood ?? "NEUTRAL";
    const intensity = options.intensity ?? 0.5;
    const facing = options.facing ?? "user";
    const intervalMs = options.intervalMs ?? 6000; // one frame every 6 seconds

    this.watchFrameCount = 0;

    this.watchStop = cameraCapture.startContinuousCapture(async (frame) => {
      this.watchFrameCount += 1;

      // Only analyze every frame but only speak every 3rd frame to avoid spam
      const shouldSpeak = this.watchFrameCount % 3 === 0;

      const result = await this.analyzeFrame(frame, {
        mood,
        intensity,
        facing,
        userPrompt: shouldSpeak
          ? "What am I doing right now? Describe briefly in 1-2 short Hinglish sentences."
          : "Just observe silently. Do not speak unless something important changed.",
        recentContext: "",
      });

      if (shouldSpeak && result.success && result.speakText) {
        onSpeak(result.speakText);
      }
    }, intervalMs);

    return () => {
      this.stopWatching();
    };
  }

  /** Stop continuous watching. */
  stopWatching(): void {
    if (this.watchStop) {
      this.watchStop();
      this.watchStop = null;
      this.watchFrameCount = 0;
    }
  }
}

export const visionService = new VisionService();
