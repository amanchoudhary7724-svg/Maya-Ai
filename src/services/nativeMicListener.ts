import { registerPlugin } from '@capacitor/core';
import {
  connectLiveSocket,
  sendRealtimeInputToLiveSocket,
  signalTurnComplete,
} from './liveSocket';
import { liveConversation } from './liveConversationService';

interface MayaNativeMicPluginInterface {
  startListening(): Promise<{ status: string }>;
  deactivateTurn(): Promise<{ status: string }>;
  addListener(eventName: 'onWakeWord', listenerFunc: (data: { keyword: string }) => void): Promise<any>;
  addListener(eventName: 'onAudioFrame', listenerFunc: (frame: { data: string }) => void): Promise<any>;
  addListener(eventName: 'onTurnComplete', listenerFunc: (data: { reason: string }) => void): Promise<any>;
}

const MayaNativeMic = ((globalThis as any).__mayaNativeMicPlugin ??=
  registerPlugin<MayaNativeMicPluginInterface>('MayaNativeMic'));

let isInitialized = false;

/** Small in-memory backpressure buffer for frames while the socket reconnects. */
const frameBuffer: string[] = [];
const MAX_BUFFERED_FRAMES = 400; // ~400 * 32ms ~= 12s of audio

let isSocketReady = false;
let drainScheduled = false;

/** Flush any buffered frames once the socket is healthy again. */
function drainBuffer(): void {
  if (drainScheduled || frameBuffer.length === 0 || !isSocketReady) return;
  drainScheduled = true;

  const batch = frameBuffer.splice(0, frameBuffer.length);
  batch.forEach((data) => {
    sendRealtimeInputToLiveSocket({
      realtimeInput: {
        mediaChunks: [{ mimeType: 'audio/pcm;rate=16000', data }],
      },
    });
  });

  drainScheduled = false;
  if (frameBuffer.length > 0 && isSocketReady) {
    // More frames arrived while draining; schedule another microtask flush.
    queueMicrotask(drainBuffer);
  }
}

export async function initWakeWordAndVADEngine() {
  if (isInitialized) return;
  isInitialized = true;

  console.log('[Maya] Initializing Wake-Word & Native Silence VAD Engine...');

  // Track socket readiness so we can pause/buffer instead of crashing.
  isSocketReady = liveConversation.session != null;

  // 1. Wake word detected -> open warm live socket.
  await MayaNativeMic.addListener('onWakeWord', async (data: { keyword: string }) => {
    console.log(`[Maya] Wake keyword "${data?.keyword || 'Hey Maya'}" detected by native Porcupine.`);
    try {
      await connectLiveSocket();
      isSocketReady = liveConversation.session != null;
      if (isSocketReady) drainBuffer();
    } catch (err) {
      console.warn('[Maya] connectLiveSocket on wake-word failed:', err);
    }
  });

  // 2. Stream audio to Gemini Live safely. If the socket drops, buffer frames
  // (bounded) so capture keeps running and nothing is lost during reconnect.
  await MayaNativeMic.addListener('onAudioFrame', (frame: { data: string }) => {
    if (!frame?.data) return;

    if (isSocketReady && liveConversation.session) {
      sendRealtimeInputToLiveSocket({
        realtimeInput: {
          mediaChunks: [{ mimeType: 'audio/pcm;rate=16000', data: frame.data }],
        },
      });
      drainBuffer(); // flush anything buffered during a previous drop
    } else {
      // Socket not ready: buffer (bounded) so the native capture loop keeps
      // flowing and we don't drop audio during brief reconnects.
      if (frameBuffer.length >= MAX_BUFFERED_FRAMES) {
        frameBuffer.shift(); // drop oldest to bound memory
      }
      frameBuffer.push(frame.data);
    }
  });

  // 3. Native VAD detected 1.5s silence -> signal turn completion.
  await MayaNativeMic.addListener('onTurnComplete', async () => {
    console.log('[Maya] Native silence detected (1.5s). Signaling turn completion to Gemini Live...');
    signalTurnComplete();
  });

  // Start the native continuous audio background service.
  try {
    await MayaNativeMic.startListening();
  } catch (err) {
    console.warn('[Maya] MayaNativeMic.startListening warning:', err);
  }
}

export { isSocketReady, frameBuffer };
