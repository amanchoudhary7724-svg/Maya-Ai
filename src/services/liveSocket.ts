import { liveConversation } from "./liveConversationService";

export interface MediaChunk {
  mimeType: string;
  data: string;
}

export interface RealtimeInputPayload {
  realtimeInput?: {
    mediaChunks?: MediaChunk[];
  };
}

/**
 * Sends a real-time binary audio chunk (Base64 encoded) directly to the Gemini Live WebSocket session.
 */
export function sendRealtimeInputToLiveSocket(payload: RealtimeInputPayload): void {
  const chunks = payload.realtimeInput?.mediaChunks;
  if (!chunks || chunks.length === 0) return;

  for (const chunk of chunks) {
    if (chunk.data && liveConversation.session) {
      try {
        liveConversation.session.sendRealtimeInput({
          audio: {
            data: chunk.data,
            mimeType: chunk.mimeType || "audio/pcm;rate=16000",
          },
        });
      } catch (error) {
        console.warn("[Maya] sendRealtimeInputToLiveSocket failed:", error);
      }
    }
  }
}

/**
 * Connects / prepares the Gemini Live socket session.
 */
export async function connectLiveSocket(): Promise<void> {
  try {
    if (!liveConversation.ready) {
      await liveConversation.prepare("Kore");
    }
  } catch (error) {
    console.warn("[Maya] connectLiveSocket failed:", error);
  }
}

/**
 * Signals turn completion (`turnComplete: true`) to the Gemini Live session.
 */
export function signalTurnComplete(): void {
  if (liveConversation.session) {
    try {
      liveConversation.session.sendClientContent({
        turns: [],
        turnComplete: true,
      });
    } catch (error) {
      console.warn("[Maya] signalTurnComplete failed:", error);
    }
  }
}
