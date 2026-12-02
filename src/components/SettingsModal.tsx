import { useEffect, useState, type FormEvent } from "react";
import { X, ChevronDown } from "lucide-react";
import { getGeminiApiKey } from "../services/geminiService";
import { isNativeAndroid } from "../services/nativeBridge";
import { fetchAvailableNvidiaModels } from "../services/aiProviderService";
import {
  MODES,
  PERSONAS,
  type RelationshipMode,
  type ReplyLanguage,
} from "../services/relationshipService";
import {
  readStored,
  writeStored,
  NVIDIA_KEY_STORAGE,
  VOICE_API_KEY_STORAGE,
  BROKER_TYPE_STORAGE,
  BROKER_API_KEY_STORAGE,
  BROKER_API_SECRET_STORAGE,
  BROKER_ACCESS_TOKEN_STORAGE,
  BROKER_BASE_URL_STORAGE,
  BROKER_MODE_STORAGE,
} from "../utils/storage";
import { LABEL_CLASS, FIELD_CLASS, HINT_CLASS } from "./formClasses";

export type PersonalityMode = Extract<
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

export type VoiceOption = "natural" | "sweet" | "professional";

export const VOICE_OPTIONS: Array<{ id: VoiceOption; label: string }> = [
  { id: "natural", label: "Maya Natural (Female)" },
  { id: "sweet", label: "Sweet / Soft Hindi" },
  { id: "professional", label: "Professional Assistant" },
];

const REPLY_LANGUAGES: Array<{ id: ReplyLanguage; label: string }> = [
  { id: "auto", label: "Auto (match me)" },
  { id: "hinglish", label: "Hinglish" },
  { id: "hindi", label: "Hindi" },
  { id: "english", label: "English" },
];

export interface SettingsPayload {
  geminiKey: string;
  voiceKey: string;
  nvidiaKey: string;
  voice: VoiceOption;
  mode: PersonalityMode;
  persona: string | null;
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

/* ------------------------------------------------------------------ */
/*  Settings — API key + personality mode                              */
/* ------------------------------------------------------------------ */

export function SettingsModal({
  initialMode,
  initialVoice,
  onSave,
  onClose,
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
  initialPersona: string | null;
  nativePermissions: { overlay: boolean; accessibility: boolean; batteryExempt: boolean };
  onCheckPermissions: () => void;
  onOpenOverlaySettings: () => void;
  onOpenAccessibilitySettings: () => void;
  onRequestBatteryExemption: () => void;
  replyLanguage: ReplyLanguage;
  onReplyLanguageChange: (language: ReplyLanguage) => void;
}) {
  const [geminiKey, setGeminiKey] = useState(getGeminiApiKey);
  const [nvidiaKeyState, setNvidiaKeyState] = useState(() =>
    readStored(NVIDIA_KEY_STORAGE)
  );
  const [voiceKey, setVoiceKey] = useState(() =>
    readStored(VOICE_API_KEY_STORAGE)
  );
  const [nvidiaModel, setNvidiaModel] = useState(() =>
    readStored("maya_nvidia_selected_model") || "auto"
  );
  const [nvidiaModelsList, setNvidiaModelsList] = useState<string[]>([]);

  useEffect(() => {
    fetchAvailableNvidiaModels(nvidiaKeyState.trim() || undefined).then(setNvidiaModelsList);
  }, [nvidiaKeyState]);

  const [brokerType, setBrokerType] = useState<"zerodha" | "upstox" | "alpaca" | "paper">("paper");
  const [brokerApiKey, setBrokerApiKey] = useState(readStored(BROKER_API_KEY_STORAGE));
  const [brokerApiSecret, setBrokerApiSecret] = useState(readStored(BROKER_API_SECRET_STORAGE));
  const [brokerAccessToken, setBrokerAccessToken] = useState(readStored(BROKER_ACCESS_TOKEN_STORAGE));
  const [brokerBaseUrl, setBrokerBaseUrl] = useState(readStored(BROKER_BASE_URL_STORAGE));
  const [brokerMode, setBrokerMode] = useState<"paper" | "live">(
    (readStored(BROKER_MODE_STORAGE) as "paper" | "live") || "paper"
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

  const save = (event: FormEvent) => {
    event.preventDefault();
    const key = geminiKey.trim();
    if (!key) return;
    writeStored("maya_nvidia_selected_model", nvidiaModel);

    // Persist broker keys to localStorage
    writeStored(BROKER_TYPE_STORAGE, brokerType);
    writeStored(BROKER_API_KEY_STORAGE, brokerApiKey.trim());
    writeStored(BROKER_API_SECRET_STORAGE, brokerApiSecret.trim());
    writeStored(BROKER_ACCESS_TOKEN_STORAGE, brokerAccessToken.trim());
    writeStored(BROKER_BASE_URL_STORAGE, "");
    writeStored(BROKER_MODE_STORAGE, brokerMode);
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
          </h2>
          <button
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
              Saved on this device. Reserved for a future voice provider;
              not used yet.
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
              Saved on this device. Dynamic model discovery enabled.
            </p>
          </div>

          <div>
            <label htmlFor="maya-nvidia-model" className={LABEL_CLASS}>
              NVIDIA NIM Model Selector
            </label>
            <div className="relative">
              <select
                id="maya-nvidia-model"
                value={nvidiaModel}
                onChange={(event) => setNvidiaModel(event.target.value)}
                className={`${FIELD_CLASS} appearance-none pr-9`}
              >
                <option value="auto">Auto (Best & Latest Free Model)</option>
                {nvidiaModelsList.map((m) => (
                  <option key={m} value={m}>
                    {m}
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

          {/* Broker API Key for Trading */}
          <div>
            <label htmlFor="maya-broker-type" className={LABEL_CLASS}>
              Broker (Trading)
            </label>
            <select
              id="maya-broker-type"
              value={brokerType}
              onChange={(event) =>
                setBrokerType(event.target.value as "zerodha" | "upstox" | "alpaca" | "paper")}
              className={FIELD_CLASS}
            >
              <option value="paper">Paper Trading (No real money)</option>
              <option value="zerodha">Zerodha (Kite Connect)</option>
              <option value="upstox">Upstox</option>
              <option value="alpaca">Alpaca</option>
            </select>
          </div>

          <div>
            <label htmlFor="maya-broker-api-key" className={LABEL_CLASS}>
              Broker API Key
            </label>
            <input
              id="maya-broker-api-key"
              type="password"
              value={brokerApiKey}
              onChange={(event) => setBrokerApiKey(event.target.value)}
              placeholder="Paste your broker API key"
              autoComplete="off"
              spellCheck={false}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label htmlFor="maya-broker-api-secret" className={LABEL_CLASS}>
              Broker API Secret
            </label>
            <input
              id="maya-broker-api-secret"
              type="password"
              value={brokerApiSecret}
              onChange={(event) => setBrokerApiSecret(event.target.value)}
              placeholder="Paste your broker API secret"
              autoComplete="off"
              spellCheck={false}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label htmlFor="maya-broker-access-token" className={LABEL_CLASS}>
              Access Token
            </label>
            <input
              id="maya-broker-access-token"
              type="password"
              value={brokerAccessToken}
              onChange={(event) => setBrokerAccessToken(event.target.value)}
              placeholder="Paste your broker access token"
              autoComplete="off"
              spellCheck={false}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label htmlFor="maya-broker-mode" className={LABEL_CLASS}>
              Mode
            </label>
            <select
              id="maya-broker-mode"
              value={brokerMode}
              onChange={(event) =>
                setBrokerMode(event.target.value as "paper" | "live")}
              className={FIELD_CLASS}
            >
              <option value="paper">Paper (Safe, no real money)</option>
              <option value="live">Live (Real money)</option>
            </select>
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
