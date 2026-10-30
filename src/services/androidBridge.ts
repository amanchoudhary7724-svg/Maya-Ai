/**
 * Android intent bridge: turns a structured assistant reply into a native
 * action (dialer, WhatsApp, Maps, browser) and extracts the spoken part of a
 * JSON reply while it is still streaming.
 *
 * Mobile launches with `location.href`, so Android hands `tel:` / `whatsapp:`
 * to the matching native app. Desktop keeps Maya's tab: web actions open in a
 * new tab, and native-only actions (CALL) are skipped instead of navigating
 * the page away.
 */

import { getGeminiApiKey } from "./geminiService";
import { generateAnimatedWebsite } from "./devAgentService";
import {
  isNativeAndroid,
  saveAndOpenGeneratedWebsite,
  sendToNativeAutomation,
  openAccessibilitySettings,
  openOverlaySettings,
  requestBatteryExemption as requestBatteryOptimizationExemption,
  checkSystemPermissions,
  openAutoStartSettings,
  requestBatteryWhitelist,
} from "./nativeBridge";

export {
  openAccessibilitySettings,
  openOverlaySettings,
  requestBatteryOptimizationExemption,
  checkSystemPermissions,
  openAutoStartSettings,
  requestBatteryWhitelist,
};

export async function requestRecordAudioPermission(): Promise<boolean> {
  return true;
}

export type AssistantIntentType =
  | "CALL"
  | "WHATSAPP"
  | "NAVIGATE"
  | "OPEN_URL"
  | "SEARCH"
  | "TAP"
  | "TYPE"
  | "LAUNCH_APP"
  | "PRESS_HOME"
  | "PRESS_BACK"
  | "OPEN_NOTIFICATIONS"
  | "OPEN_RECENTS"
  | "SCROLL"
  | "TORCH"
  | "VOLUME"
  | "BRIGHTNESS"
  | "BLUETOOTH"
  | "WIFI"
  | "AUTO_FLOW"
  | "WHATSAPP_AUDIO_CALL"
  | "WHATSAPP_VIDEO_CALL"
  | "WHATSAPP_SEND_MEDIA"
  | "WHATSAPP_VOICE_NOTE"
  | "WHATSAPP_SEND_ATTACHMENT"
  | "WHATSAPP_MANAGE_PROFILE"
  | "YOUTUBE_SEARCH_PLAY"
  | "YOUTUBE_PLAY_PAUSE"
  | "YOUTUBE_NEXT_VIDEO"
  | "YOUTUBE_SKIP_AD"
  | "YOUTUBE_SHORTS_SCROLL"
  | "YOUTUBE_LIKE"
  | "YOUTUBE_FULLSCREEN"
  | "GENERATE_AND_UPLOAD_VIDEO"
  | "DEV_AGENT_BUILD_WEBSITE"
  | "SELF_MODIFY"
  | "NONE";

export interface AssistantActionPayload {
  contactName?: string;
  message?: string;
  query?: string;
  phone?: string;
  mediaType?: "photo" | "document" | "video";
  filePath?: string;
  caption?: string;
  durationSec?: number;
  action?: "change" | "remove";
  photoPath?: string;
  [key: string]: unknown;
}

export interface AssistantAction {
  type: AssistantIntentType;
  target?: string;
  payload?: string | AssistantActionPayload;
  /** Screen coordinates for TAP. */
  x?: number;
  y?: number;
  /** Direction for SCROLL: up, down, left, right */
  direction?: "up" | "down" | "left" | "right";
  /** Action for GLOBAL_ACTION: HOME, BACK, RECENTS, NOTIFICATIONS */
  action?: "HOME" | "BACK" | "RECENTS" | "NOTIFICATIONS";
  /** Enable/disable for TORCH */
  enable?: boolean;
  /** Action for VOLUME: up, down, mute, set */
  volumeAction?: "up" | "down" | "mute" | "set";
  /** Volume level (optional, percent for `set`) */
  level?: number;
  speakText: string;
}

/** Multi-action response: either a single action or an array for compound commands. */
export type AssistantResponse = AssistantAction | AssistantAction[];

/** Parses model output into one or more structured actions. */
export function parseAssistantResponse(rawText: string): AssistantResponse {
  const jsonMatch =
    rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/) ||
    rawText.match(/\[[\s\S]*\]/) || // Array first, since object also matches
    rawText.match(/\{[\s\S]*\}/);

  if (jsonMatch) {
    const body = (jsonMatch[1] || jsonMatch[0])
      .replace(/,\s*([}\]])/g, "$1");
    try {
      const parsed = JSON.parse(body);
      // Handle array of actions (multi-command)
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => parseSingleAction(item))
          .filter((a): a is AssistantAction => a !== null);
      }
      // Single action
      const single = parseSingleAction(parsed);
      return single ?? { type: "NONE", speakText: rawText };
    } catch {
      // Malformed JSON: fall through.
    }
  }

  const callMatch = rawText.match(/(?:call|dial)\s+([+\d\s-]{7,15})/i);
  if (callMatch) {
    return {
      type: "CALL",
      target: callMatch[1].trim(),
      speakText: rawText.replace(callMatch[0], "").trim() || "Calling now.",
    };
  }

  return { type: "NONE", speakText: rawText };
}

/** Parses a single action object; returns null if invalid. */
function parseSingleAction(parsed: any): AssistantAction | null {
  // Always extract speakText if present, even for unknown action types
  const speakText = typeof parsed.speakText === "string" ? parsed.speakText : "";
  const type = String(parsed.type || "").toUpperCase() as AssistantIntentType;
  if (!INTENT_TYPES.includes(type)) {
    // Unknown type but we have speakText: return NONE with the extracted speakText
    return speakText ? { type: "NONE", speakText } : null;
  }
  if (typeof parsed.speakText !== "string") {
    return null;
  }
  const payload =
    typeof parsed.payload === "string" ||
    (parsed.payload &&
      typeof parsed.payload === "object" &&
      !Array.isArray(parsed.payload))
      ? (parsed.payload as AssistantAction["payload"])
      : undefined;
  const direction = ["up", "down", "left", "right"].includes(parsed.direction)
    ? (parsed.direction as AssistantAction["direction"])
    : undefined;
  const globalAction = ["HOME", "BACK", "RECENTS", "NOTIFICATIONS"].includes(
    String(parsed.action ?? "").toUpperCase()
  )
    ? (String(parsed.action).toUpperCase() as AssistantAction["action"])
    : undefined;
  const volumeAction = ["up", "down", "mute", "set"].includes(parsed.volumeAction)
    ? (parsed.volumeAction as AssistantAction["volumeAction"])
    : undefined;

  return {
    type,
    speakText: parsed.speakText,
    target: typeof parsed.target === "string" ? parsed.target : undefined,
    payload,
    x: typeof parsed.x === "number" ? parsed.x : undefined,
    y: typeof parsed.y === "number" ? parsed.y : undefined,
    direction,
    action: globalAction,
    enable: typeof parsed.enable === "boolean" ? parsed.enable : undefined,
    volumeAction,
    level: typeof parsed.level === "number" ? parsed.level : undefined,
  };
}

const INTENT_TYPES: AssistantIntentType[] = [
  "CALL",
  "WHATSAPP",
  "NAVIGATE",
  "OPEN_URL",
  "SEARCH",
  "TAP",
  "TYPE",
  "LAUNCH_APP",
  "PRESS_HOME",
  "PRESS_BACK",
  "OPEN_NOTIFICATIONS",
  "OPEN_RECENTS",
  "SCROLL",
  "TORCH",
  "VOLUME",
  "AUTO_FLOW",
  "WHATSAPP_AUDIO_CALL",
  "WHATSAPP_VIDEO_CALL",
  "WHATSAPP_SEND_MEDIA",
  "WHATSAPP_VOICE_NOTE",
  "WHATSAPP_SEND_ATTACHMENT",
  "WHATSAPP_MANAGE_PROFILE",
  "YOUTUBE_SEARCH_PLAY",
  "YOUTUBE_PLAY_PAUSE",
  "YOUTUBE_NEXT_VIDEO",
  "YOUTUBE_SKIP_AD",
  "YOUTUBE_SHORTS_SCROLL",
  "YOUTUBE_LIKE",
  "YOUTUBE_FULLSCREEN",
  "GENERATE_AND_UPLOAD_VIDEO",
  "DEV_AGENT_BUILD_WEBSITE",
  "SELF_MODIFY",
  "NONE",
];

/** Actions the Accessibility Service can run directly inside the APK. */
const NATIVE_ACTION_TYPES: AssistantIntentType[] = [
  "CALL",
  "WHATSAPP",
  "TAP",
  "TYPE",
  "LAUNCH_APP",
  "PRESS_HOME",
  "PRESS_BACK",
  "OPEN_NOTIFICATIONS",
  "OPEN_RECENTS",
  "SCROLL",
  "TORCH",
  "VOLUME",
  "AUTO_FLOW",
  "WHATSAPP_AUDIO_CALL",
  "WHATSAPP_VIDEO_CALL",
  "WHATSAPP_SEND_MEDIA",
  "WHATSAPP_VOICE_NOTE",
  "WHATSAPP_SEND_ATTACHMENT",
  "WHATSAPP_MANAGE_PROFILE",
  "YOUTUBE_SEARCH_PLAY",
  "YOUTUBE_PLAY_PAUSE",
  "YOUTUBE_NEXT_VIDEO",
  "YOUTUBE_SKIP_AD",
  "YOUTUBE_SHORTS_SCROLL",
  "YOUTUBE_LIKE",
  "YOUTUBE_FULLSCREEN",
  "GENERATE_AND_UPLOAD_VIDEO",
  "DEV_AGENT_BUILD_WEBSITE",
];

const isMobileDevice = (): boolean => {
  return (
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && window.innerWidth < 768)
  );
};

/**
 * URL for an intent, or null when it cannot run in this environment. `mobile`
 * is a parameter (not a second detection) so the choice is testable.
 */
export function actionUrlFor(
  action: AssistantAction,
  mobile: boolean
): string | null {
  switch (action.type) {
    case "CALL": {
      if (!mobile || !action.target) return null;
      const cleanNumber = action.target.replace(/[^\d+]/g, "");
      if (cleanNumber.replace(/\D/g, "").length < 7) return null;
      return `tel:${cleanNumber}`;
    }

    case "WHATSAPP": {
      const phone = action.target ? action.target.replace(/\D/g, "") : "";
      const text = encodeURIComponent(typeof action.payload === "string" ? action.payload : "");
      if (phone) {
        return `https://api.whatsapp.com/send?phone=${phone}&text=${text}`;
      }
      return mobile
        ? `whatsapp://send?text=${text}`
        : `https://api.whatsapp.com/send?text=${text}`;
    }

    case "NAVIGATE": {
      if (!action.target) return null;
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        action.target
      )}`;
    }

    case "OPEN_URL": {
      if (!action.target) return null;
      return /^https?:\/\//i.test(action.target)
        ? action.target
        : `https://${action.target}`;
    }

    case "SEARCH": {
      if (!action.payload || typeof action.payload !== "string") return null;
      return `https://www.google.com/search?q=${encodeURIComponent(
        action.payload
      )}`;
    }

    default:
      return null;
  }
}

/** Background actions that can run in parallel without UI focus. */
const BACKGROUND_ACTION_TYPES: AssistantIntentType[] = [
  "TORCH",
  "VOLUME",
  "BRIGHTNESS",
  "BLUETOOTH",
  "WIFI",
];

/** Actions that need foreground/app focus and should run sequentially. */
const FOREGROUND_ACTION_TYPES: AssistantIntentType[] = [
  "CALL",
  "WHATSAPP",
  "WHATSAPP_AUDIO_CALL",
  "WHATSAPP_VIDEO_CALL",
  "WHATSAPP_SEND_MEDIA",
  "WHATSAPP_VOICE_NOTE",
  "WHATSAPP_SEND_ATTACHMENT",
  "WHATSAPP_MANAGE_PROFILE",
  "LAUNCH_APP",
  "AUTO_FLOW",
  "YOUTUBE_SEARCH_PLAY",
  "YOUTUBE_PLAY_PAUSE",
  "YOUTUBE_NEXT_VIDEO",
  "YOUTUBE_SKIP_AD",
  "YOUTUBE_SHORTS_SCROLL",
  "YOUTUBE_LIKE",
  "YOUTUBE_FULLSCREEN",
  "GENERATE_AND_UPLOAD_VIDEO",
  "DEV_AGENT_BUILD_WEBSITE",
  "NAVIGATE",
  "OPEN_URL",
  "SEARCH",
];

/**
 * Executes a single action. Returns true on success.
 */
export async function executeAndroidAction(action: AssistantAction): Promise<boolean> {
  try {
    // The model only sends the brief; the HTML is generated here, then opened.
    if (action.type === "DEV_AGENT_BUILD_WEBSITE") {
      const payloadPrompt =
        typeof action.payload === "object" &&
        action.payload !== null &&
        typeof action.payload.prompt === "string"
          ? action.payload.prompt
          : typeof action.payload === "string"
            ? action.payload
            : "";
      const prompt = action.target?.trim() || payloadPrompt.trim();
      const apiKey = getGeminiApiKey();
      if (!apiKey || !prompt) return false;
      const html = await generateAnimatedWebsite(apiKey, prompt);
      const saved = await saveAndOpenGeneratedWebsite(html);
      return saved.success;
    }

    if (NATIVE_ACTION_TYPES.includes(action.type) && isNativeAndroid()) {
      return await sendToNativeAutomation({
        type: action.type,
        target: action.target,
        payload: action.payload,
        x: action.x,
        y: action.y,
        direction: action.direction,
        action: action.action,
        enable: action.enable,
        volumeAction: action.volumeAction,
        level: action.level,
      });
    }

    const mobile = isMobileDevice();
    const url = actionUrlFor(action, mobile);
    if (!url) return false;

    if (mobile) {
      window.location.href = url;
      return true;
    }

    const tab = window.open(url, "_blank");
    if (tab) tab.opener = null;
    return tab !== null;
  } catch (error) {
    console.error("Action execution failed:", error);
    return false;
  }
}

/**
 * Executes a queue of actions with proper parallelization:
 * - Background actions (torch, volume, brightness, etc.) fire in parallel
 * - Foreground actions (WhatsApp, calls, app launches) run sequentially
 * Returns array of results in order.
 */
export async function executeActionQueue(actions: AssistantAction[]): Promise<boolean[]> {
  const background = actions.filter((a) => BACKGROUND_ACTION_TYPES.includes(a.type));
  const foreground = actions.filter((a) => FOREGROUND_ACTION_TYPES.includes(a.type));
  const other = actions.filter(
    (a) => !BACKGROUND_ACTION_TYPES.includes(a.type) && !FOREGROUND_ACTION_TYPES.includes(a.type)
  );

  // Fire background immediately in parallel
  const bgPromises = background.map((a) => executeAndroidAction(a));

  // Run foreground + other sequentially
  const seqActions = [...foreground, ...other];
  const seqResults: boolean[] = [];
  for (const a of seqActions) {
    seqResults.push(await executeAndroidAction(a));
  }

  const bgResults = await Promise.all(bgPromises);
  return [...bgResults, ...seqResults];
}

/**
 * Reads the `speakText` value out of a JSON reply that is still arriving, so
 * TTS can start before `type` / `target` have finished streaming. Returns the
 * raw text unchanged for normal (non-JSON) conversation.
 */
export function extractSpeakText(raw: string): string {
  let result = raw;
  const keyAt = raw.indexOf('"speakText"');
  if (keyAt >= 0) {
    const colon = raw.indexOf(":", keyAt + 11);
    if (colon < 0) return "";
    const quote = raw.indexOf('"', colon + 1);
    if (quote < 0) return "";
    result = decodePartialString(raw.slice(quote + 1));
  } else {
    const trimmed = raw.trimStart();
    if (trimmed.includes("{") || trimmed.includes("```")) return "";
  }
  return result.replace(/\[(?:MOOD ADAPTER|ACTIVE_APP):[^\]]*\]/gi, "").trim();
}

/** Decodes a JSON string body that may be cut off mid-escape. */
function decodePartialString(source: string): string {
  let out = "";
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '"') break;
    if (char !== "\\") {
      out += char;
      continue;
    }
    const next = source[i + 1];
    if (next === undefined) break;
    if (next === "u") {
      const hex = source.slice(i + 2, i + 6);
      if (hex.length < 4) break;
      const code = Number.parseInt(hex, 16);
      if (Number.isNaN(code)) break;
      out += String.fromCharCode(code);
      i += 5;
      continue;
    }
    const escapes: Record<string, string> = {
      n: "\n",
      r: "\r",
      t: "\t",
      b: "\b",
      f: "\f",
      '"': '"',
      "\\": "\\",
      "/": "/",
    };
    out += escapes[next] ?? next;
    i += 1;
  }
  return out;
}

/**
 * Executes a batch of actions with proper parallelization:
 * - Background actions (torch, volume, brightness, etc.) fire in parallel
 * - Foreground actions (WhatsApp, calls, app launches) run sequentially
 * Returns { succeeded: number; failed: number }.
 */
export async function executeActionBatch(actions: AssistantAction[]): Promise<{ succeeded: number; failed: number }> {
  const background = actions.filter((a) => BACKGROUND_ACTION_TYPES.includes(a.type));
  const foreground = actions.filter((a) => FOREGROUND_ACTION_TYPES.includes(a.type));
  const other = actions.filter(
    (a) => !BACKGROUND_ACTION_TYPES.includes(a.type) && !FOREGROUND_ACTION_TYPES.includes(a.type)
  );

  // Fire background immediately in parallel
  const bgResults = await Promise.allSettled(background.map((a) => executeAndroidAction(a)));
  let succeeded = bgResults.filter((r) => r.status === "fulfilled" && r.value === true).length;
  let failed = bgResults.filter((r) => r.status === "rejected" || r.value === false).length;

  // Run foreground + other sequentially
  const seqActions = [...foreground, ...other];
  for (const action of seqActions) {
    try {
      const ok = await executeAndroidAction(action);
      if (ok) succeeded++; else failed++;
    } catch {
      failed++;
    }
  }
  return { succeeded, failed };
}
