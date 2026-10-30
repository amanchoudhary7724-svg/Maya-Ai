import { sendRealtimeInputToLiveSocket } from "./liveSocket";
import { acousticMoodService } from "./acousticMoodService";

let audioContext: AudioContext | null = null;
let mediaStream: MediaStream | null = null;
let processor: ScriptProcessorNode | null = null;

export async function startLivePCMStreaming() {
  // 1. अगर पुराना कोई कॉन्टेक्स्ट अटका है तो साफ़ करें
  if (audioContext && audioContext.state !== "closed") {
    await audioContext.close();
  }

  // 2. 16kHz पर माइक कैप्चर
  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      sampleRate: 16000,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  audioContext = new (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)({
    sampleRate: 16000,
  });

  const source = audioContext.createMediaStreamSource(mediaStream);

  // 100ms बफर (~4096 samples at 16kHz)
  processor = audioContext.createScriptProcessor(4096, 1, 1);

  processor.onaudioprocess = (e) => {
    const inputData = e.inputBuffer.getChannelData(0);

    // 1. Analyze acoustic properties in real time
    acousticMoodService.processAudioChunk(inputData, 16000);

    // 2. Existing PCM conversion & base64 encoding
    const pcm16 = new Int16Array(inputData.length);
    for (let i = 0; i < inputData.length; i++) {
      const s = Math.max(-1, Math.min(1, inputData[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
    }

    // Base64 एन्कोड करके सीधा WebSocket पर भेजें
    const uint8 = new Uint8Array(pcm16.buffer);
    let binary = "";
    for (let i = 0; i < uint8.byteLength; i++) {
      binary += String.fromCharCode(uint8[i]);
    }
    const base64Audio = btoa(binary);

    // Live Socket को बाइनरी चंक दें
    sendRealtimeInputToLiveSocket({
      realtimeInput: {
        mediaChunks: [
          { mimeType: "audio/pcm;rate=16000", data: base64Audio }
        ]
      }
    });
  };

  source.connect(processor);
  processor.connect(audioContext.destination);
  console.log("[Maya] Continuous Live PCM Stream Connected!");
}

export function stopLiveConversation() {
  if (processor) {
    processor.disconnect();
    processor = null;
  }
  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
}
