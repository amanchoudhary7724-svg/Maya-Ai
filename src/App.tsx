import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Check,
  Database,
  Keyboard,
  Mic,
  Power,
  Send,
  Settings,
} from "lucide-react";
import {
  TalkingAvatar,
} from "./components/TalkingAvatar";
import PermissionSetupModal from "./components/PermissionSetupModal";
import { SettingsModal, VOICE_OPTIONS, type PersonalityMode, type SettingsPayload, type VoiceOption } from "./components/SettingsModal";
import { MemoryModal } from "./components/MemoryModal";
import { STAGE_CSS } from "./components/stageCss";
import {
  readStored,
  writeStored,
  DELAY_TASKS_STORAGE,
  GEMINI_KEY_STORAGE,
  NVIDIA_KEY_STORAGE,
  VOICE_API_KEY_STORAGE,
  VOICE_STORAGE,
} from "./utils/storage";
import {
  executeAndroidAction,
  executeActionQueue,
  extractSpeakText,
  parseAssistantResponse,
  checkSystemPermissions,
  type AssistantAction,
  type AssistantActionPayload,
  type AssistantIntentType,
  type AssistantResponse,
} from "./services/androidBridge";
import {
  resolveAppName,
  makeEntry,
  type AppCatalogEntry,
} from "./services/appResolver";
import {
  classifyLocalIntent,
  type ClassifiedIntent,
} from "./services/localIntentRouter";
import {
  getInstalledApps,
  closeApp,
  closeCurrentApp,
  returnToMaya,
  goHome,
  invalidateAppCatalog,
  loadAppCatalog,
} from "./services/nativeBridge";
import {
  describeChatError,
  getGeminiApiKey,
  getMayaResponseStream,
  getTtsFailure,
  isGeminiAuthError,
  streamMayaAudio,
  type ChatHistoryMessage,
} from "./services/geminiService";
import { QuotaExhaustedError } from "./services/aiRouter";
import { isLocalUncensoredMode } from "./services/aiProviderService";
import {
  getCurrentMode,
  setCurrentMode,
  getCurrentPersona,
  setCurrentPersona,
  getReplyLanguage,
  setReplyLanguage,
  type ReplyLanguage,
} from "./services/relationshipService";
import { getMemories, deleteMemory, detectAndSaveMemories } from "./services/memoryService";
import {
  getMood,
  getTodayMoodLog,
  recordUserText,
  subscribeMood,
} from "./services/moodService";
import { stopSpokenAudio, unlockAudioPlayback } from "./utils/audioUtils";
import { geminiPlayer } from "./services/geminiAudioPlayer";
import {
  FAST_VOICE_CONFIG,
  liveCanHandle,
  liveConversation,
} from "./services/liveConversationService";
import { micStream } from "./services/micStreamService";
import { initWakeWordAndVADEngine } from "./services/nativeMicListener";
import { runSkill, tradingSkill } from "./services/skills";
import { cameraCapture } from "./services/cameraCaptureService";
import { visionService } from "./services/visionService";
import {
  isNativeAndroid,
  startWakeWordService,
  stopWakeWordService,
  onWakeWord,
  pauseWakeWordListening,
  resumeWakeWordListening,
  showOverlayBubble,
  hideOverlayBubble,
  updateOverlayBubbleState,
  checkNativePermissions,
  openOverlaySettings,
  openAccessibilitySettings,
  requestBatteryExemption,
  pressHome,
  pressBack,
  openRecents,
  openNotifications,
  scrollScreen,
  launchApp,
  toggleFlashlight,
  setSystemVolume,
  getScreenElements,
  automateWhatsAppSend,
  automateYouTubeSearchAndPlay,
  executeAgentLoop,
  automateWhatsAppSendMedia,
  automateWhatsAppVoiceNote,
  automateWhatsAppProfile,
  whatsAppAudioCall,
  whatsAppVideoCall,
  onWhatsAppMessageReceived,
  onWhatsAppReplySent,
  onWhatsAppMediaReceived,
  shareFileToWhatsApp,
  sendWhatsAppVoiceNote,
  sendWhatsAppAttachment,
  manageWhatsAppProfile,
  makePhoneCall,
  searchContacts,
  getAllContacts,
  toggleSpeakerphone,
  endCall,
  getCallState,
  getCurrentLocation as getNativeLocation,
  requestLocationPermission as requestNativeLocationPermission,
  openLocationSettings as openNativeLocationSettings,
  openMap as openNativeMap,
} from "./services/nativeBridge";
import {
  armHotFollowUpWindow,
  clearHotFollowUpWindow,
  getActiveAppContext,
  handleFollowUpCommand,
  isHotFollowUpWindowActive,
} from "./services/universalContextRouter";
import { calculatePcmAmplitude } from "./utils/pcmUtils";
import { ScreenControlPanel } from "./components/ScreenControlPanel";

type CharacterVisualState =
  | "idle"
  | "listening"
  | "processing"
  | "speaking";

interface ChatMessage {
  id: string;
  sender: "user" | "maya";
  text: string;
}

/**
 * How long a typed turn waits for a cold Live socket before falling back to the
 * HTTP pipeline. A handshake is cheaper than the HTTP path's chat + TTS
 * round-trips, but it must not stall the reply: past this budget the socket
 * finishes connecting in the background and the next turn uses it.
 */
const LIVE_WARMUP_BUDGET_MS = 1200;

/** Action types that run through the native WhatsApp / multi-step pipeline. */
const WHATSAPP_ACTION_TYPES: AssistantIntentType[] = [
  "AUTO_FLOW",
  "WHATSAPP_AUDIO_CALL",
  "WHATSAPP_VIDEO_CALL",
  "WHATSAPP_SEND_MEDIA",
  "WHATSAPP_VOICE_NOTE",
  "WHATSAPP_SEND_ATTACHMENT",
  "WHATSAPP_MANAGE_PROFILE",
];

function readVoiceOption(): VoiceOption {
  const saved = readStored(VOICE_STORAGE);
  const match = VOICE_OPTIONS.find((option) => option.id === saved);
  return match ? match.id : "natural";
}

function readDelayTasks(): Array<{ id: string; text: string; time: string }> {
  try {
    const parsed = JSON.parse(readStored(DELAY_TASKS_STORAGE) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Next local time matching "HH:MM"; if it already passed today, tomorrow. */
function nextOccurrence(time: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const next = new Date();
  next.setHours(Number(match[1]), Number(match[2]), 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  return next.getTime();
}

/** Gemini prebuilt voice names. */
function voiceNameFor(option: VoiceOption): string | undefined {
  if (option === "natural") return "Aoede";
  if (option === "sweet") return "Leda";
  if (option === "professional") return "Kore";
  return undefined;
}

/**
 * End index of the first speakable chunk, or 0 while it is still too short.
 *
 * Four words is the floor: speaking "Hi Sir," alone sounds chopped. After
 * that, cut at the first clause/sentence boundary (`. ? ! , newline`, or the
 * Devanagari danda). If the model keeps writing without any punctuation,
 * eight words is the hard ceiling so audio is never held hostage by a
 * comma-less reply.
 */
function firstChunkEnd(text: string): number {
  const boundary = /[.?!,\n।]/g;
  let match: RegExpExecArray | null;
  while ((match = boundary.exec(text))) {
    const words = text.slice(0, match.index).trim().split(/\s+/).filter(Boolean);
    if (words.length >= 4) return match.index + 1;
  }

  const word = /\S+/g;
  let count = 0;
  let end = 0;
  while ((match = word.exec(text))) {
    count += 1;
    end = match.index + match[0].length;
    if (count === 8) break;
  }
  return count >= 8 ? end : 0;
}

declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
}

/* ------------------------------------------------------------------ */
/*  Audio Waveform                                                    */
/* ------------------------------------------------------------------ */

const WAVEFORM_BAR_COUNT = 24;
const WAVEFORM_BAR_WIDTH = 4;
const WAVEFORM_BAR_GAP = 2;
const WAVEFORM_MIN_HEIGHT = 6;
const WAVEFORM_MAX_HEIGHT = 40;

function AudioWaveform({ level }: { level: number }) {
  const barsRef = useRef<Array<HTMLDivElement>>(null);
  const [bars, setBars] = useState<Array<number>>(
    Array(WAVEFORM_BAR_COUNT).fill(WAVEFORM_MIN_HEIGHT)
  );

  useEffect(() => {
    if (!barsRef.current) return;
    const elements = barsRef.current;
    const now = Date.now();
    const next = bars.map((h, i) => {
      // Base height driven by mic level, with per-bar offset for visual variety
      const offset = (i * 137) % 100;
      const pulse = Math.sin((now / 150) + offset) * 0.5 + 0.5;
      const target = WAVEFORM_MIN_HEIGHT + level * WAVEFORM_MAX_HEIGHT * pulse;
      return Math.min(WAVEFORM_MAX_HEIGHT, Math.max(WAVEFORM_MIN_HEIGHT, target));
    });
    setBars(next);
  }, [level]);

  return (
    <div
      className="flex items-end gap-1 h-10 w-48"
      ref={barsRef}
    >
      {bars.map((h, i) => (
        <div
          key={i}
          className="bg-cyan-400 rounded-full transition-all duration-100"
          style={{ width: WAVEFORM_BAR_WIDTH, height: h }}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  App                                                               */
/* ------------------------------------------------------------------ */

function readPersonalityMode(): PersonalityMode {
  const saved = getCurrentMode();
  return saved === "girlfriend" || saved === "teacher" ? saved : "assistant";
}

export default function App() {
  const [showSettings, setShowSettings] = useState(() => !getGeminiApiKey());
  const [showMemory, setShowMemory] = useState(false);
  const [delayTaskText, setDelayTaskText] = useState("");
  const [delayTaskTime, setDelayTaskTime] = useState("");
  const [delayedTasks, setDelayedTasks] = useState<Array<{id: string; text: string; time: string}>>(() => readDelayTasks());
  const [showPermissionSetup, setShowPermissionSetup] = useState(false);
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [typedText, setTypedText] = useState("");
  const [showScreenControl, setShowScreenControl] = useState(false);

  useEffect(() => {
    if (isNativeAndroid()) {
      checkSystemPermissions()
        .then((status) => {
          if (!status.accessibility || !status.batteryExempt || !status.overlay) {
            setShowPermissionSetup(true);
          }
        })
        .catch(() => {});
    }
  }, []);

  const [mode, setMode] = useState<PersonalityMode>(readPersonalityMode);
  const [voice, setVoice] = useState<VoiceOption>(readVoiceOption);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const [replyLanguage, setReplyLanguageState] =
    useState<ReplyLanguage>(getReplyLanguage);
  const [toast, setToast] = useState<string | null>(null);
  const [overlayEnabled] = useState(() =>
    readStored("maya_overlay_enabled") === "true"
  );
  const [persona, setPersona] = useState(() => getCurrentPersona());
  const [nativePermissions, setNativePermissions] = useState<{
    overlay: boolean;
    accessibility: boolean;
    batteryExempt: boolean;
  }>({ overlay: false, accessibility: false, batteryExempt: false });
  const [appCatalog, setAppCatalog] = useState<AppCatalogEntry[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"user" | "environment">("user");
  const [watchMode, setWatchMode] = useState(false);
  const [location, setLocation] = useState<{
    latitude: number;
    longitude: number;
    accuracy?: number;
    provider?: string;
  } | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const closeSettings = useCallback(() => setShowSettings(false), []);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speakNaturalRef = useRef<((text: string, manageAvatar?: boolean) => Promise<boolean>) | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(message);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const changeReplyLanguage = useCallback((language: ReplyLanguage) => {
    setReplyLanguageState(language);
    setReplyLanguage(language);
  }, []);

  /** Toggle camera on/off for visual awareness turns. */
  const toggleCamera = useCallback(async () => {
    if (cameraActive) {
      cameraCapture.stop();
      setCameraActive(false);
      return;
    }
    try {
      const facing = await cameraCapture.start(cameraFacing);
      setCameraFacing(facing);
      setCameraActive(true);
      showToast("Camera on — Maya can see you");
    } catch (error) {
      showToast("Camera nahi chalti. Permission check karo.");
      console.error("Camera toggle failed:", error);
    }
  }, [cameraActive, cameraFacing, showToast]);

  /** Capture a frame and send to Maya for visual understanding. */
  const handleCameraTurn = useCallback(async (userPrompt?: string) => {
    if (!cameraActive) return;
    if (!getGeminiApiKey()) {
      setShowSettings(true);
      return;
    }

    const moodState = getMood();
    const frame = await cameraCapture.captureFrame();
    if (!frame) {
      showToast("Frame capture nahi hua. Dobara try karo.");
      return;
    }

    const result = await visionService.analyzeFrame(frame, {
      mood: moodState.mood,
      intensity: moodState.intensity,
      facing: cameraFacing,
      userPrompt: userPrompt ?? "What am I doing?",
      recentContext: messagesRef.current
        .slice(-3)
        .map((m) => `${m.sender}: ${m.text}`)
        .join(" | "),
    });

    if (result.success && result.speakText) {
      commitMessages((previous) => [
        ...previous,
        { id: `cam_${Date.now()}`, sender: "maya", text: result.speakText },
      ]);
      await speakNaturalRef.current?.(result.speakText);
    }
  }, [cameraActive, cameraFacing, voice, showToast]);

  /** Toggle Maya's continuous watch mode (she keeps seeing what you do). */
  const toggleWatchMode = useCallback(async () => {
    if (watchMode) {
      visionService.stopWatching();
      setWatchMode(false);
      showToast("Maya ne dekhna band kar diya");
      return;
    }
    if (!cameraActive) {
      try {
        const facing = await cameraCapture.start(cameraFacing);
        setCameraFacing(facing);
        setCameraActive(true);
        showToast("Camera on — Maya aapko dekh rahi hai");
      } catch (error) {
        showToast("Camera nahi chalti. Permission check karo.");
        console.error("Camera start failed:", error);
        return;
      }
    }
    const moodState = getMood();
    visionService.startWatching(
      (text) => {
        commitMessages((previous) => [
          ...previous,
          { id: `watch_${Date.now()}`, sender: "maya", text },
        ]);
        void speakNaturalRef.current?.(text);
      },
      {
        mood: moodState.mood,
        intensity: moodState.intensity,
        facing: cameraFacing,
        intervalMs: 8000,
      }
    );
    setWatchMode(true);
    showToast("Maya aapko dekh rahi hai — aankh khuli hai");
  }, [watchMode, cameraActive, cameraFacing, voice, showToast]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const messagesRef = useRef<ChatMessage[]>([]);
  const [phase, setPhaseState] = useState<CharacterVisualState>("idle");
  const phaseRef = useRef<CharacterVisualState>("idle");
  // True from the first audible TTS packet until the reply finishes.
  const [isSpeaking, setIsSpeaking] = useState(false);
  // One mood signal for the stage glow, the reply prompt and the TTS delivery.
  const moodState = useSyncExternalStore(subscribeMood, getMood);
  const mood = moodState.mood;

  // Mic audio level for waveform visualization
  const [micLevel, setMicLevel] = useState(0);

  // Real TTS audio amplitude (0..1) for avatar lip-sync
  const [mouthAmplitude, setMouthAmplitude] = useState(0);

  // Delay Task: persist across reloads and fire when their time passes.
  useEffect(() => {
    writeStored(
      DELAY_TASKS_STORAGE,
      delayedTasks.length ? JSON.stringify(delayedTasks) : ""
    );
  }, [delayedTasks]);

  const addDelayTask = useCallback(() => {
    if (!delayTaskText.trim() || !delayTaskTime) return;
    setDelayedTasks((prev) => [
      ...prev,
      { id: Date.now().toString(), text: delayTaskText.trim(), time: delayTaskTime },
    ]);
    setDelayTaskText("");
    setDelayTaskTime("");
  }, [delayTaskText, delayTaskTime]);

  const removeDelayTask = useCallback((id: string) => {
    setDelayedTasks((prev) => prev.filter((x) => x.id !== id));
  }, []);

  useEffect(() => {
    const timers = delayedTasks.map((task) => {
      const at = nextOccurrence(task.time);
      if (at === null) return null;
      return window.setTimeout(() => {
        setDelayedTasks((prev) => prev.filter((x) => x.id !== task.id));
        showToast(`Delay task due: ${task.text}`);
      }, at - Date.now());
    });
    return () => {
      for (const timer of timers) if (timer !== null) clearTimeout(timer);
    };
  }, [delayedTasks, showToast]);

  const [notice, setNotice] = useState<string | null>(null);
  const [interimTranscript, setInterimTranscript] = useState("");

  const turnRef = useRef(0);
  const pendingMayaIdRef = useRef<string | null>(null);
  const idRef = useRef(0);

  // Full-duplex voice: raw mic PCM streams to the Live socket instead of STT.
  const duplexRef = useRef(false);
  const liveUserMsgRef = useRef<string | null>(null);
  const liveMayaMsgRef = useRef<string | null>(null);
  // One automatic recovery attempt after the Live socket drops mid-conversation.
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const micChunkSentRef = useRef(false);

  // Continuous-conversation state for the 8-second follow-up window.
  const hotModeRef = useRef(false);
  const hotRetryRef = useRef(0);
  const hotListenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startListeningRef = useRef<() => void>(() => {});

  const nextId = () => `m${++idRef.current}`;

  const setPhase = useCallback((next: CharacterVisualState) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const commitMessages = useCallback(
    (updater: (previous: ChatMessage[]) => ChatMessage[]) => {
      const next = updater(messagesRef.current);
      messagesRef.current = next;
      setMessages(next);
    },
    []
  );

  // Normalise a legacy/unsupported saved mode (e.g. daughter) on first load.
  useEffect(() => {
    if (getCurrentMode() !== mode) {
      setCurrentMode(mode);
    }
  }, [mode]);

  // Display preferences persist per device and apply immediately.
  // Floating overlay bubble toggle.
  useEffect(() => {
    if (!isNativeAndroid()) return;
    writeStored("maya_overlay_enabled", overlayEnabled.toString());
    if (overlayEnabled) {
      showOverlayBubble();
    } else {
      hideOverlayBubble();
    }
  }, [overlayEnabled]);

  // Build the audio context during idle load (cheap, just creates a
  // suspended AudioContext). The Live socket is warmed in the background once a
  // key exists: a handshake does not block paint, and having it open before the
  // first turn is what keeps that turn on the one-round-trip fast path.
  useEffect(() => {
    geminiPlayer.prepareContext();
    if (!getGeminiApiKey()) return;
    const timer = setTimeout(() => {
      void liveConversation.prepare(voiceNameFor(readVoiceOption()));
    }, 400);
    return () => clearTimeout(timer);
  }, []);

  // Check native permissions on mount.
  useEffect(() => {
    if (!isNativeAndroid()) return;
    checkNativePermissions().then(setNativePermissions);
    getInstalledApps().then((apps) => {
      setAppCatalog(apps.map((a) => makeEntry(a.label, a.packageName)));
      setCatalogLoaded(true);
      console.log("[AppResolver] Catalog loaded with " + apps.length + " apps");
    }).catch((error) => {
      console.error("[AppResolver] Failed to load catalog:", error);
      setCatalogLoaded(true);
    });
  }, []);

  /** Stops speech and invalidates any reply that is still in flight. */
  const cancelTurn = useCallback(() => {
    turnRef.current += 1;
    stopSpokenAudio();
    liveConversation.interrupt();
    setIsSpeaking(false);
    if (actionTimerRef.current) {
      clearTimeout(actionTimerRef.current);
      actionTimerRef.current = null;
    }
    const pendingId = pendingMayaIdRef.current;
    pendingMayaIdRef.current = null;
    if (pendingId) {
      commitMessages((previous) =>
        previous.filter(
          (message) => !(message.id === pendingId && !message.text.trim())
        )
      );
    }
  }, [commitMessages]);

  /** Re-arms the mic after a short delay while the hot window is still open. */
  const scheduleHotListen = useCallback((delayMs = 300) => {
    if (hotListenTimerRef.current) clearTimeout(hotListenTimerRef.current);
    hotListenTimerRef.current = setTimeout(() => {
      hotListenTimerRef.current = null;
      if (!hotModeRef.current || !isHotFollowUpWindowActive()) return;
      if (phaseRef.current !== "idle" || duplexRef.current) return;
      startListeningRef.current();
    }, delayMs);
  }, []);

  /**
   * Speaks one short reply through Gemini TTS. Owns the avatar while audio
   * plays and returns false when no audio was produced (missing key, quota, or
   * a WebView that blocks playback). Maya stays silent — there is no system
   * voice fallback. Background notifications pass `manageAvatar: false` so
   * they never steal the stage from a live conversation.
   */
  const speakNatural = useCallback(
    async (text: string, manageAvatar = true): Promise<boolean> => {
      const clean = text.trim();
      if (!clean) return false;

      let spoke = false;
      try {
        for await (const pcm of streamMayaAudio(clean, undefined, voiceNameFor(voiceRef.current))) {
          setMouthAmplitude(calculatePcmAmplitude(pcm));
          geminiPlayer.playChunk(pcm, () => {
            spoke = true;
            if (manageAvatar) {
              setPhase("speaking");
              setIsSpeaking(true);
            }
          });
        }
      } catch (error) {
        console.error("Maya voice failed:", error);
      }

      if (spoke) await geminiPlayer.waitForDrain();
      if (manageAvatar) {
        setIsSpeaking(false);
        setPhase("idle");
      }
      return spoke;
    },
    [setPhase]
  );
  speakNaturalRef.current = speakNatural;

  /**
   * Runs the WhatsApp / multi-step native actions and speaks their result.
   * Every branch resolves with a native `{ success, message }`; a rejection is
   * logged so one failed app launch cannot break the turn.
   */
  const handleWhatsAppAction = useCallback(
    async (
      type: AssistantIntentType,
      payload: AssistantAction["payload"],
      target?: string
    ) => {
      const data = (
        typeof payload === "object" && payload ? payload : {}
      ) as AssistantActionPayload;
      const contact = data.contactName || target || "";
      let result: { success: boolean; message: string };

      try {
        switch (type) {
          case "AUTO_FLOW":
            switch (target) {
              case "whatsapp_send":
                result = await automateWhatsAppSend(contact, data.message || "");
                break;
              case "youtube_search_play":
                result = await automateYouTubeSearchAndPlay(data.query || "");
                break;
              case "whatsapp_audio_call":
                result = await whatsAppAudioCall(contact, data.phone);
                break;
              case "whatsapp_video_call":
                result = await whatsAppVideoCall(contact, data.phone);
                break;
              case "whatsapp_send_media":
              case "whatsapp_send_attachment":
                result = await automateWhatsAppSendMedia(
                  contact,
                  data.mediaType || "photo",
                  data.filePath,
                  data.caption,
                  data.phone
                );
                break;
              case "whatsapp_voice_note":
                result = await automateWhatsAppVoiceNote(
                  contact,
                  data.durationSec || 5,
                  data.phone
                );
                break;
              case "whatsapp_manage_profile":
                result = await automateWhatsAppProfile(
                  data.action || "change",
                  data.photoPath
                );
                break;
              default:
                result = { success: false, message: "Unknown AUTO_FLOW target" };
            }
            break;
          case "WHATSAPP_AUDIO_CALL":
            result = await whatsAppAudioCall(contact, data.phone);
            break;
          case "WHATSAPP_VIDEO_CALL":
            result = await whatsAppVideoCall(contact, data.phone);
            break;
          case "WHATSAPP_SEND_MEDIA":
            result = await automateWhatsAppSendMedia(
              contact,
              data.mediaType || "photo",
              data.filePath,
              data.caption,
              data.phone
            );
            break;
          case "WHATSAPP_VOICE_NOTE":
            result = await automateWhatsAppVoiceNote(
              contact,
              data.durationSec || 5,
              data.phone
            );
            break;
          case "WHATSAPP_SEND_ATTACHMENT":
            result = await automateWhatsAppSendMedia(
              contact,
              data.mediaType === "document" ? "document" : "photo",
              undefined,
              undefined,
              data.phone
            );
            break;
          case "WHATSAPP_MANAGE_PROFILE":
            result = await automateWhatsAppProfile(
              data.action || "change",
              data.photoPath
            );
            break;
          default:
            return;
        }
      } catch (error) {
        console.error("WhatsApp action failed:", error);
        return;
      }

      if (result.message) await speakNatural(result.message);
    },
    [speakNatural]
  );

  // =========================================================================
  // GPS / Location
  // =========================================================================

  /** Get current GPS location (last known). */
  const getCurrentLocation = useCallback(async () => {
    if (!isNativeAndroid()) {
      setLocationError("Location not supported on web");
      return;
    }
    setLocationLoading(true);
    setLocationError(null);
    try {
      const result = await getNativeLocation();
      if (result.success && result.latitude != null && result.longitude != null) {
        setLocation({
          latitude: result.latitude,
          longitude: result.longitude,
          accuracy: result.accuracy,
          provider: result.provider,
        });
        setLocationError(null);
        showToast("Location mil gaya");
      } else {
        setLocationError(result.error || "Location nahi mila");
        showToast(result.error || "Location nahi mila");
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setLocationError(msg);
      showToast("Location error: " + msg);
    } finally {
      setLocationLoading(false);
    }
  }, [showToast]);

  /** Request location permission from the user. */
  const requestLocationPermission = useCallback(async () => {
    if (!isNativeAndroid()) {
      setLocationError("Location permission not supported on web");
      return;
    }
    setLocationLoading(true);
    setLocationError(null);
    try {
      const result = await requestNativeLocationPermission();
      if (result.granted) {
        showToast("Location permission mil gaya");
        await getCurrentLocation();
      } else if (result.requested) {
        showToast("Location permission mangi gayi — allow karein");
      } else {
        showToast("Location permission pehle se hai");
        await getCurrentLocation();
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setLocationError(msg);
      showToast("Permission error: " + msg);
    } finally {
      setLocationLoading(false);
    }
  }, [getCurrentLocation, showToast]);

  /** Open Android location settings so user can enable GPS. */
  const openLocationSettings = useCallback(async () => {
    if (!isNativeAndroid()) {
      setLocationError("Location settings not supported on web");
      return;
    }
    try {
      const result = await openNativeLocationSettings();
      if (result.opened) {
        showToast("Location settings khul gaye — GPS on karein");
      } else {
        showToast("Location settings nahi khul sakte");
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setLocationError(msg);
      showToast("Settings error: " + msg);
    }
  }, [showToast]);

  /** Open Google Maps at the given coordinates. */
  const openMap = useCallback(
    async (latitude: number, longitude: number, label?: string) => {
      if (!isNativeAndroid()) {
        setLocationError("Map not supported on web");
        return;
      }
      try {
        const result = await openNativeMap({ latitude, longitude, label: label || "Location" });
        if (result.success) {
          showToast("Map khul gaya");
        } else {
          setLocationError(result.message || "Map nahi khul saka");
          showToast(result.message || "Map nahi khul saka");
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        setLocationError(msg);
        showToast("Map error: " + msg);
      }
    },
    [showToast]
  );

  // =========================================================================
  // Run Turn
  // =========================================================================
  const runTurn = useCallback(
    async (raw: string, modelText?: string) => {
      const text = raw.trim();
      if (!text) return;
      if (!getGeminiApiKey()) {
        setShowSettings(true);
        return;
      }
      const prompt = (modelText ?? text).trim();

      const turn = ++turnRef.current;
      stopSpokenAudio();
      liveConversation.interrupt();
      setIsSpeaking(false);
      setNotice(null);

      const history: ChatHistoryMessage[] = messagesRef.current
        .filter((message) => message.text.trim())
        .map((message) => ({ sender: message.sender, text: message.text }));

      const staleId = pendingMayaIdRef.current;
      const base = messagesRef.current.filter(
        (message) => !(message.id === staleId && !message.text.trim())
      );
      const mayaId = nextId();
      pendingMayaIdRef.current = mayaId;

      commitMessages(() => [
        ...base,
        { id: nextId(), sender: "user", text },
        { id: mayaId, sender: "maya", text: "" },
      ]);
      setPhase("processing");

      if (isLocalUncensoredMode()) {
        try {
          const { legacyChatWithFailover } = await import("./services/legacyChatService");
          const reply = await legacyChatWithFailover({ prompt, history });
          if (turn !== turnRef.current) return;
          commitMessages((previous) =>
            previous.map((message) =>
              message.id === mayaId
                ? { ...message, text: reply.trim() }
                : message
            )
          );
          if (pendingMayaIdRef.current === mayaId) {
            pendingMayaIdRef.current = null;
          }
          await speakNaturalRef.current?.(reply);
          if (turn !== turnRef.current) return;
          setIsSpeaking(false);
          setPhase("idle");
          if (hotModeRef.current) {
            armHotFollowUpWindow();
            scheduleHotListen();
          }
          return;
        } catch (localErr) {
          console.warn("[App] Local LLM turn error, falling back to cloud/live path:", localErr);
        }
      }

      const ttsVoice = voiceNameFor(voice);
      // Keep the socket warm. `prepare()` dedupes concurrent connects, so this
      // is free when the socket is already open or already connecting.
      const warming = liveConversation.prepare(ttsVoice);

      // Live fast path: one warm socket turns the text into speech directly, so
      // the turn costs no chat request and no TTS request. A cold socket costs
      // one handshake — cheaper than the HTTP path's two round-trips — so wait a
      // short budget for it instead of falling back the moment it is not open.
      if (liveCanHandle(text) && !liveConversation.ready) {
        await Promise.race([
          warming,
          new Promise<void>((resolve) =>
            setTimeout(resolve, LIVE_WARMUP_BUDGET_MS)
          ),
        ]);
      }

      if (liveConversation.ready && liveCanHandle(text)) {
        let transcript = "";
        const spoke = await liveConversation.respond(prompt, {
          onStart: () => {
            if (turn !== turnRef.current) return;
            setPhase("speaking");
            setIsSpeaking(true);
          },
          onText: (soFar) => {
            transcript = soFar;
          },
        });
        if (turn !== turnRef.current) return;

        if (spoke) {
          await geminiPlayer.waitForDrain();
          commitMessages((previous) =>
            previous.map((message) =>
              message.id === mayaId
                ? { ...message, text: transcript.trim() }
                : message
            )
          );
          if (pendingMayaIdRef.current === mayaId) {
            pendingMayaIdRef.current = null;
          }
          if (turn === turnRef.current) {
            setIsSpeaking(false);
            setPhase("idle");
            if (hotModeRef.current) {
              armHotFollowUpWindow();
              scheduleHotListen();
            }
          }
          return;
        }

        // Silent socket: answer over HTTP; the next turn retries Live.
      }

      // Low-latency voice: the first complete sentence goes to TTS the moment
      // the stream produces it, and playback starts as soon as that audio is
      // ready — no waiting for the whole reply. Later sentences are batched so
      // one reply does not spend a TTS request per sentence.
      // Sentences wait here until the player is free. One TTS request runs at a
      // time: parallel calls hit the TTS quota (429).
      const audioQueue: string[] = [];
      let buffered = "";
      let streamDone = false;
      let wake: (() => void) | null = null;

      const wakePlayer = () => {
        const pending = wake;
        wake = null;
        pending?.();
      };

      const requestAudio = (sentence: string) => {
        const clean = sentence.trim();
        if (!clean) return;
        audioQueue.push(clean);
        wakePlayer();
      };

      const enqueue = (sentence: string) => {
        const clean = sentence.trim();
        if (!clean) return;
        buffered = buffered ? `${buffered} ${clean}` : clean;
        if (buffered.length >= 180) {
          requestAudio(buffered);
          buffered = "";
        }
      };

      let pendingAction: AssistantResponse | null = null;
      let audioStarted = false;
      let avatarStarted = false;
      let actionArmed = false;
      // Hand the screen to the dialer / Maps / WhatsApp only after the user has
      // actually heard Maya start, so a slow TTS never cuts her off mid-sentence.
      const armAction = async () => {
        if (actionArmed || !pendingAction) return;
        actionArmed = true;
        const actions = Array.isArray(pendingAction) ? pendingAction : [pendingAction];
        if (actionTimerRef.current) clearTimeout(actionTimerRef.current);
        actionTimerRef.current = setTimeout(async () => {
          actionTimerRef.current = null;
          if (turn !== turnRef.current) return;

          // WhatsApp / multi-step actions own their own native calls.
          const whatsappActions = actions.filter((a) =>
            isNativeAndroid() && WHATSAPP_ACTION_TYPES.includes(a.type)
          );
          const otherActions = actions.filter(
            (a) => !WHATSAPP_ACTION_TYPES.includes(a.type)
          );

          // ── App name resolution for LAUNCH_APP / CLOSE_NAMED_APP ──
          // Resolve against device catalog BEFORE dispatching. Never guess.
          const resolvedActions: AssistantAction[] = [];
          const clarificationMessages: string[] = [];

          for (const a of otherActions) {
            if ((a.type === "LAUNCH_APP" || a.type === "CLOSE_NAMED_APP") && a.target && isNativeAndroid()) {
              const resolution = resolveAppName(a.target, appCatalog);
              if (resolution.action === "AMBIGUOUS") {
                const options = resolution.matches.map((m) => m.label).join(", ");
                clarificationMessages.push(
                  `"${a.target}" mein se kaunsa matlab hai? ${options} mein se koi ek kehte hain.`
                );
                console.log("[AppResolver] AMBIGUOUS: '" + a.target + "' matches: " + options);
                continue; // Skip — ask user instead of guessing
              }
              if (resolution.action === "NOT_FOUND" || resolution.action === "NOT_INSTALLED") {
                clarificationMessages.push(resolution.message);
                console.log("[AppResolver] NOT_FOUND: '" + a.target + "' — " + resolution.message);
                continue; // Skip — app not installed
              }
              if (resolution.entry) {
                console.log("[AppResolver] RESOLVED: '" + a.target + "' -> '" + resolution.entry.label + "' (" + resolution.entry.packageName + ")");
                resolvedActions.push({
                  ...a,
                  target: resolution.entry.packageName,
                });
                continue;
              }
            }
            resolvedActions.push(a);
          }

          // Speak clarification messages first (ambiguous / not found)
          for (const msg of clarificationMessages) {
            await speakNatural(msg);
          }

          for (const a of whatsappActions) {
            void handleWhatsAppAction(a.type, a.payload, a.target);
          }

          if (resolvedActions.length > 0) {
            await executeActionQueue(resolvedActions);
          }
        }, 1200);
      };

      const playSentences = (async () => {
        let spoke = false;
        while (turn === turnRef.current) {
          if (!audioQueue.length) {
            if (streamDone) break;
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
            continue;
          }
          const sentence = audioQueue.shift()!;
          try {
            // Chunks are queued on the shared player as they arrive, so the
            // next sentence starts exactly where this one ends.
            for await (const pcm of streamMayaAudio(sentence, undefined, ttsVoice)) {
              if (turn !== turnRef.current) return spoke;
              setMouthAmplitude(calculatePcmAmplitude(pcm));
              geminiPlayer.playChunk(pcm, () => {
                // First audible packet: switch the avatar to its talking loop.
                setPhase("speaking");
                setIsSpeaking(true);
                audioStarted = true;
                armAction();
              });
              spoke = true;
            }
          } catch (error) {
            // One failed sentence must not silence the rest of the reply.
            console.error("Maya voice stream failed:", error);
          }
        }
        // Keep the talking loop until the queued audio has actually sounded.
        if (spoke) await geminiPlayer.waitForDrain();
        return spoke;
      })();

      // `audioCursor` marks how much of the accumulated text has already been
      // turned into speech; only complete sentence boundaries are emitted.
      let audioCursor = 0;
      let firstSent = false;
      const reply = await getMayaResponseStream(prompt, history, (soFar) => {
        if (turn !== turnRef.current) return;
        // Speak only speakText, even if the model wraps it in JSON.
        const spokenSoFar = extractSpeakText(soFar);

        // First token: switch the avatar now; audio follows in the same beat.
        if (!avatarStarted) {
          avatarStarted = true;
          setPhase("speaking");
          setIsSpeaking(true);
        }

        // First chunk: fire on 4+ words at the earliest clause boundary
        // (or the 8-word ceiling) instead of waiting for a full sentence.
        if (!firstSent) {
          const pendingText = spokenSoFar.slice(audioCursor);
          const cut = firstChunkEnd(pendingText);
          if (cut > 0) {
            firstSent = true;
            // The immediate clause already covers first-audio latency; batch
            // everything after it so "Sir!" is not a separate TTS request.
            requestAudio(pendingText.slice(0, cut).trim());
            audioCursor += cut;
          }
        }

        const pendingText = spokenSoFar.slice(audioCursor);
        const parts = pendingText.split(/(?<=[.!?।])\s+/);
        const rest = parts.pop() ?? "";
        audioCursor = spokenSoFar.length - rest.length;
        for (const sentence of parts) enqueue(sentence);
      }, {
        model: FAST_VOICE_CONFIG.model,
        ...FAST_VOICE_CONFIG.generationConfig,
      });

      if (turn !== turnRef.current) {
        streamDone = true;
        wakePlayer();
        return;
      }

      const response = parseAssistantResponse(reply);
      const actions = Array.isArray(response) ? response : [response];
      const spokenReply = extractSpeakText(reply);
      // For multi-action, the first action carries the speakText; others are empty.
      const firstAction = actions[0];
      const finalText =
        spokenReply.trim() || firstAction?.speakText?.trim() || "I'm here.";
      commitMessages((previous) =>
        previous.map((message) =>
          message.id === mayaId ? { ...message, text: finalText } : message
        )
      );
      if (pendingMayaIdRef.current === mayaId) {
        pendingMayaIdRef.current = null;
      }

      // Let Maya start speaking, then run the action queue. Cancel clears the timer,
      // and the turn check blocks late fires.
      // Set pendingAction BEFORE streaming starts so armAction() can use it when
      // the first audio chunk triggers onStart.
      pendingAction = response;

      if (spokenReply.trim()) {
        enqueue(spokenReply.slice(audioCursor));
      } else {
        enqueue(finalText);
      }
      if (buffered) {
        requestAudio(buffered);
        buffered = "";
      }
      streamDone = true;
      wakePlayer();

      const spoke = await playSentences;
      if (turn !== turnRef.current) return;

      if (!spoke) {
        // No Gemini audio (missing key, quota, or blocked playback). The reply
        // is already on screen; arm the action and stay silent rather than
        // switching to a robotic system voice.
        armAction();
        const failure = getTtsFailure();
        if (failure) setNotice(failure);
      }

      if (turn === turnRef.current) {
        setIsSpeaking(false);
        setPhase("idle");
        // Keep the conversation open for a follow-up after Maya finishes.
        if (hotModeRef.current) {
          armHotFollowUpWindow();
          scheduleHotListen();
        }
      }
    },
    [commitMessages, handleWhatsAppAction, scheduleHotListen, setPhase, speakNatural, voice]
  );

  /**
   * Runs a turn and turns a rejected promise into a visible notice. Quota
   * exhaustion opens Settings so the fix is one tap away; every other failure
   * asks for a retry instead of failing silently.
   */
  const startTurn = useCallback(
    (text: string, modelText?: string) => {
      void runTurn(text, modelText).catch((error) => {
        console.error("Maya turn failed:", error);
        setIsSpeaking(false);
        setPhase("idle");
        const message =
          error instanceof QuotaExhaustedError
            ? "Gemini quota khatam. Settings me apni API key update karein."
            : describeChatError(error);
        // Fill the empty Maya bubble, otherwise a failed turn looks like a hang.
        const mayaId = pendingMayaIdRef.current;
        if (mayaId) {
          commitMessages((previous) =>
            previous.map((m) => (m.id === mayaId ? { ...m, text: message } : m))
          );
          pendingMayaIdRef.current = null;
        }
        setNotice(message);
        if (error instanceof QuotaExhaustedError || isGeminiAuthError(error)) {
          setShowSettings(true);
        }
      });
    },
    [commitMessages, runTurn, setPhase]
  );

  /**
   * Voice entry point: try the zero-latency in-app fast path first, then send
   * the normal prompt enriched with the foreground package.
   */
  const handleFinalTranscript = useCallback(
    async (transcript: string) => {
      hotRetryRef.current = 0;
      armHotFollowUpWindow();

      // ── Log the recognized transcript (for debugging wrong-app issues) ──
      console.log("[VoicePipeline] TRANSCRIPT: '" + transcript + "'");

      // Persist any personal fact after the turn, off the speech path.
      setTimeout(() => detectAndSaveMemories(transcript), 0);
      // What was said carries mood the mic cannot hear.
      recordUserText(transcript);

      // ── Direct close/return command handling (no AI round-trip) ──
      const lower = transcript.toLowerCase();
      const closeKeywords = ["band karo", "band kar", "close", "exit", "quit", "stop"];
      const returnKeywords = ["wapas aao", "wapas aayein", "apas aao", "return to maya", "maya par wapas", "maya pe wapas"];
      const homeKeywords = ["home screen", "home par", "home screen kholo", "ghar par"];

      const isCloseCommand = closeKeywords.some((kw) => lower.includes(kw));
      const isReturnCommand = returnKeywords.some((kw) => lower.includes(kw));
      const isHomeCommand = homeKeywords.some((kw) => lower.includes(kw));

      if (isCloseCommand || isReturnCommand || isHomeCommand) {
        // Extract app name if mentioned (e.g., "YouTube band karo", "WhatsApp close karo")
        const appNameMatch = transcript.match(/(?:youtube|whatsapp|chrome|instagram|settings|phone|dialer|maps|gmail|facebook|telegram|spotify|netflix|truecaller|phonepe|paytm|amazon|flipkart|snapchat|twitter|\u092f\u094b\u091f\u094d\u092f\u093e|\u0935\u094d\u092f\u093e\u0938\u094d\u091f\u093e|\u0915\u094d\u0930\u0947\u092e\u0928|\u092b\u094b\u0938\u094d\u091f\u093e|\u0938\u0902\u0926\u0930\u094d\u0925|\u092b\u0930\u094d\u0925\u093e|\u092e\u093e\u0928)/i);
        const appName = appNameMatch ? appNameMatch[0] : "";

        if (isReturnCommand || (isCloseCommand && !appName && lower.includes("maya"))) {
          // "Return to Maya" or "Maya band karo" (close Maya itself - refuse)
          if (lower.includes("maya") && (isReturnCommand || lower.includes("band"))) {
            await speakNatural("Maya pehle se khuli hai. Koi aur app band karni hai toh bataiye.");
            armHotFollowUpWindow();
            scheduleHotListen(200);
            return;
          }
          if (isReturnCommand) {
            const ok = await returnToMaya();
            await speakNatural(ok ? "Maya wapas aa gayi hai." : "Maya wapas nahi aa saki. Kripaya dobara koshish karein.");
            armHotFollowUpWindow();
            scheduleHotListen(200);
            return;
          }
        }

        if (isHomeCommand) {
          const ok = await goHome();
          await speakNatural(ok ? "Home screen par gaye hain." : "Home screen nahi ja sake.");
          armHotFollowUpWindow();
          scheduleHotListen(200);
          return;
        }

        if (isCloseCommand && appName) {
          // "YouTube band karo" - close named app
          const ok = await closeApp(appName);
          await speakNatural(ok ? appName + " se bahar aaye hain." : appName + " band nahi hua.");
          armHotFollowUpWindow();
          scheduleHotListen(200);
          return;
        }

        if (isCloseCommand && !appName) {
          // "Current app band karo" - close current foreground app
          const ok = await closeCurrentApp();
          await speakNatural(ok ? "Current app se bahar aaye hain." : "Current app band nahi hua.");
          armHotFollowUpWindow();
          scheduleHotListen(200);
          return;
        }
      }

      // Skill first: Maya handles simple things herself without an AI turn.
      const skillReply = await runSkill(transcript);
      if (skillReply) {
        setPhase("idle");
        await speakNatural(skillReply);
        armHotFollowUpWindow();
        scheduleHotListen(200);
        return;
      }

      // Local deterministic intent classification (<15ms)
      try {
        const catalog = await loadAppCatalog();
        const classified = classifyLocalIntent(transcript, catalog);
        if (classified.actionCategory !== "UNKNOWN_ACTION" && classified.action) {
          setPhase("idle");
          const ok = await executeAndroidAction(classified.action);
          const replyText = classified.action.speakText || (ok ? "Action executed successfully." : "Action failed.");
          commitMessages((previous) => [
            ...previous,
            { id: nextId(), sender: "maya", text: replyText },
          ]);
          showToast(replyText);
          await speakNatural(replyText);
          armHotFollowUpWindow();
          if (hotModeRef.current) scheduleHotListen(200);
          return;
        }
        if (classified.needsClarification && classified.clarificationMessage) {
          setPhase("idle");
          commitMessages((previous) => [
            ...previous,
            { id: nextId(), sender: "maya", text: classified.clarificationMessage! },
          ]);
          showToast(classified.clarificationMessage);
          await speakNatural(classified.clarificationMessage);
          return;
        }
      } catch (err) {
        console.error("Local intent classification error:", err);
      }

      const followUp = await handleFollowUpCommand(transcript);
      if (followUp.handled) {
        setPhase("idle");
        if (followUp.message) {
          // Show the fast-path reply in the transcript bubble too, so it is
          // readable even if TTS is blocked.
          commitMessages((previous) => [
            ...previous,
            { id: nextId(), sender: "maya", text: followUp.message },
          ]);
          showToast(followUp.message);
          await speakNatural(followUp.message);
        }
        armHotFollowUpWindow();
        if (hotModeRef.current) scheduleHotListen(200);
        return;
      }

      const context = await getActiveAppContext(true);
      const pkg = context.packageName.trim();
      startTurn(
        transcript,
        pkg ? `[ACTIVE_APP: ${pkg}] ${transcript}` : undefined
      );
    },
    [commitMessages, runTurn, setPhase, showToast, speakNatural]
  );

  /** Closes the duplex mic and hands the UI back to idle. */
  const stopDuplex = useCallback(() => {
    duplexRef.current = false;
    micChunkSentRef.current = false;
    micStream.setVoiceActivityHandler(null);
    micStream.setSilenceHandler(null);
    micStream.setPlaybackState(false);
    micStream.stop();
    liveConversation.stopMic();
    liveUserMsgRef.current = null;
    liveMayaMsgRef.current = null;
    setInterimTranscript("");
    setIsSpeaking(false);
    setPhase("idle");
  }, [setPhase]);

  /**
   * Full-duplex voice: raw 16 kHz PCM goes straight to the warm Live socket,
   * which transcribes the user and answers in the same session — no recognizer
   * round-trip.
   * Returns: "opened" | "cancelled" | "capture-failed"
   * The caller only falls back to Web Speech on "capture-failed".
   */
  const startDuplex = useCallback(async (): Promise<
    "opened" | "cancelled" | "capture-failed"
  > => {
    if (duplexRef.current) return "opened";
    // Claim the mic before the async permission prompt so the hot-listen timer
    // cannot hand the device to Web Speech in between.
    duplexRef.current = true;
    micChunkSentRef.current = false;
    // Resume the TTS audio context from this user gesture so reply audio plays.
    geminiPlayer.initContext();

    // Local barge-in: when user speaks while Maya is playing, cut audio instantly
    micStream.setVoiceActivityHandler((rms) => {
      if (duplexRef.current && liveConversation.ready) {
        liveConversation.interrupt();
        // Also send explicit interruption to the Live server
        try {
          liveConversation.session?.sendClientContent({
            turns: [],
            turnComplete: false,
          });
        } catch {
          // Socket may be gone
        }
      }
    });

    const opened = await micStream.start((pcm) => {
      liveConversation.sendMicChunk(pcm);
      micChunkSentRef.current = true;
    });
    if (!opened) {
      duplexRef.current = false;
      setPhase("idle");
      setNotice(
        "Mic permission nahi mili. Phone settings se microphone permission dein." +
          (micStream.lastError ? ` (${micStream.lastError})` : "")
      );
      if (hotModeRef.current) {
        hotModeRef.current = false;
        resumeWakeWordListening();
      }
      return "capture-failed";
    }
    setNotice("Mic chalu ho gaya — boliye…");

    // If no audio chunk reaches Gemini within 3 seconds, mic isn't streaming
    setTimeout(() => {
      if (duplexRef.current && !micChunkSentRef.current) {
        setPhase("idle");
        setNotice("Mic se awaaz nahi ja rahi. Microphone permission check karein.");
        duplexRef.current = false;
        micStream.stop();
        liveConversation.stopMic();
        if (hotModeRef.current) {
          hotModeRef.current = false;
          resumeWakeWordListening();
        }
      }
    }, 3000);
    // The user tapped stop while the permission prompt was open.
    if (!duplexRef.current) {
      micStream.stop();
      return "cancelled";
    }

    const accepted = liveConversation.startMic({
      onInput: (text) => {
        setInterimTranscript(text);
        const id = liveUserMsgRef.current;
        if (id) {
          commitMessages((previous) =>
            previous.map((message) =>
              message.id === id ? { ...message, text } : message
            )
          );
          return;
        }
        const next = nextId();
        liveUserMsgRef.current = next;
        commitMessages((previous) => [
          ...previous,
          { id: next, sender: "user", text },
        ]);
      },
      onStart: () => {
        setIsSpeaking(true);
        setPhase("speaking");
        micStream.setPlaybackState(true);
      },
      onText: (text) => {
        const id = liveMayaMsgRef.current;
        if (id) {
          commitMessages((previous) =>
            previous.map((message) =>
              message.id === id ? { ...message, text } : message
            )
          );
          return;
        }
        const next = nextId();
        liveMayaMsgRef.current = next;
        commitMessages((previous) => [
          ...previous,
          { id: next, sender: "maya", text },
        ]);
      },
      onDone: () => {
        liveUserMsgRef.current = null;
        liveMayaMsgRef.current = null;
        reconnectAttemptsRef.current = 0;
        setInterimTranscript("");
        setIsSpeaking(false);
        micStream.setPlaybackState(false);
        setPhase(duplexRef.current ? "listening" : "idle");
      },
      // Client-side silence detection forces turn end when model VAD misses it
      onSilence: () => {
        liveConversation.endTurn();
      },
      onClosed: () => {
        // A dropped socket is not a reason to end the conversation: recover
        // once while the user is still in hands-free mode, then ask for a tap.
        const shouldRecover = duplexRef.current && hotModeRef.current;
        stopDuplex();
        if (!shouldRecover) return;
        if (reconnectAttemptsRef.current >= 1) {
          setNotice("Voice connection lost. Tap the mic to reconnect.");
          return;
        }
        reconnectAttemptsRef.current += 1;
        setNotice("Reconnecting voice…");
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          if (!hotModeRef.current || duplexRef.current) return;
          void liveConversation
            .prepare(voiceNameFor(voiceRef.current))
            .then(() => {
              if (liveConversation.ready && hotModeRef.current && !duplexRef.current) {
                startListeningRef.current();
              } else if (!liveConversation.ready) {
                setNotice("Voice connection lost. Tap the mic to retry.");
              }
            });
        }, 600);
      },
    });

    if (!accepted) {
      duplexRef.current = false;
      micStream.stop();
      setPhase("idle");
      setNotice("Voice server ready nahi hai. Dobara mic par tap karein.");
      return "cancelled";
    }

    // Client-side silence detection: after 1.5s quiet, force turn end
    micStream.setSilenceHandler(() => {
      liveConversation.endTurn();
    });

    setPhase("listening");
    return "opened";
  }, [commitMessages, setPhase, stopDuplex]);

  const startListening = useCallback(() => {
    // The duplex path owns the mic; Web Speech is disabled.
    if (duplexRef.current) return;
    if (!getGeminiApiKey()) {
      setShowSettings(true);
      return;
    }

    if (phaseRef.current === "processing" || phaseRef.current === "speaking") {
      cancelTurn();
    }
    stopSpokenAudio();
    setNotice(null);

    // Duplex ONLY: Web Speech API fallback is removed.
    if (liveConversation.ready) {
      void startDuplex()
        .then((result) => {
          if (result === "capture-failed") {
            setPhase("idle");
            setNotice("Microphone start nahi hua. Permission check karke dobara try karein.");
            if (hotModeRef.current) {
              hotModeRef.current = false;
              resumeWakeWordListening();
            }
          } else if (result === "cancelled") {
            setPhase("idle");
            setNotice("Voice start cancel hua. Dobara mic par tap karein.");
          }
        })
        .catch((err) => {
          console.error("startDuplex failed:", err);
          setPhase("idle");
          setNotice("Mic start mein error aaya: " + (err?.message || String(err)));
          if (hotModeRef.current) {
            hotModeRef.current = false;
            resumeWakeWordListening();
          }
        });
    } else {
      // Reconnect if the socket dropped
      void liveConversation
        .prepare(voiceNameFor(voiceRef.current))
        .then(() => {
          if (liveConversation.ready) {
            void startDuplex()
              .then((result) => {
                if (result === "capture-failed") {
                  setPhase("idle");
                  setNotice("Microphone start nahi hua. Permission check karke dobara try karein.");
                  if (hotModeRef.current) {
                    hotModeRef.current = false;
                    resumeWakeWordListening();
                  }
                } else if (result === "cancelled") {
                  setPhase("idle");
                  setNotice("Voice start cancel hua. Dobara mic par tap karein.");
                }
              })
              .catch((err) => {
                console.error("startDuplex failed:", err);
                setPhase("idle");
                setNotice("Mic start mein error aaya: " + (err?.message || String(err)));
                if (hotModeRef.current) {
                  hotModeRef.current = false;
                  resumeWakeWordListening();
                }
              });
          } else {
            setPhase("idle");
            const errMsg = liveConversation.connectError;
            setNotice(
              errMsg
                ? "Voice server connect nahi hua: " + errMsg
                : "Voice server connect nahi ho pa raha. Internet check karke dobara try karein."
            );
          }
        })
        .catch((err) => {
          console.error("prepare failed:", err);
          setPhase("idle");
          setNotice(
            "Socket connect mein error: " + (err?.message || String(err))
          );
          if (hotModeRef.current) {
            hotModeRef.current = false;
            resumeWakeWordListening();
          }
        });
    }
  }, [cancelTurn, setPhase, startDuplex]);

  // runTurn is defined before startListening; this ref lets it re-arm the mic.
  startListeningRef.current = startListening;

  const handleMic = useCallback(() => {
    if (duplexRef.current) {
      hotModeRef.current = false;
      stopDuplex();
      clearHotFollowUpWindow();
      resumeWakeWordListening();
      return;
    }

    hotModeRef.current = true;
    hotRetryRef.current = 0;
    reconnectAttemptsRef.current = 0;
    armHotFollowUpWindow();
    unlockAudioPlayback();
    pauseWakeWordListening();

    const wasProcessing = phaseRef.current === "processing" || phaseRef.current === "speaking";
    if (wasProcessing) {
      cancelTurn();
    }
    stopSpokenAudio();

    setNotice("Mic tap hua — connect kar raha hoon…");
    setPhase("listening");
    setIsSpeaking(false);

    startListening();
  }, [cancelTurn, clearHotFollowUpWindow, resumeWakeWordListening, startListening, stopDuplex]);

  const micActive = duplexRef.current || phase === "listening";

  const submitText = async (text: string) => {
    if (!text) return;
    if (!getGeminiApiKey()) {
      setShowSettings(true);
      return;
    }
    // Typing/sending is a user gesture: unlock WebView audio here too.
    unlockAudioPlayback();
    // What was typed carries mood the mic cannot hear.
    recordUserText(text);
    // Skill first: Maya handles simple things herself without an AI turn.
    const skillReply = await runSkill(text);
    if (skillReply) {
      setInterimTranscript("");
      await speakNatural(skillReply);
      return;
    }
    setInterimTranscript("");
    if (duplexRef.current) stopDuplex();
    // Typed input ends the hands-free conversation loop.
    hotModeRef.current = false;
    clearHotFollowUpWindow();
    if (hotListenTimerRef.current) {
      clearTimeout(hotListenTimerRef.current);
      hotListenTimerRef.current = null;
    }
    if (phaseRef.current === "listening" || duplexRef.current) {
      stopDuplex();
    }

    // Local deterministic intent classification for typed input (open/close apps, etc.)
    try {
      const catalog = await loadAppCatalog();
      const classified = classifyLocalIntent(text, catalog);
      if (classified.actionCategory !== "UNKNOWN_ACTION" && classified.action) {
        setPhase("idle");
        const ok = await executeAndroidAction(classified.action);
        const replyText = classified.action.speakText || (ok ? "Action executed successfully." : "Action failed.");
        commitMessages((previous) => [
          ...previous,
          { id: nextId(), sender: "maya", text: replyText },
        ]);
        showToast(replyText);
        await speakNatural(replyText);
        armHotFollowUpWindow();
        if (hotModeRef.current) scheduleHotListen(200);
        return;
      }
      if (classified.needsClarification && classified.clarificationMessage) {
        setPhase("idle");
        commitMessages((previous) => [
          ...previous,
          { id: nextId(), sender: "maya", text: classified.clarificationMessage! },
        ]);
        showToast(classified.clarificationMessage);
        await speakNatural(classified.clarificationMessage);
        return;
      }
    } catch (err) {
      console.error("Local intent classification error:", err);
    }

    startTurn(text);
  };

  const saveSettings = useCallback(
    (payload: SettingsPayload) => {
      writeStored(GEMINI_KEY_STORAGE, payload.geminiKey);
      writeStored(VOICE_API_KEY_STORAGE, payload.voiceKey);
      writeStored(NVIDIA_KEY_STORAGE, payload.nvidiaKey);
      writeStored(VOICE_STORAGE, payload.voice);
      setCurrentMode(payload.mode);
      setCurrentPersona(payload.persona);
      setMode(payload.mode);
      setVoice(payload.voice);
      setPersona(payload.persona);
      // Persona and voice are baked into the socket; rebuild it.
      liveConversation.close();
      void liveConversation.prepare(voiceNameFor(payload.voice));
      setShowSettings(false);
      setNotice(null);
      showToast("Settings saved");
      // Auto-connect broker if API key is present
      if (tradingSkill) {
        tradingSkill.reloadBroker();
        void tradingSkill.connectBroker().then((ok) => {
          if (ok) showToast("Broker connected");
          else showToast("Broker connect failed: " + tradingSkill.getState().lastError);
        });
      }
    },
    [showToast, tradingSkill]
  );

  useEffect(() => {
    return () => {
      turnRef.current += 1;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (actionTimerRef.current) clearTimeout(actionTimerRef.current);
      stopSpokenAudio();
      hotModeRef.current = false;
      clearHotFollowUpWindow();
      if (hotListenTimerRef.current) {
        clearTimeout(hotListenTimerRef.current);
        hotListenTimerRef.current = null;
      }
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      stopDuplex();
      micStream.stop();
      liveConversation.stopMic();
      if (cameraActive) cameraCapture.stop();
      if (watchMode) visionService.stopWatching();
    };
  }, [stopDuplex, cameraActive, watchMode]);

  // Wake word detection — only on native Android.
  useEffect(() => {
    if (!isNativeAndroid()) return;

    // Initialize the native continuous audio VAD pipeline
    void initWakeWordAndVADEngine();

    // Start the background wake-word service.
    startWakeWordService();

    // Listen for wake word events from the native service.
    const cleanup = onWakeWord((detected) => {
      if (detected) {
        // Pause wake word detection so the mic is free for STT.
        pauseWakeWordListening();
        // Immediately put the avatar in the listening state and start STT.
        hotModeRef.current = true;
        hotRetryRef.current = 0;
        armHotFollowUpWindow();
        startListening();
      }
    });

    // Listen for incoming WhatsApp messages via NotificationListenerService
    const notificationCleanup = onWhatsAppMessageReceived((data) => {
      if (data?.sender && data?.message) {
        // Add incoming message to chat history
        const msgId = `msg_${Date.now()}`;
        commitMessages((prev) => [
          ...prev,
          { id: msgId, sender: "maya", text: `${data.sender}: ${data.message}` },
        ]);
        // Optionally speak the message
        void speakNatural(`New message from ${data.sender}: ${data.message}`, false);
      }
      // Check for media attachment
      if (data?.media?.type) {
        void speakNatural(`${data.sender} sent a ${data.media.type}${data.media.hasImage ? " with image" : ""}. Want to see it?`, false);
      }
    });

    // Listen for inbound media attachments
    const mediaCleanup = onWhatsAppMediaReceived((data) => {
      if (data?.sender && data?.media?.type) {
        const msgId = `msg_${Date.now()}`;
        commitMessages((prev) => [
          ...prev,
          { id: msgId, sender: "maya", text: `${data.sender} sent a ${data.media.type}${data.media.hasImage ? " with image" : ""}` },
        ]);
        void speakNatural(`${data.sender} bheji hai ${data.media.type === "image" ? "photo" : data.media.type}. Dekhna hai?`, false);
      }
    });

    return () => {
      cleanup();
      notificationCleanup();
      mediaCleanup();
      // Optionally stop the wake word service when the app unmounts.
      // Commented out to keep the service running in background.
      // stopWakeWordService();
    };
  }, []);

  // Resume wake word listening when Maya finishes speaking (turn returns to idle).
  useEffect(() => {
    if (!isNativeAndroid()) return;
    if (phase === "idle") {
      // While the follow-up window is open the mic belongs to speech
      // recognition; resuming wake-word detection would fight for it.
      if (!hotModeRef.current || !isHotFollowUpWindowActive()) {
        resumeWakeWordListening();
      }
      updateOverlayBubbleState("idle");
    }
  }, [phase]);

  // Sync overlay visual state with phase.
  useEffect(() => {
    if (!isNativeAndroid()) return;
    const stateMap: Record<CharacterVisualState, "idle" | "listening" | "processing" | "speaking"> = {
      idle: "idle",
      listening: "listening",
      processing: "processing",
      speaking: "speaking",
    };
    updateOverlayBubbleState(stateMap[phase]);
  }, [phase]);

  // Mic level polling for waveform visualization
  useEffect(() => {
    if (!duplexRef.current && phase !== "listening") {
      setMicLevel(0);
      return;
    }
    const timer = setInterval(() => {
      // Estimate level from mic stream activity; 0 when silent
      setMicLevel((prev) => {
        const decay = prev * 0.85;
        return duplexRef.current || phase === "listening" ? Math.max(decay, 0.3) : decay;
      });
    }, 100);
    return () => clearInterval(timer);
  }, [duplexRef.current, phase]);

  const assistantStatus =
    notice ||
    (phase === "listening"
      ? "Listening — speak now"
      : phase === "speaking"
        ? "Maya is speaking"
        : phase === "processing"
          ? "Thinking…"
          : "Tap the mic or type below");

  return (
    <div
      className={`relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#000000] text-white select-none maya-mood-${mood.toLowerCase()}`}
    >
      <style>{STAGE_CSS}</style>

      {/* Atmosphere: soft blue light, dark navy base, sparse stars. */}
      <div aria-hidden="true" className="maya-bg pointer-events-none absolute inset-0" />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 top-20 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-950/80 px-4 py-2 text-xs font-medium text-emerald-200 shadow-xl shadow-black/50 backdrop-blur-md"
        >
          <Check size={14} className="text-emerald-400" />
          {toast}
        </div>
      )}

      {/* Header: Memory left */}
      <header className="absolute inset-x-0 top-0 z-30 flex items-center justify-between px-4 pt-[max(0.9rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={() => setShowMemory(true)}
          className="relative rounded-full border border-white/10 bg-[#070b16]/60 p-2.5 text-slate-200 backdrop-blur-xl transition-all hover:border-cyan-300/30 hover:bg-white/10 hover:text-white active:scale-95"
          title="Memory"
          aria-label="Memory"
        >
          <Database size={17} className="text-white" />
        </button>
      </header>

      {/* Full-screen background stage with TalkingAvatar videos */}
      <main className="absolute inset-0 z-0 flex items-center justify-center">
        <TalkingAvatar
          isSpeaking={isSpeaking || phase === "speaking"}
          isListening={phase === "listening"}
          phase={phase}
          animationEnabled={true}
          mood={mood}
          mouthAmplitude={mouthAmplitude}
          currentText={messages.filter((m) => m.sender === "maya").slice(-1)[0]?.text || ""}
        />
      </main>

      {/* Bottom overlay: 3 buttons (Left: Keyboard, Center: Mic, Right: Settings) */}
      <div className="fixed inset-x-0 bottom-0 z-30 w-full px-4 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-1 pointer-events-none">
        <div className="flex w-full items-center justify-between max-w-[270px] mx-auto pointer-events-auto bg-[#070b16]/70 backdrop-blur-xl border border-white/15 rounded-full px-4 py-1.5 shadow-2xl">
          {/* Left: Keyboard Button */}
          <button
            type="button"
            onClick={() => setShowKeyboard(true)}
            aria-label="Open Keyboard"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition-all active:scale-95"
          >
            <Keyboard size={17} strokeWidth={2} />
          </button>

          {/* Center: Mic Button */}
          <button
            type="button"
            onClick={handleMic}
            aria-label={micActive ? "Stop listening" : "Talk to Maya"}
            aria-pressed={micActive}
            className={`maya-mic relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white shadow-lg transition-all active:scale-95 ${
              micActive ? "maya-mic-active bg-cyan-500 animate-pulse" : "bg-gradient-to-tr from-cyan-600 to-blue-500 hover:from-cyan-500 hover:to-blue-400"
            }`}
          >
            {micActive && (
              <span
                aria-hidden="true"
                className="absolute inset-0 animate-ping rounded-full bg-cyan-300/30"
              />
            )}
            <Mic size={20} strokeWidth={2.4} className="relative z-10" />
          </button>

          {/* Right: Settings Button */}
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            aria-label="Open Settings"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition-all active:scale-95"
          >
            <Settings size={17} strokeWidth={2} />
          </button>
        </div>
      </div>

      {/* Keyboard Input Modal */}
      {showKeyboard && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-[#070b16] border border-white/15 rounded-2xl p-4 shadow-2xl flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-cyan-300">Message MAYA</span>
              <button
                type="button"
                onClick={() => setShowKeyboard(false)}
                className="text-slate-400 hover:text-white text-lg font-bold"
              >
                ✕
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!typedText.trim()) return;
                submitText(typedText.trim());
                setTypedText("");
                setShowKeyboard(false);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                placeholder="Type your message to Maya..."
                autoFocus
                className="flex-1 bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={!typedText.trim()}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-cyan-500 text-white hover:bg-cyan-400 disabled:opacity-50 transition-all"
              >
                <Send size={18} />
              </button>
            </form>
          </div>
        </div>
      )}

      {showSettings && (
        <SettingsModal
          initialMode={mode}
          initialVoice={voice}
          onSave={saveSettings}
          onClose={closeSettings}
          initialPersona={persona}
          nativePermissions={nativePermissions}
          onCheckPermissions={() => checkNativePermissions().then(setNativePermissions)}
          onOpenOverlaySettings={openOverlaySettings}
          onOpenAccessibilitySettings={openAccessibilitySettings}
          onRequestBatteryExemption={requestBatteryExemption}
          replyLanguage={replyLanguage}
          onReplyLanguageChange={changeReplyLanguage}
        />
      )}

      <PermissionSetupModal
        isOpen={showPermissionSetup}
        onComplete={() => setShowPermissionSetup(false)}
      />

      {showMemory && (
        <MemoryModal
          memories={getMemories()}
          onClose={() => setShowMemory(false)}
          onDeleteMemory={deleteMemory}
          moodLog={getTodayMoodLog()}
          delay={{
            text: delayTaskText,
            time: delayTaskTime,
            tasks: delayedTasks,
            onTextChange: setDelayTaskText,
            onTimeChange: setDelayTaskTime,
            onAdd: addDelayTask,
            onRemove: removeDelayTask,
          }}
        />
      )}

      {/* Screen Control Panel */}
      {showScreenControl && (
        <ScreenControlPanel
          onClose={() => setShowScreenControl(false)}
          onActionComplete={(action, success) => {
            if (success) {
              showToast(`Screen control: ${action} complete`);
            } else {
              showToast(`Screen control: ${action} failed`);
            }
          }}
        />
      )}
    </div>
  );
}
