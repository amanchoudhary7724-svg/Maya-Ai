import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Database,
  Loader2,
  Settings,
  X,
} from "lucide-react";
import {
  TalkingAvatar,
  type CharacterPhase,
  type CharacterSize,
} from "./components/TalkingAvatar";
import { ControlDock } from "./components/ControlDock";
import PermissionSetupModal from "./components/PermissionSetupModal";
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
  getGeminiApiKey,
  getMayaResponseStream,
  getTtsFailure,
  resetMayaSession,
  streamMayaAudio,
  type ChatHistoryMessage,
} from "./services/geminiService";
import { QuotaExhaustedError } from "./services/aiRouter";
import {
  MODES,
  PERSONAS,
  getCurrentMode,
  setCurrentMode,
  getCurrentPersona,
  setCurrentPersona,
  getReplyLanguage,
  setReplyLanguage,
  type RelationshipMode,
  type ReplyLanguage,
} from "./services/relationshipService";
import { mutateTheme } from "./services/selfModificationService";
import { getMemories, deleteMemory, clearAllMemories, detectAndSaveMemories } from "./services/memoryService";
import { stopSpokenAudio, unlockAudioPlayback } from "./utils/audioUtils";
import { geminiPlayer } from "./services/geminiAudioPlayer";
import { playInstantGreeting } from "./services/instantAudioCache";
import {
  FAST_VOICE_CONFIG,
  liveCanHandle,
  liveConversation,
} from "./services/liveConversationService";
import { micStream } from "./services/micStreamService";
import { startLivePCMStreaming, stopLiveConversation } from "./services/livePCMStream";
import { initWakeWordAndVADEngine } from "./services/nativeMicListener";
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
  whatsAppAudioCall,
  whatsAppVideoCall,
  onWhatsAppMessageReceived,
  onWhatsAppReplySent,
  automateWhatsAppSendMedia,
  automateWhatsAppVoiceNote,
  automateWhatsAppProfile,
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
} from "./services/nativeBridge";
import {
  armHotFollowUpWindow,
  clearHotFollowUpWindow,
  getActiveAppContext,
  handleFollowUpCommand,
  isHotFollowUpWindowActive,
} from "./services/universalContextRouter";
import { getInstantLocalReply } from "./services/fastResponseRouter";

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

type PersonalityMode = Extract<
  RelationshipMode,
  "assistant" | "girlfriend" | "teacher" | "daughter"
>;

const PERSONALITY_MODES: PersonalityMode[] = [
  "assistant",
  "girlfriend",
  "teacher",
  "daughter",
];

const PERSONALITY_OPTIONS = PERSONALITY_MODES.map((id) => {
  const config = MODES.find((mode) => mode.id === id);
  return {
    id,
    label: config?.label ?? id,
    description: config?.description ?? "",
  };
});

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

type VoiceOption = "natural" | "sweet" | "professional";

const VOICE_OPTIONS: Array<{ id: VoiceOption; label: string }> = [
  { id: "natural", label: "Maya Natural (Female)" },
  { id: "sweet", label: "Sweet / Soft Hindi" },
  { id: "professional", label: "Professional Assistant" },
];

const GEMINI_KEY_STORAGE = "maya_gemini_api_key";
const VOICE_API_KEY_STORAGE = "maya_voice_api_key";
const NVIDIA_KEY_STORAGE = "maya_nvidia_api_key";
const VOICE_STORAGE = "maya_selected_voice";
const CHARACTER_SIZE_STORAGE = "maya_character_size";
const ANIMATION_STORAGE = "maya_animation_enabled";
const APPEARANCE_STORAGE = "maya_appearance";

type AppearanceId = "cyan" | "violet" | "emerald" | "rose";

const APPEARANCES: Record<
  AppearanceId,
  { label: string; accent: string; bg: string }
> = {
  cyan: { label: "Cyan", accent: "#22d3ee", bg: "#020b12" },
  violet: { label: "Violet", accent: "#a78bfa", bg: "#0b0716" },
  emerald: { label: "Emerald", accent: "#34d399", bg: "#04120f" },
  rose: { label: "Rose", accent: "#fb7185", bg: "#140711" },
};

const REPLY_LANGUAGES: Array<{ id: ReplyLanguage; label: string }> = [
  { id: "auto", label: "Auto (match me)" },
  { id: "hinglish", label: "Hinglish" },
  { id: "hindi", label: "Hindi" },
  { id: "english", label: "English" },
];

const LABEL_CLASS =
  "mb-1.5 block text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500";
const FIELD_CLASS =
  "w-full rounded-xl border border-zinc-800 bg-zinc-950/60 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500/60 focus:outline-none";
const HINT_CLASS = "mt-1 text-[10px] leading-relaxed text-zinc-600";

/** localStorage can throw (private mode, blocked storage); never crash a render. */
function readStored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStored(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Storage unavailable — the value still applies to this tab's state.
  }
}

function readVoiceOption(): VoiceOption {
  const saved = readStored(VOICE_STORAGE);
  const match = VOICE_OPTIONS.find((option) => option.id === saved);
  return match ? match.id : "natural";
}

function readCharacterSize(): CharacterSize {
  const saved = readStored(CHARACTER_SIZE_STORAGE);
  return saved === "compact" || saved === "medium" ? saved : "large";
}

function readAppearance(): AppearanceId {
  const saved = readStored(APPEARANCE_STORAGE);
  return saved === "violet" || saved === "emerald" || saved === "rose"
    ? saved
    : "cyan";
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

/** Permission badge for Settings Modal (Android-only). */
function PermissionBadge({
  label,
  granted,
  onAction,
  actionLabel,
}: {
  label: string;
  granted: boolean;
  onAction: () => void;
  actionLabel: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <span
          className={`w-2 h-2 rounded-full ${granted ? "bg-emerald-400" : "bg-amber-400"}`}
        />
        <span className="text-sm text-zinc-200">{label}</span>
      </div>
      {!granted && (
        <button
          type="button"
          onClick={onAction}
          className="text-[11px] px-2 py-1 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 transition-colors"
        >
          {actionLabel}
        </button>
      )}
      {granted && (
        <span className="text-[11px] text-emerald-400">Enabled</span>
      )}
    </div>
  );
}

interface SettingsPayload {
  geminiKey: string;
  voiceKey: string;
  nvidiaKey: string;
  voice: VoiceOption;
  mode: PersonalityMode;
  persona: string | null;
}

declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
}

const STAGE_CSS = `
/* Solid single color for video background and UI background — both match. */
.maya-bg {
  background: #000000;
}

/* Two dust layers drifting at different speeds, each twinkling on its own cycle. */
.maya-stars,
.maya-stars::before {
  position: absolute;
  inset: -18%;
  pointer-events: none;
  background-repeat: repeat;
  will-change: transform, opacity;
}
.maya-stars {
  background-image:
    radial-gradient(1.4px 1.4px at 26px 34px, rgba(224, 242, 254, 0.9), transparent),
    radial-gradient(1px 1px at 138px 92px, rgba(165, 243, 252, 0.7), transparent),
    radial-gradient(1.2px 1.2px at 244px 158px, rgba(255, 255, 255, 0.55), transparent),
    radial-gradient(1px 1px at 312px 46px, rgba(186, 230, 253, 0.55), transparent),
    radial-gradient(1px 1px at 72px 214px, rgba(103, 232, 249, 0.5), transparent);
  background-size: 360px 260px;
  opacity: 0.55;
  animation:
    maya-twinkle 7s ease-in-out infinite alternate,
    maya-drift 80s ease-in-out infinite alternate;
}
.maya-stars::before {
  content: "";
  background-image:
    radial-gradient(1px 1px at 60px 70px, rgba(255, 255, 255, 0.5), transparent),
    radial-gradient(1px 1px at 170px 30px, rgba(186, 230, 253, 0.4), transparent),
    radial-gradient(1.5px 1.5px at 100px 150px, rgba(103, 232, 249, 0.35), transparent),
    radial-gradient(1px 1px at 210px 190px, rgba(255, 255, 255, 0.3), transparent);
  background-size: 240px 200px;
  opacity: 0.4;
  animation:
    maya-twinkle 11s ease-in-out infinite alternate-reverse,
    maya-drift-slow 120s ease-in-out infinite alternate;
}
@keyframes maya-twinkle {
  0%, 100% { opacity: 0.32; }
  50% { opacity: 0.62; }
}
@keyframes maya-drift {
  from { transform: translate3d(-2%, -1%, 0); }
  to { transform: translate3d(2%, 1.5%, 0); }
}
@keyframes maya-drift-slow {
  from { transform: translate3d(1.5%, 1%, 0); }
  to { transform: translate3d(-1.5%, -1%, 0); }
}

/* Gentle breathing: vertical float plus a barely-there chest expansion. */
@keyframes maya-breathe {
  0%, 100% { transform: translateY(0) scale(1); }
  50% { transform: translateY(-4px) scale(1.006); }
}
.maya-float { animation: maya-breathe 3.5s ease-in-out infinite; }

.maya-character {
  filter:
    drop-shadow(0 0 12px rgba(34, 211, 238, 0.28))
    drop-shadow(0 16px 28px rgba(0, 0, 0, 0.55));
  -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 96%, transparent 100%);
  mask-image: linear-gradient(to bottom, #000 0%, #000 96%, transparent 100%);
}

/* Speaking: glow pulse on the behind-light (handled by .maya-speaking-glow on wrapper). */
@keyframes maya-speak-glow {
  0%, 100% {
    filter:
      drop-shadow(0 0 10px rgba(34, 211, 238, 0.3))
      drop-shadow(0 16px 28px rgba(0, 0, 0, 0.55));
  }
  50% {
    filter:
      drop-shadow(0 0 26px rgba(34, 211, 238, 0.62))
      drop-shadow(0 16px 28px rgba(0, 0, 0, 0.55));
  }
}
.maya-speaking-glow {
  animation: maya-speak-glow 1.8s ease-in-out infinite;
}

.maya-listening-glow {
  filter:
    drop-shadow(0 0 18px rgba(52, 211, 153, 0.45))
    drop-shadow(0 16px 28px rgba(0, 0, 0, 0.55));
}

/* Floating composer: dark glass, neon accent rim, soft outer bloom. */
.maya-dock {
  border: 1px solid rgba(0, 220, 255, 0.32);
  background: rgba(10, 25, 38, 0.85);
  box-shadow:
    0 0 15px rgba(0, 220, 255, 0.25),
    0 18px 45px -12px rgba(0, 0, 0, 0.85),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
}
.maya-mic,
.maya-send {
  background: linear-gradient(
    145deg,
    color-mix(in srgb, var(--accent-color, #22d3ee) 92%, #fff 8%),
    color-mix(in srgb, var(--accent-color, #22d3ee) 76%, #000 24%)
  );
  box-shadow:
    0 0 18px -2px color-mix(in srgb, var(--accent-color, #22d3ee) 60%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.4);
}
.maya-send:disabled {
  box-shadow: none;
}
@keyframes maya-mic-pulse {
  0%, 100% {
    box-shadow:
      0 0 0 0 rgba(34, 211, 238, 0.4),
      0 0 18px -2px rgba(34, 211, 238, 0.6),
      inset 0 1px 0 rgba(255, 255, 255, 0.4);
  }
  50% {
    box-shadow:
      0 0 0 9px rgba(34, 211, 238, 0),
      0 0 28px 2px rgba(34, 211, 238, 0.45),
      inset 0 1px 0 rgba(255, 255, 255, 0.4);
  }
}
.maya-mic-active { animation: maya-mic-pulse 1.8s ease-in-out infinite; }

@keyframes maya-wave {
  0%, 100% { transform: scaleY(0.35); }
  50% { transform: scaleY(1); }
}
.maya-wave span {
  display: block;
  width: 3px;
  height: 14px;
  border-radius: 999px;
  background: var(--accent-color, #22d3ee);
  transform-origin: bottom;
  animation: maya-wave 1s ease-in-out infinite;
}
.maya-wave span:nth-child(2) { animation-delay: 0.15s; }
.maya-wave span:nth-child(3) { animation-delay: 0.3s; }
.maya-wave span:nth-child(4) { animation-delay: 0.45s; }

@media (prefers-reduced-motion: reduce) {
  .maya-wave span,
  .maya-mic-active { animation: none; }
  .maya-float,
  .maya-speaking-glow,
  .maya-stars,
  .maya-stars::before { animation: none; }
}
`;

/* ------------------------------------------------------------------ */
/*  Settings — API key + personality mode                              */
/* ------------------------------------------------------------------ */

function SettingsModal({
  initialMode,
  initialVoice,
  onSave,
  onClose,
  overlayEnabled,
  onOverlayToggle,
  initialPersona,
  nativePermissions,
  onCheckPermissions,
  onOpenOverlaySettings,
  onOpenAccessibilitySettings,
  onRequestBatteryExemption,
  replyLanguage,
  onReplyLanguageChange,
}: {
  initialMode: PersonalityMode;
  initialVoice: VoiceOption;
  onSave: (settings: SettingsPayload) => void;
  onClose: () => void;
  overlayEnabled: boolean;
  onOverlayToggle: (enabled: boolean) => void;
  initialPersona: string | null;
  nativePermissions: { overlay: boolean; accessibility: boolean; batteryExempt: boolean };
  onCheckPermissions: () => void;
  onOpenOverlaySettings: () => void;
  onOpenAccessibilitySettings: () => void;
  onRequestBatteryExemption: () => void;
  replyLanguage: ReplyLanguage;
  onReplyLanguageChange: (language: ReplyLanguage) => void;
  nvidiaKey: string;
  onNvidiaKeyChange: (key: string) => void;
}) {
  const [geminiKey, setGeminiKey] = useState(getGeminiApiKey);
  const [nvidiaKeyState, setNvidiaKeyState] = useState(() =>
    readStored(NVIDIA_KEY_STORAGE)
  );
  const [voiceKey, setVoiceKey] = useState(() =>
    readStored(VOICE_API_KEY_STORAGE)
  );
  const [voice, setVoice] = useState<VoiceOption>(initialVoice);
  const [mode, setMode] = useState<PersonalityMode>(initialMode);
  const [persona, setPersona] = useState<string | null>(initialPersona);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const key = geminiKey.trim();
    if (!key) return;
    onSave({
      geminiKey: key,
      voiceKey: voiceKey.trim(),
      nvidiaKey: nvidiaKeyState.trim(),
      voice,
      mode,
      persona,
    });
  };

  const activeDescription =
    PERSONALITY_OPTIONS.find((option) => option.id === mode)?.description ?? "";
    PERSONALITY_OPTIONS.find((option) => option.id === mode)?.description ?? "";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-start sm:justify-end sm:bg-black/40 sm:p-3 sm:pt-16 sm:pr-6"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="max-h-[58dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-3xl border-t border-cyan-300/15 bg-[#080e1c]/95 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 text-zinc-100 shadow-2xl shadow-black/70 backdrop-blur-2xl sm:max-h-[85dvh] sm:max-w-sm sm:rounded-3xl sm:border sm:p-5"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="maya-settings-title"
      >
        <div
          aria-hidden="true"
          className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 sm:hidden"
        />
        <div className="mb-4 flex items-center justify-between">
          <h2 id="maya-settings-title" className="text-base font-semibold">
            Settings
          </h2>          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-white"
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={save} className="space-y-3.5">
          <div>
            <label htmlFor="maya-gemini-key" className={LABEL_CLASS}>
              Gemini API Key
            </label>
            <input
              id="maya-gemini-key"
              type="password"
              value={geminiKey}
              onChange={(event) => setGeminiKey(event.target.value)}
              placeholder="Paste your Gemini key"
              autoComplete="off"
              spellCheck={false}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label htmlFor="maya-voice-key" className={LABEL_CLASS}>
              Voice API Key
              <span className="ml-1 normal-case tracking-normal text-zinc-600">
                Optional
              </span>
            </label>
            <input
              id="maya-voice-key"
              type="password"
              value={voiceKey}
              onChange={(event) => setVoiceKey(event.target.value)}
              placeholder="Paste your voice provider key"
              autoComplete="off"
              spellCheck={false}
              className={FIELD_CLASS}
            />
            <p className={HINT_CLASS}>
              Stored on this device for premium neural voices.
            </p>
          </div>

          <div>
            <label htmlFor="maya-nvidia-key" className={LABEL_CLASS}>
              NVIDIA API Key
              <span className="ml-1 normal-case tracking-normal text-zinc-600">
                Optional
              </span>
            </label>
            <input
              id="maya-nvidia-key"
              type="password"
              value={nvidiaKeyState}
              onChange={(event) => setNvidiaKeyState(event.target.value)}
              placeholder="Paste your NVIDIA key"
              autoComplete="off"
              spellCheck={false}
              className={FIELD_CLASS}
            />
            <p className={HINT_CLASS}>
              Used for NVIDIA AI services and models.
            </p>
          </div>

          <div>
            <label htmlFor="maya-voice-select" className={LABEL_CLASS}>
              Voice
            </label>
            <div className="relative">
              <select
                id="maya-voice-select"
                value={voice}
                onChange={(event) =>
                  setVoice(event.target.value as VoiceOption)
                }
                className={`${FIELD_CLASS} appearance-none pr-9`}
              >
                {VOICE_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={16}
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500"
                aria-hidden="true"
              />
            </div>
          </div>

          {/* Reply language — applied immediately, no Save needed. */}
          <div className="space-y-3 rounded-2xl border border-cyan-300/10 bg-cyan-950/10 p-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-cyan-200/70">
              Language
            </h3>

            <div>
              <label htmlFor="maya-reply-language" className={LABEL_CLASS}>
                Reply language
              </label>
              <div className="relative">
                <select
                  id="maya-reply-language"
                  value={replyLanguage}
                  onChange={(event) =>
                    onReplyLanguageChange(event.target.value as ReplyLanguage)
                  }
                  className={`${FIELD_CLASS} appearance-none pr-9`}
                >
                  {REPLY_LANGUAGES.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={16}
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>

          <div>
            <span className={LABEL_CLASS}>Personality</span>
            <div
              className="grid grid-cols-3 gap-1.5"
              role="radiogroup"
              aria-label="Personality mode"
            >
              {PERSONALITY_OPTIONS.map((option) => {
                const active = option.id === mode;
                return (
                  <label
                    key={option.id}
                    className={`cursor-pointer rounded-xl border px-2 py-2 text-center text-[11px] font-medium transition-colors ${
                      active
                        ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                        : "border-zinc-800 bg-zinc-950/40 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                    }`}
                  >
                    <input
                      type="radio"
                      name="maya-personality"
                      value={option.id}
                      checked={active}
                      onChange={() => setMode(option.id)}
                      className="sr-only"
                    />
                    {option.label}
                  </label>
                );
              })}
            </div>
            <p className="mt-1.5 min-h-[1.75rem] text-[11px] leading-relaxed text-zinc-500">
              {activeDescription}
            </p>
          </div>

          {/* Persona Selector */}
          <div>
            <span className={LABEL_CLASS}>Persona (Tone)</span>
            <div className="relative">
              <select
                value={persona ?? ""}
                onChange={(e) => setPersona(e.target.value || null)}
                className={`${FIELD_CLASS} appearance-none pr-9`}
              >
                <option value="">None (Mode Default)</option>
                {Object.keys(PERSONAS).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
              <ChevronDown
                size={16}
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500"
                aria-hidden="true"
              />
            </div>
            <p className={HINT_CLASS}>
              Optional tone overlay. Personality mode sets identity; persona sets flavor.
            </p>
          </div>

          {/* Native Android Permissions Card */}
          {isNativeAndroid() && (
            <div className="rounded-xl border border-zinc-700 bg-zinc-900/50 p-3">
              <h3 className="text-sm font-medium text-zinc-200 mb-2">
                Android System Permissions
              </h3>
              <div className="space-y-2">
                <PermissionBadge
                  label="Overlay Permission"
                  granted={nativePermissions.overlay}
                  onAction={onOpenOverlaySettings}
                  actionLabel="Enable"
                />
                <PermissionBadge
                  label="Accessibility Service"
                  granted={nativePermissions.accessibility}
                  onAction={onOpenAccessibilitySettings}
                  actionLabel="Enable"
                />
                <PermissionBadge
                  label="Battery Optimization Exemption"
                  granted={nativePermissions.batteryExempt}
                  onAction={onRequestBatteryExemption}
                  actionLabel="Request"
                />
              </div>
              <button
                type="button"
                onClick={onCheckPermissions}
                className="mt-2 text-[11px] text-indigo-400 hover:text-indigo-300"
              >
                Refresh Status
              </button>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl bg-zinc-800 px-4 py-2.5 text-sm text-zinc-300 transition-colors hover:bg-zinc-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!geminiKey.trim()}
              className="flex-1 rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Save
            </button>
          </div>
        </form>
      </div>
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
  const [nvidiaKey, setNvidiaKey] = useState(() =>
    readStored(NVIDIA_KEY_STORAGE)
  );
  const [showMemory, setShowMemory] = useState(false);
  const [delayTaskText, setDelayTaskText] = useState("");
  const [delayTaskTime, setDelayTaskTime] = useState("");
  const [delayedTasks, setDelayedTasks] = useState<Array<{id: string; text: string; time: string}>>([]);
  const [showPermissionSetup, setShowPermissionSetup] = useState(false);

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
  // Speak helpers stay stable across renders; this ref keeps them on the
  // current voice without re-registering native listeners.
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const [replyLanguage, setReplyLanguageState] =
    useState<ReplyLanguage>(getReplyLanguage);
  const [toast, setToast] = useState<string | null>(null);
  const [overlayEnabled, setOverlayEnabled] = useState(() =>
    readStored("maya_overlay_enabled") === "true"
  );
  const [persona, setPersona] = useState(() => getCurrentPersona());
  const [nativePermissions, setNativePermissions] = useState<{
    overlay: boolean;
    accessibility: boolean;
    batteryExempt: boolean;
  }>({ overlay: false, accessibility: false, batteryExempt: false });
  const closeSettings = useCallback(() => setShowSettings(false), []);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    resetMayaSession();
  }, []);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const messagesRef = useRef<ChatMessage[]>([]);
  const [phase, setPhaseState] = useState<CharacterVisualState>("idle");
  const phaseRef = useRef<CharacterVisualState>("idle");
  // True from the first audible TTS packet until the reply finishes.
  const [isSpeaking, setIsSpeaking] = useState(false);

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
      resetMayaSession();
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

  // Build the audio context and open the Live socket during idle load: both
  // cost a one-time setup that would otherwise land inside the first greeting.
  useEffect(() => {
    geminiPlayer.prepareContext();
    void liveConversation.prepare(voiceNameFor(voiceRef.current));
  }, []);

  // Check native permissions on mount.
  useEffect(() => {
    if (!isNativeAndroid()) return;
    checkNativePermissions().then(setNativePermissions);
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
      // Greetings live in memory; only unknown text pays a TTS round-trip.
      const instant = playInstantGreeting(clean, () => {
        spoke = true;
        if (manageAvatar) {
          setPhase("speaking");
          setIsSpeaking(true);
        }
      });
      if (!instant) {
        try {
          for await (const pcm of streamMayaAudio(clean, undefined, voiceNameFor(voiceRef.current))) {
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
      }

      if (spoke) await geminiPlayer.waitForDrain();
      // A new turn or a tap on the mic may own the stage by now; only release
      // the avatar if this reply is still the one speaking.
      if (manageAvatar && phaseRef.current === "speaking") {
        setIsSpeaking(false);
        setPhase("idle");
      }
      return spoke;
    },
    [setPhase]
  );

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

      const ttsVoice = voiceNameFor(voice);
      // Keep the socket warm for this turn or the next one; a dropped socket is
      // reopened in the background without blocking the reply.
      void liveConversation.prepare(ttsVoice);

      // Live fast path: one warm socket turns the text into speech directly, so
      // the turn costs no chat request and no TTS request. Any failure falls
      // through to the HTTP pipeline below.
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
      const armAction = () => {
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

          for (const a of whatsappActions) {
            void handleWhatsAppAction(a.type, a.payload, a.target);
          }

          if (otherActions.length > 0) {
            await executeActionQueue(otherActions);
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
        if (error instanceof QuotaExhaustedError) {
          setNotice("Gemini quota khatam. Settings me apni API key update karein.");
          setShowSettings(true);
        } else {
          setNotice("Maya se connect nahi ho paya. Connection check karke try karein.");
        }
      });
    },
    [runTurn, setPhase]
  );

  /**
   * Voice entry point: try the zero-latency in-app fast path first, then send
   * the normal prompt enriched with the foreground package.
   */
  const handleFinalTranscript = useCallback(
    async (transcript: string) => {
      hotRetryRef.current = 0;
      armHotFollowUpWindow();

      // Persist any personal fact after the turn, off the speech path.
      setTimeout(() => detectAndSaveMemories(transcript), 0);

      // Bare greetings never wait on a network round-trip.
      const greeting = getInstantLocalReply(transcript);
      if (greeting) {
        commitMessages((previous) => [
          ...previous,
          { id: nextId(), sender: "user", text: transcript },
          { id: nextId(), sender: "maya", text: greeting },
        ]);
        setPhase("idle");
        void speakNatural(greeting).then((spoke) => {
          if (!spoke) {
            const failure = getTtsFailure();
            if (failure) setNotice(failure);
          }
          armHotFollowUpWindow();
          if (hotModeRef.current) scheduleHotListen(200);
        });
        return;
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
    [commitMessages, startTurn, scheduleHotListen, setPhase, showToast, speakNatural]
  );

  /** Closes the duplex mic and hands the UI back to idle. */
  const stopDuplex = useCallback(() => {
    duplexRef.current = false;
    micStream.setVoiceActivityHandler(null);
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

    const opened = await micStream.start((pcm) =>
      liveConversation.sendMicChunk(pcm)
    );
    if (!opened) {
      duplexRef.current = false;
      return "capture-failed";
    }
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
      return "cancelled";
    }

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
      void startDuplex().then((result) => {
        if (result === "capture-failed") {
          setPhase("idle");
          setNotice("Couldn't start the microphone. Try again.");
          if (hotModeRef.current) {
            hotModeRef.current = false;
            resumeWakeWordListening();
          }
        }
      });
    } else {
      // Reconnect if the socket dropped
      void liveConversation.prepare(voiceNameFor(voiceRef.current)).then(() => {
        if (liveConversation.ready) startDuplex();
      });
    }
  }, [cancelTurn, setPhase, startDuplex]);

  // runTurn is defined before startListening; this ref lets it re-arm the mic.
  startListeningRef.current = startListening;

  const handleMic = useCallback(() => {
    if (duplexRef.current) {
      hotModeRef.current = false;
      stopLiveConversation();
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

    if (phaseRef.current === "processing" || phaseRef.current === "speaking") {
      cancelTurn();
    }
    stopSpokenAudio();

    startListening();
  }, [cancelTurn, clearHotFollowUpWindow, resumeWakeWordListening, startListening, stopDuplex]);

  const submitText = (text: string) => {
    if (!text) return;
    if (!getGeminiApiKey()) {
      setShowSettings(true);
      return;
    }
    // Typing/sending is a user gesture: unlock WebView audio here too.
    unlockAudioPlayback();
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

    // Greetings answer locally: text first, TTS in the background.
    const greeting = getInstantLocalReply(text);
    if (greeting) {
      commitMessages((previous) => [
        ...previous,
        { id: nextId(), sender: "user", text },
        { id: nextId(), sender: "maya", text: greeting },
      ]);
      setPhase("idle");
      void speakNatural(greeting);
      return;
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
      resetMayaSession();
      setMode(payload.mode);
      setVoice(payload.voice);
      setPersona(payload.persona);
      setNvidiaKey(payload.nvidiaKey);
      // Persona and voice are baked into the socket; rebuild it.
      liveConversation.close();
      void liveConversation.prepare(voiceNameFor(payload.voice));
      setShowSettings(false);
      setNotice(null);
      showToast("Settings saved");
    },
    [showToast]
  );

  // App start hote hi mic auto-activate karne ki koshish karein
  useEffect(() => {
    let isMounted = true;

    const initAlwaysOnVoice = async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        return;
      }
      try {
        console.log("[Maya] Initializing Always-On Voice...");
        await startLivePCMStreaming();
      } catch (err) {
        console.warn("[Maya] Mic auto-start waiting for user interaction or permissions:", err);
      }
    };

    void initAlwaysOnVoice();

    return () => {
      isMounted = false;
    };
  }, []);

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
    };
  }, [stopDuplex]);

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
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#000000] text-white select-none">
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



      {/* Header: Memory left, Settings right */}
      <header className="absolute inset-x-0 top-0 z-30 flex items-center justify-between px-4 pt-[max(0.9rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={() => setShowSettings(true)}
          className="relative rounded-full border border-white/10 bg-[#070b16]/60 p-2.5 text-slate-200 backdrop-blur-xl transition-all hover:border-cyan-300/30 hover:bg-white/10 hover:text-white active:scale-95"
          title="Settings"
          aria-label="Settings"
        >
          <Settings size={17} className="text-white" />
        </button>
      </header>

      {/* Header: Memory left, Settings right */}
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
        <button
          type="button"
          onClick={() => setShowSettings(true)}
          className="relative rounded-full border border-white/10 bg-[#070b16]/60 p-2.5 text-slate-200 backdrop-blur-xl transition-all hover:border-cyan-300/30 hover:bg-white/10 hover:text-white active:scale-95"
          title="Settings"
          aria-label="Settings"
        >
          <Settings size={17} className="text-white" />
        </button>
      </header>

      {/* Center stage: the character sits in the middle of the screen. */}
      <main className="relative z-10 flex min-h-0 w-full flex-1 items-center justify-center px-3 sm:px-6">
        <TalkingAvatar
          isSpeaking={isSpeaking}
          isListening={phase === "listening"}
          phase={phase}
          animationEnabled={true}
        />
      </main>

      {/* Floating mic + text composer. */}
      <ControlDock
        onSendMessage={submitText}
        onMicClick={handleMic}
        statusText={assistantStatus}
        isListening={phase === "listening"}
        isSpeaking={isSpeaking}
        micActive={duplexRef.current || phase === "listening"}
        draftTranscript={interimTranscript}
      />

      {showSettings && (
        <SettingsModal
          initialMode={mode}
          initialVoice={voice}
          onSave={saveSettings}
          onClose={closeSettings}
          overlayEnabled={overlayEnabled}
          onOverlayToggle={setOverlayEnabled}
          initialPersona={persona}
          nativePermissions={nativePermissions}
          onCheckPermissions={() => checkNativePermissions().then(setNativePermissions)}
          onOpenOverlaySettings={openOverlaySettings}
          onOpenAccessibilitySettings={openAccessibilitySettings}
          onRequestBatteryExemption={requestBatteryExemption}
          replyLanguage={replyLanguage}
          onReplyLanguageChange={changeReplyLanguage}
          nvidiaKey={nvidiaKey}
          onNvidiaKeyChange={setNvidiaKey}
        />
      )}

      <PermissionSetupModal
        isOpen={showPermissionSetup}
        onComplete={() => setShowPermissionSetup(false)}
      />

      {showMemory && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-start sm:justify-end sm:bg-black/40 sm:p-3 sm:pt-16 sm:pr-6"
          onClick={() => setShowMemory(false)}
          role="presentation"
        >
          <div
            className="max-h-[58dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-3xl border-t border-cyan-300/15 bg-[#080e1c]/95 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 text-zinc-100 shadow-2xl shadow-black/70 backdrop-blur-2xl sm:max-h-[85dvh] sm:max-w-sm sm:rounded-3xl sm:border sm:p-5"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="maya-memory-title"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 sm:hidden" />
            <div className="mb-4 flex items-center justify-between">
              <h2 id="maya-memory-title" className="text-base font-semibold">
                Memory Bank
              </h2>
              <button
                type="button"
                onClick={() => setShowMemory(false)}
                className="rounded-full p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-white"
                aria-label="Close memory"
              >
                <X size={18} />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {getMemories().map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between p-2 rounded-lg bg-zinc-900/50 border border-zinc-800"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-mono text-zinc-600 uppercase">
                      {m.category}
                    </span>
                    <span className="flex-1 truncate">{m.fact}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteMemory(m.id)}
                    className="text-zinc-500 hover:text-red-400 text-[10px]"
                    aria-label="Delete memory"
                  >
                    ✕
                  </button>
                </div>
              ))}
              {getMemories().length === 0 && (
                <p className="text-[11px] text-zinc-600 text-center py-4">
                  No memories stored yet.
                </p>
              )}
              <p className={HINT_CLASS}>
                {getMemories().length} memories stored. Auto-extracted from
                conversation.
              </p>

              {/* Delay Task */}
              <div className="mt-4 pt-4 border-t border-zinc-800">
                <span className={LABEL_CLASS}>Delay Task</span>
                <div className="flex gap-2 mt-2">
                  <input
                    type="text"
                    value={delayTaskText}
                    onChange={(e) => setDelayTaskText(e.target.value)}
                    placeholder="Task text"
                    className="flex-1 px-2 py-1.5 rounded bg-zinc-900/50 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400"
                  />
                  <input
                    type="time"
                    value={delayTaskTime}
                    onChange={(e) => setDelayTaskTime(e.target.value)}
                    className="px-2 py-1.5 rounded bg-zinc-900/50 border border-zinc-800 text-xs text-white focus:outline-none focus:border-cyan-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!delayTaskText.trim() || !delayTaskTime) return;
                      setDelayedTasks((prev) => [
                        ...prev,
                        {
                          id: Date.now().toString(),
                          text: delayTaskText.trim(),
                          time: delayTaskTime,
                        },
                      ]);
                      setDelayTaskText("");
                      setDelayTaskTime("");
                    }}
                    className="px-3 py-1.5 rounded bg-cyan-400 text-xs text-black font-medium hover:bg-cyan-300 focus:outline-none"
                  >
                    Add
                  </button>
                </div>
                {delayedTasks.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {delayedTasks.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between p-1.5 rounded bg-zinc-900/50 border border-zinc-800 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-zinc-400">{t.time}</span>
                          <span className="text-white truncate">{t.text}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setDelayedTasks((prev) =>
                              prev.filter((x) => x.id !== t.id)
                            )
                          }
                          className="text-zinc-500 hover:text-red-400"
                          aria-label="Delete delay task"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
