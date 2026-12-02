/**
 * Persistent Gemini Live socket: text or raw mic PCM in, streamed PCM out.
 *
 * The HTTP path costs two round-trips per turn — one for the reply, one for the
 * TTS — and pays both again on the next turn. This keeps one WebSocket open
 * from page load instead. Text turns are a single `sendClientContent`; voice
 * turns stream 16 kHz mic frames with `sendRealtimeInput` and let the server's
 * VAD decide when the user stopped talking. Either way the model's own audio
 * goes straight into the shared 24 kHz scheduler: no TTS request, no per-turn
 * connection setup.
 *
 * Phone actions run through a Live function call (`run_phone_action`) so spoken
 * commands still execute while the mic is streaming.
 */
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionCall,
  type FunctionResponse,
  type LiveServerContent,
  type LiveServerMessage,
  type Session,
} from "@google/genai";
import { audioStreamPlayer } from "./audioService";
import { DEFAULT_GEMINI_MODEL } from "./aiProviderService";
import { arrayBufferToBase64, decodePcmAudio } from "../utils/audioUtils";
import { getSystemPrompt, getCurrentMode } from "./relationshipService";
import { getGeminiApiKey } from "./geminiService";
import { getMoodCue } from "./moodService";
import { voiceTelemetry } from "./voiceTelemetry";
import {
  executeAndroidAction,
  type AssistantAction,
  type AssistantIntentType,
} from "./androidBridge";
import { runAgentLoop } from "./agentLoopService";
import { executeAdvancedMutationCall } from "./geminiService";

/** Conversational speed settings for voice turns. */
export const FAST_VOICE_CONFIG = {
  model: DEFAULT_GEMINI_MODEL,
  generationConfig: {
    temperature: 0.7,
    maxOutputTokens: 100, // Keep turns concise, expressive and punchy for live voice
  },
  systemInstruction: {
    parts: [
      {
        text: "You are Maya — a real, expressive, sharp, and emotionally alive companion. Answer in 1-2 natural, warm, and witty Hinglish sentences. Use natural fillers ('Arey!', 'Haan suno na...', 'Arre waah!', 'Hmm...') and express genuine emotion. Never use flat or robotic phrases like 'Haan ji boliye'. When internal tags like '[MOOD ADAPTER: TIRED|STRESSED|EXCITED|CASUAL]' appear, NEVER read the tag aloud. Instantly adapt your tone and voice texture: TIRED -> soft, warm, caring at late night; STRESSED -> grounded, empathetic, reassuring; EXCITED -> high-energy, enthusiastic, playful; CASUAL -> crisp, smart, witty.",
      },
    ],
  },
};

/**
 * Live-capable models, tried in order. `gemini-2.5-flash` is a REST model and
 * cannot open a Live socket, so the socket uses the Live equivalents.
 */
const LIVE_MODELS = [
  "gemini-3.8-live",
  "models/gemini-3.8-live",
  "gemini-3.1-flash-live-preview",
  "models/gemini-3.1-flash-live-preview",
];

/**
 * No audio this long after a turn starts means the socket is unusable now.
 * Generous on purpose: giving up costs a chat request *and* a TTS request, so
 * abandoning a socket that is merely slow is always the slower option.
 */
const FIRST_AUDIO_TIMEOUT_MS = 4000;
/** Hard stop if the server never sends `turnComplete` after speaking. */
const TURN_TIMEOUT_MS = 15000;
/** Back off after every model rejects the socket, instead of retrying per turn. */
const RETRY_AFTER_MS = 10_000; // 10 seconds; long backoff only for persistent 403
/** A failed handshake never rejects in the SDK, so stop waiting for it. */
const CONNECT_TIMEOUT_MS = 4000;

// Command-shaped text keeps the JSON-capable HTTP path. Broad on purpose: a
// chat line sent to the action path still answers, a command sent here cannot.
const ACTION_INTENT =
  /\b(call|dial|whatsapp|message|send|bhej|open|khol|launch|play|chala|search|dhoond|torch|flashlight|volume|navigate|directions|map|youtube|subscribe|screenshot|notification|reminder|alarm|pause|skip|band|website|sito|webpage|banaye|banao|portfolio|gym|ecommerce|e-commerce)\b/i;

/** True when a turn is safe to run on the audio-only Live socket. */
export function liveCanHandle(text: string): boolean {
  return !ACTION_INTENT.test(text);
}

export interface LiveTurnHandlers {
  /** First audio of this turn, before the first sample. */
  onStart?: () => void;
  /** Spoken text so far, from the server's output transcription. */
  onText?: (text: string) => void;
}

export interface LiveMicHandlers {
  /** User speech so far, from the server's input transcription. */
  onInput?: (text: string) => void;
  /** Model audio for this voice turn is about to play. */
  onStart?: () => void;
  /** Model speech so far, from the server's output transcription. */
  onText?: (text: string) => void;
  /** The voice turn finished; `text` is the final model transcription. */
  onDone?: (text: string) => void;
  /** The socket died or closed; capture should stop. */
  onClosed?: () => void;
  /** Client-side silence detected; force turn end. */
  onSilence?: () => void;
}

interface PendingTurn {
  handlers: LiveTurnHandlers;
  resolve: (spoke: boolean) => void;
  transcript: string;
  timer: ReturnType<typeof setTimeout>;
  started: boolean;
}

interface MicTurn {
  transcript: string;
  started: boolean;
}

/**
 * Flat schema on purpose: nested objects and arrays are the least reliable part
 * of Live function calling, so the model sends extra fields as a JSON string.
 */
const PHONE_ACTION_TOOL = {
  name: "run_phone_action",
  description:
    "Run an action on the user's Android phone: call, WhatsApp, open an app, torch, volume, maps, YouTube, screen taps, or build a website.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      type: {
        type: Type.STRING,
        description:
          "Action type: CALL, WHATSAPP, LAUNCH_APP, TORCH, VOLUME, NAVIGATE, OPEN_URL, SEARCH, YOUTUBE_SEARCH_PLAY, DEV_AGENT_BUILD_WEBSITE.",
      },
      target: {
        type: Type.STRING,
        description: "Contact, app name, number, query or place the action needs.",
      },
      payloadJson: {
        type: Type.STRING,
        description:
          'Extra fields as a JSON object string, e.g. {"contactName":"Rahul","message":"hi"}.',
      },
    },
    required: ["type"],
  },
};

/**
 * Multi-step fallback: `run_phone_action` is one atomic action, so a goal like
 * "send hi to Rahul on WhatsApp" needs a small planning loop instead.
 */
const DEVICE_TASK_TOOL = {
  name: "execute_device_task",
  description:
    "Run an autonomous multi-step automation task on the phone when direct single actions cannot finish it (e.g. 'send hi to Rahul on WhatsApp', 'search and order on Zomato', 'change display settings', 'like the first video on the screen'). Provide the task or goal in plain words.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      task: {
        type: Type.STRING,
        description: "The complete natural language description of the goal to execute on device.",
      },
      goal: {
        type: Type.STRING,
        description: "Alias for task: what should be accomplished.",
      },
    },
    required: ["task"],
  },
};

/**
 * Advanced self-modification tool for the Live socket: lets Maya modify her
 * own code, create skills, rollback, and self-heal during voice turns.
 */
const ADVANCED_SELF_MODIFY_TOOL = {
  name: "advanced_self_modify",
  description:
    "Modify Maya's own source code, create new skills, apply/remove skills, rollback changes, or self-heal failing code. Use this when the user asks Maya to change her own code, add a new capability/skill, fix a bug, or upgrade herself.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      mutationType: {
        type: Type.STRING,
        enum: [
          "CODE_MODIFY",
          "CREATE_SKILL",
          "APPLY_SKILL",
          "REMOVE_SKILL",
          "ROLLBACK",
          "SELF_HEAL",
          "THEME",
          "PERSONALITY",
          "PROMPT",
          "ADD_MACRO",
          "RESET",
        ],
        description: "Type of advanced mutation to perform",
      },
      parameters: {
        type: Type.OBJECT,
        description: "Key-value pairs corresponding to the mutation",
        properties: {
          filePath: { type: Type.STRING, description: "Source file path to modify" },
          newContent: { type: Type.STRING, description: "New full file content for CODE_MODIFY" },
          description: { type: Type.STRING, description: "Human-readable description of the change" },
          id: { type: Type.STRING, description: "Skill ID" },
          name: { type: Type.STRING, description: "Skill name" },
          matchPattern: { type: Type.STRING, description: "Regex pattern string the skill matches" },
          code: { type: Type.STRING, description: "Full skill source code (TypeScript)" },
          source: { type: Type.STRING, enum: ["maya", "user"], description: "Who created the skill" },
          skillId: { type: Type.STRING, description: "ID of the skill to apply/remove" },
          active: { type: Type.BOOLEAN, description: "Whether to activate or deactivate the skill" },
          changeId: { type: Type.STRING, description: "ID of the change to rollback" },
          targetVersion: { type: Type.NUMBER, description: "Version number to rollback to" },
          failingAction: { type: Type.STRING, description: "The action that failed (for SELF_HEAL)" },
          errorMsg: { type: Type.STRING, description: "The error message (for SELF_HEAL)" },
          currentContent: { type: Type.STRING, description: "Current file content (for SELF_HEAL)" },
          accentColor: { type: Type.STRING, description: "CSS color for theme accent" },
          bgDark: { type: Type.STRING, description: "CSS color for dark background" },
          glowIntensity: { type: Type.NUMBER, description: "Glow intensity 0-1" },
          humor: { type: Type.NUMBER, description: "Humor level 0-1" },
          slangLevel: { type: Type.NUMBER, description: "Slang level 0-1" },
          warmth: { type: Type.NUMBER, description: "Warmth level 0-1" },
          replyLength: { type: Type.STRING, enum: ["short", "detailed"] },
          patch: { type: Type.STRING, description: "System prompt patch to append/replace" },
          triggerPhrase: { type: Type.STRING, description: "Voice trigger for custom macro" },
          steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                action: { type: Type.STRING },
                target: { type: Type.STRING },
                payload: { type: Type.OBJECT },
              },
              required: ["action"],
            },
            description: "Array of action steps for the macro",
          },
        },
      },
      confirmationVoice: {
        type: Type.STRING,
        description: "Natural Hinglish confirmation of what was changed",
      },
    },
    required: ["mutationType", "parameters", "confirmationVoice"],
  },
};

export class LiveConversation {
  public session: Session | null = null;
  private connecting: Promise<boolean> | null = null;
  private voiceName = "Kore";
  private modelIndex = 0;
  private retryAt = 0;
  private turn: PendingTurn | null = null;
  private micHandlers: LiveMicHandlers | null = null;
  private micInput = "";
  private micTurn: MicTurn | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private lastConnectError: string | null = null;

  /** True when a warm socket can take a turn right now. */
  get ready(): boolean {
    return this.session !== null;
  }

  /** Last error from socket connection attempt, surfaced to the UI. */
  get connectError(): string | null {
    return this.lastConnectError;
  }

  /** Starts the 10-second lightweight heartbeat to keep the WebSocket alive on mobile networks. */
  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.session) {
        this.stopHeartbeat();
        return;
      }
      try {
        // Safe silent keepalive: send empty pcm frame rather than an empty text turn that triggers hallucinated responses
        this.session.sendRealtimeInput({
          audio: {
            data: "",
            mimeType: "audio/pcm;rate=16000",
          },
        });
      } catch {
        this.stopHeartbeat();
      }
    }, 10000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  /**
   * Opens the socket ahead of the first turn. Safe to call on every mount,
   * settings save and turn: an open socket is a no-op, and a failed connect
   * backs off for ten seconds (RETRY_AFTER_MS).
   */
  prepare(voiceName?: string): Promise<boolean> {
    if (voiceName && voiceName !== this.voiceName) {
      // The voice is fixed per session; changing it needs a fresh socket.
      this.voiceName = voiceName;
      this.close();
    }
    if (this.session) return Promise.resolve(true);
    if (this.connecting) return this.connecting;
    if (Date.now() < this.retryAt) return Promise.resolve(false);

    const apiKey = getGeminiApiKey();
    if (!apiKey) return Promise.resolve(false);

    this.connecting = this.open(apiKey).finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  /**
   * Speaks one text turn on the warm socket. Resolves `true` when any audio was
   * queued, `false` when the socket was cold, silent, or failed — the caller
   * then uses the HTTP pipeline.
   */
  respond(text: string, handlers: LiveTurnHandlers = {}): Promise<boolean> {
    const session = this.session;
    if (!session || this.turn) return Promise.resolve(false);

    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => this.finish(false), FIRST_AUDIO_TIMEOUT_MS);
      this.turn = { handlers, resolve, transcript: "", timer, started: false };
      try {
        // The mood rides with the text turn the same way the HTTP path appends
        // it, so typed chat keeps mood-aware replies on the fast socket.
        session.sendClientContent({
          turns: [{ role: "user", parts: [{ text: `${getMoodCue()}\n${text}` }] }],
          turnComplete: true,
        });
      } catch (error) {
        console.error("Live turn failed:", error);
        this.finish(false);
      }
    });
  }

  /** Starts a full-duplex voice turn: mic frames may now be streamed. */
  startMic(handlers: LiveMicHandlers): boolean {
    if (!this.session) return false;
    this.micHandlers = handlers;
    this.micInput = "";
    this.micTurn = null;
    return true;
  }

  /** Sends one 16 kHz mono Int16-LE frame captured from the mic. */
  sendMicChunk(pcm: ArrayBuffer): void {
    const session = this.session;
    if (!session || !this.micHandlers) return;
    try {
      session.sendRealtimeInput({
        audio: {
          data: arrayBufferToBase64(pcm),
          mimeType: "audio/pcm;rate=16000",
        },
      });
    } catch (error) {
      console.warn("Live mic send failed:", error);
      this.drop();
    }
  }

  /** Stops the voice turn; the next `startMic()` reopens it. */
  stopMic(): void {
    if (this.micHandlers && this.session) {
      try {
        const vocalCue = getMoodCue();
        // Send acoustic mood cue before ending audio stream
        this.session.sendClientContent({
          turns: [
            {
              role: "user",
              parts: [{ text: vocalCue }],
            },
          ],
          turnComplete: false,
        });
        this.session.sendRealtimeInput({ audioStreamEnd: true });
      } catch {
        // Socket already gone.
      }
    }
    this.micHandlers = null;
    this.micInput = "";
    this.micTurn = null;
  }

  /** Ends current turn (sends audioStreamEnd) but keeps mic open for next turn. */
  endTurn(): void {
    if (this.micHandlers && this.session) {
      try {
        this.session.sendRealtimeInput({ audioStreamEnd: true });
      } catch {
        // Socket already gone.
      }
    }
    // Keep micHandlers for next turn; reset turn state
    this.micInput = "";
    this.micTurn = null;
  }

  /** Barge-in: drops queued audio and abandons the pending turn. */
  interrupt(): void {
    audioStreamPlayer.stop();
    voiceTelemetry.logBargeInStop("local_speech", audioStreamPlayer.isPlaying ? 1 : 0);
    this.finish(false);
  }

  /** Closes the socket; the next `prepare()` reconnects. */
  close(): void {
    const session = this.session;
    this.session = null;
    this.finish(false);
    this.teardownMic();
    this.stopHeartbeat();
    try {
      session?.close();
    } catch {
      // Already closed.
    }
  }

  private async open(apiKey: string): Promise<boolean> {
    for (let attempt = 0; attempt < LIVE_MODELS.length; attempt++) {
      const model = LIVE_MODELS[(this.modelIndex + attempt) % LIVE_MODELS.length];
      try {
        const ai = new GoogleGenAI({ apiKey });
        const pending = ai.live.connect({
          model,
          config: {
            responseModalities: [Modality.AUDIO],
            temperature: FAST_VOICE_CONFIG.generationConfig.temperature,
            // Voice turns must be short: 1-2 sentences max. 4096 lets the
            // model ramble, blowing the first-audio budget on every turn.
            maxOutputTokens: 500,
            // No thinkingConfig: the Live models reject it and close the socket
            // (1007 "Thinking budget is not supported for this model").
            systemInstruction: {
              parts: [
                {
                  // The HTTP prompt teaches a JSON action protocol; the Live
                  // socket has a real tool instead, so it must not speak JSON.
                  text: `${getSystemPrompt(getCurrentMode())}\n\n${FAST_VOICE_CONFIG.systemInstruction.parts[0].text}\n\nFor direct actions (call, open app, torch, volume, media) call run_phone_action. For multi-step device automation tasks (e.g., 'send hi to Rahul on WhatsApp', 'search and do something in an app', complex UI workflows), call execute_device_task with the task/goal, then confirm naturally in one short sentence.`,
                },
              ],
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: this.voiceName },
              },
            },
            tools: [{ functionDeclarations: [PHONE_ACTION_TOOL, DEVICE_TASK_TOOL, ADVANCED_SELF_MODIFY_TOOL] }],
          },
          callbacks: {
            onmessage: (message) => this.receive(message),
            onerror: () => this.drop(),
            onclose: () => this.drop(),
          },
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timedOut = new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), CONNECT_TIMEOUT_MS);
        });
        const session = await Promise.race([pending, timedOut]);
        clearTimeout(timer);
        if (!session) {
          // The SDK leaves a failed handshake pending; close it if it ever opens.
          void pending.then((opened) => opened.close()).catch(() => {});
          console.warn(`Live socket timed out (${model})`);
          continue;
        }

        this.session = session;
        // Remember the model that worked so later sessions skip the dead one.
        this.modelIndex = (this.modelIndex + attempt) % LIVE_MODELS.length;
        this.retryAt = 0;
        this.startHeartbeat();
        return true;
      } catch (error) {
        this.lastConnectError = error?.message || String(error);
        console.warn(`Live socket rejected (${model}):`, error);
      }
    }

    this.retryAt = Date.now() + RETRY_AFTER_MS;
    return false;
  }

  private receive(message: LiveServerMessage): void {
    if (message.goAway) {
      this.close();
      return;
    }

    if (message.toolCall?.functionCalls?.length) {
      void this.runToolCalls(message.toolCall.functionCalls);
    }

    const content = message.serverContent;
    if (!content) return;
    const turn = this.turn;
    const mic = this.micHandlers;

    if (content.interrupted) {
      audioStreamPlayer.stop();
      voiceTelemetry.logBargeInStop("server_interrupted", audioStreamPlayer.isPlaying ? 1 : 0);
      if (turn) turn.transcript = "";
      // The interrupted utterance is over; the next transcription starts fresh.
      this.micInput = "";
      if (this.micTurn) {
        const text = this.micTurn.transcript;
        this.micTurn = null;
        mic?.onDone?.(text);
      }
    }

    if (mic && content.inputTranscription?.text) {
      this.micInput += content.inputTranscription.text;
      mic.onInput?.(this.micInput);
    }
    // `finished` marks the end of one utterance; the next one starts fresh.
    if (mic && content.inputTranscription?.finished) {
      this.micInput = "";
    }

    if (turn && content.outputTranscription?.text) {
      turn.transcript += content.outputTranscription.text;
      turn.handlers.onText?.(turn.transcript);
      // The server is talking; the audio chunk follows the transcript, so
      // give it a fresh first-audio window instead of timing out mid-turn.
      if (!turn.started) {
        clearTimeout(turn.timer);
        turn.timer = setTimeout(() => this.finish(false), FIRST_AUDIO_TIMEOUT_MS);
      }
    } else if (mic && content.outputTranscription?.text) {
      const micTurn = (this.micTurn ??= { transcript: "", started: false });
      micTurn.transcript += content.outputTranscription.text;
      mic.onText?.(micTurn.transcript);
    }

    if (turn) {
      this.playModelAudio(content, turn, () => {
        clearTimeout(turn.timer);
        turn.timer = setTimeout(() => this.finish(true), TURN_TIMEOUT_MS);
        turn.handlers.onStart?.();
      });
    } else if (mic) {
      const micTurn = (this.micTurn ??= { transcript: "", started: false });
      this.playModelAudio(content, micTurn, () => mic.onStart?.());
    }

    if (content.turnComplete) {
      if (turn) {
        this.finish(turn.started);
      } else if (mic) {
        const text = this.micTurn?.transcript.trim() ?? "";
        const spoke = this.micTurn?.started ?? false;
        this.micTurn = null;
        this.micInput = "";
        if (text || spoke) mic.onDone?.(text);
      }
      // User turn completed - mark for latency tracking
      voiceTelemetry.markTurnEnd();
    }
  }

  private playModelAudio(
    content: LiveServerContent,
    target: { started: boolean },
    onStart: () => void
  ): void {
    for (const part of content.modelTurn?.parts ?? []) {
      const data = part.inlineData?.data;
      if (!data) continue;
      const pcm = decodePcmAudio(data);
      if (pcm.byteLength === 0) continue;
      if (!target.started) {
        target.started = true;
        onStart();
      }
      audioStreamPlayer.playChunk(pcm);
    }
  }

  private async runToolCalls(calls: FunctionCall[]): Promise<void> {
    const responses: FunctionResponse[] = [];
    for (const call of calls) {
      if (call.name === ADVANCED_SELF_MODIFY_TOOL.name) {
        const args = call.args ?? {};
        void executeAdvancedMutationCall({ args }).then((confirmation) =>
          this.sendToolResponses([
            { id: call.id, name: call.name, response: { result: confirmation } },
          ])
        );
        continue;
      }
      if (call.name !== PHONE_ACTION_TOOL.name) continue;
      const args = call.args ?? {};
      let payload: AssistantAction["payload"];
      if (typeof args.payloadJson === "string" && args.payloadJson.trim()) {
        try {
          payload = JSON.parse(args.payloadJson);
        } catch {
          // Malformed payload: run the action without it.
        }
      }
      // Live flattens extra fields into payloadJson; accept both shapes.
      const extra = (
        payload && typeof payload === "object" ? payload : {}
      ) as Record<string, any>;
      const ok = await executeAndroidAction({
        type: String(args.type ?? "NONE") as AssistantIntentType,
        target: typeof args.target === "string" ? args.target : undefined,
        payload,
        speakText: "",
        x: (args.x ?? extra.x) as number | undefined,
        y: (args.y ?? extra.y) as number | undefined,
        direction: (args.direction ??
          extra.direction) as AssistantAction["direction"],
        action: (args.action ?? extra.action) as AssistantAction["action"],
        enable: (args.enable ?? extra.enable) as boolean | undefined,
        volumeAction: (args.volumeAction ??
          extra.volumeAction) as AssistantAction["volumeAction"],
        level: (args.level ?? extra.level) as number | undefined,
      });
      responses.push({
        id: call.id,
        name: call.name,
        response: { result: ok ? "done" : "failed" },
      });
    }

    this.sendToolResponses(responses);
  }

  private sendToolResponses(responses: FunctionResponse[]): void {
    if (responses.length === 0) return;
    try {
      this.session?.sendToolResponse({ functionResponses: responses });
    } catch (error) {
      console.warn("Live tool response failed:", error);
    }
  }

  private finish(spoke: boolean): void {
    const turn = this.turn;
    if (!turn) return;
    this.turn = null;
    clearTimeout(turn.timer);
    turn.resolve(spoke);
  }

  private teardownMic(): void {
    const handlers = this.micHandlers;
    this.micHandlers = null;
    this.micInput = "";
    this.micTurn = null;
    handlers?.onClosed?.();
  }

  /** The socket died under us; keep the failure silent and reconnect later. */
  private drop(): void {
    this.session = null;
    this.finish(false);
    this.teardownMic();
    this.stopHeartbeat();
  }
}

export const liveConversation = new LiveConversation();
