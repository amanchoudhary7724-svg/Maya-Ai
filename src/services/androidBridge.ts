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
  artemisPing,
  artemisDump,
  artemisSnapshot,
  artemisDumpXml,
  artemisTap,
  artemisDoubleTap,
  artemisLongPress,
  artemisSwipe,
  artemisType,
  artemisClear,
  artemisClipboard,
  artemisGlobal,
} from "./nativeBridge";
import { generateCorrelationId, logCorrelation } from "../utils/correlation";
import { executeBrowserAction, type BrowserAction } from "./browserControlService";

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
  | "CLOSE_NAMED_APP"
  | "CLOSE_CURRENT_APP"
  | "RETURN_TO_MAYA"
  | "GO_HOME"
  | "UNKNOWN_COMMAND"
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
  | "NONE"
  | "ARTEMIS_PING"
  | "ARTEMIS_DUMP"
  | "ARTEMIS_SNAPSHOT"
  | "ARTEMIS_DUMP_XML"
  | "ARTEMIS_TAP"
  | "ARTEMIS_DOUBLE_TAP"
  | "ARTEMIS_LONG_PRESS"
  | "ARTEMIS_SWIPE"
  | "ARTEMIS_TYPE"
  | "ARTEMIS_CLEAR"
  | "ARTEMIS_CLIPBOARD"
  | "ARTEMIS_GLOBAL"
  | "BROWSER_OPEN"
  | "BROWSER_SEARCH"
  | "BROWSER_CLICK"
  | "BROWSER_TYPE"
  | "BROWSER_SCROLL"
  | "BROWSER_BACK"
  | "BROWSER_FORWARD"
  | "BROWSER_REFRESH"
  | "BROWSER_NEW_TAB"
  | "BROWSER_CLOSE_TAB"
  | "BROWSER_SWITCH_TAB"
  | "BROWSER_NAVIGATE"
  // Account management
  | "BROWSER_ACCOUNT_CREATE"
  | "BROWSER_ACCOUNT_LOGIN"
  | "BROWSER_ACCOUNT_LOGOUT"
  | "BROWSER_ACCOUNT_SWITCH"
  // Settings control
  | "BROWSER_SETTINGS_OPEN"
  | "BROWSER_SETTINGS_CONTROL"
  // History management
  | "BROWSER_HISTORY_VIEW"
  | "BROWSER_HISTORY_DELETE"
  | "BROWSER_HISTORY_DELETE_RANGE"
  | "BROWSER_HISTORY_DELETE_ALL"
  // Autofill
  | "BROWSER_AUTOFILL_ENABLE"
  | "BROWSER_AUTOFILL_DISABLE"
  | "BROWSER_AUTOFILL_FILL"
  | "BROWSER_AUTOFILL_MANAGE"
  // Copy / paste
  | "BROWSER_COPY"
  | "BROWSER_PASTE"
  | "BROWSER_COPY_SELECTED"
  | "BROWSER_PASTE_TO_FIELD"
  // Form filling
  | "BROWSER_FILL_FORM"
  | "BROWSER_FILL_FIELD"
  | "BROWSER_FORM_SUBMIT"
  // Research
  | "BROWSER_RESEARCH"
  | "BROWSER_RESEARCH_EXTRACT"
  | "BROWSER_RESEARCH_SUMMARIZE"
  // Installed browsers
  | "BROWSER_DETECT_INSTALLED"
  | "BROWSER_LAUNCH_INSTALLED"
  // YouTube automation
  | "OPEN_YOUTUBE"
  | "YOUTUBE_SEARCH"
  | "SEARCH_VIDEO"
  | "PLAY_VIDEO"
  // Phone calling
  | "OPEN_DIALER"
  | "CALL_NUMBER"
  | "CALL_CONTACT"
  | "SEARCH_CONTACT"
  | "END_CALL"
  | "SEARCH_IN_APP"
  | "PLAY_MEDIA";

/** Actions the Accessibility Service can run directly inside the APK. */
const NATIVE_ACTION_TYPES: AssistantIntentType[] = [
  "CALL",
  "WHATSAPP",
  "TAP",
  "TYPE",
  "LAUNCH_APP",
  "CLOSE_NAMED_APP",
  "CLOSE_CURRENT_APP",
  "RETURN_TO_MAYA",
  "GO_HOME",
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
  "ARTEMIS_PING",
  "ARTEMIS_DUMP",
  "ARTEMIS_SNAPSHOT",
  "ARTEMIS_DUMP_XML",
  "ARTEMIS_TAP",
  "ARTEMIS_DOUBLE_TAP",
  "ARTEMIS_LONG_PRESS",
  "ARTEMIS_SWIPE",
  "ARTEMIS_TYPE",
  "ARTEMIS_CLEAR",
  "ARTEMIS_CLIPBOARD",
  "ARTEMIS_GLOBAL",
  // YouTube automation
  "OPEN_YOUTUBE",
  "YOUTUBE_SEARCH",
  "SEARCH_VIDEO",
  "PLAY_VIDEO",
  // Phone calling
  "OPEN_DIALER",
  "CALL_NUMBER",
  "CALL_CONTACT",
  "SEARCH_CONTACT",
  "END_CALL",
  "SEARCH_IN_APP",
  "PLAY_MEDIA",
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
  // YouTube automation
  "OPEN_YOUTUBE",
  "YOUTUBE_SEARCH",
  "SEARCH_VIDEO",
  "PLAY_VIDEO",
  // Phone calling
  "OPEN_DIALER",
  "CALL_NUMBER",
  "CALL_CONTACT",
  "SEARCH_CONTACT",
  "END_CALL",
  "SEARCH_IN_APP",
  "PLAY_MEDIA",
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
      const { generateAnimatedWebsite } = await import("./devAgentService");
      const html = await generateAnimatedWebsite(apiKey, prompt);
      const saved = await saveAndOpenGeneratedWebsite(html);
      return saved.success;
    }

    const startMs = Date.now();

    // Artemis helper actions — route with automatic fallback to Native Accessibility
    if (action.type === "ARTEMIS_PING") {
      const result = await artemisPing();
      console.log(`[Router] ARTEMIS_PING completed in ${Date.now() - startMs}ms (success=${result.success})`);
      return result.success;
    }
    if (action.type === "ARTEMIS_DUMP") {
      const result = await artemisDump();
      if (result.success) {
        console.log(`[Router] ARTEMIS_DUMP completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_DUMP failed or helper unreachable; falling back to native DUMP_SCREEN`);
      return await sendToNativeAutomation({ type: "DUMP_SCREEN" });
    }
    if (action.type === "ARTEMIS_TAP") {
      const x = typeof action.x === "number" ? action.x : 0;
      const y = typeof action.y === "number" ? action.y : 0;
      const result = await artemisTap(x, y);
      if (result.success) {
        console.log(`[Router] ARTEMIS_TAP (${x}, ${y}) completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_TAP failed or helper unreachable; falling back to native TAP`);
      return await sendToNativeAutomation({ type: "TAP", x, y });
    }
    if (action.type === "ARTEMIS_SWIPE") {
      const x1 = typeof action.x === "number" ? action.x : 0;
      const y1 = typeof action.y === "number" ? action.y : 0;
      const x2 = (action.payload && typeof action.payload === "object" && "x2" in action.payload)
        ? (action.payload as any).x2
        : 0;
      const y2 = (action.payload && typeof action.payload === "object" && "y2" in action.payload)
        ? (action.payload as any).y2
        : 0;
      const result = await artemisSwipe(x1, y1, x2, y2);
      if (result.success) {
        console.log(`[Router] ARTEMIS_SWIPE completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_SWIPE failed or helper unreachable; falling back to native SCROLL`);
      const dir = action.direction || "down";
      return await sendToNativeAutomation({ type: "SCROLL", direction: dir });
    }
    if (action.type === "ARTEMIS_TYPE") {
      const text = typeof action.target === "string" ? action.target : "";
      const append = (action.payload && typeof action.payload === "object" && "append" in action.payload)
        ? (action.payload as any).append
        : false;
      const result = await artemisType(text, append);
      if (result.success) {
        console.log(`[Router] ARTEMIS_TYPE completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_TYPE failed or helper unreachable; falling back to native TYPE`);
      return await sendToNativeAutomation({ type: "TYPE", payload: text });
    }
    if (action.type === "ARTEMIS_GLOBAL") {
      const actionName = typeof action.action === "string" ? action.action : "HOME";
      const result = await artemisGlobal(actionName);
      if (result.success) {
        console.log(`[Router] ARTEMIS_GLOBAL (${actionName}) completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_GLOBAL failed or helper unreachable; falling back to native GLOBAL_ACTION`);
      return await sendToNativeAutomation({ type: "GLOBAL_ACTION", action: actionName as any });
    }
    if (action.type === "ARTEMIS_SNAPSHOT") {
      const result = await artemisSnapshot();
      if (result.success) {
        console.log(`[Router] ARTEMIS_SNAPSHOT completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_SNAPSHOT failed or helper unreachable; falling back to native DUMP_SCREEN`);
      return await sendToNativeAutomation({ type: "DUMP_SCREEN" });
    }
    if (action.type === "ARTEMIS_DUMP_XML") {
      const result = await artemisDumpXml();
      if (result.success) {
        console.log(`[Router] ARTEMIS_DUMP_XML completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_DUMP_XML failed or helper unreachable; falling back to native DUMP_SCREEN`);
      return await sendToNativeAutomation({ type: "DUMP_SCREEN" });
    }
    if (action.type === "ARTEMIS_DOUBLE_TAP") {
      const x = typeof action.x === "number" ? action.x : 0;
      const y = typeof action.y === "number" ? action.y : 0;
      const result = await artemisDoubleTap(x, y);
      if (result.success) {
        console.log(`[Router] ARTEMIS_DOUBLE_TAP (${x}, ${y}) completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_DOUBLE_TAP failed or helper unreachable; falling back to native TAP`);
      return await sendToNativeAutomation({ type: "TAP", x, y });
    }
    if (action.type === "ARTEMIS_LONG_PRESS") {
      const x = typeof action.x === "number" ? action.x : 0;
      const y = typeof action.y === "number" ? action.y : 0;
      const duration = (action.payload && typeof action.payload === "object" && "duration" in action.payload)
        ? (action.payload as any).duration
        : 500;
      const result = await artemisLongPress(x, y, duration);
      if (result.success) {
        console.log(`[Router] ARTEMIS_LONG_PRESS (${x}, ${y}) completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_LONG_PRESS failed or helper unreachable; falling back to native TAP`);
      return await sendToNativeAutomation({ type: "TAP", x, y });
    }
    if (action.type === "ARTEMIS_CLEAR") {
      const result = await artemisClear();
      if (result.success) {
        console.log(`[Router] ARTEMIS_CLEAR completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_CLEAR failed or helper unreachable; falling back to native TYPE (empty)`);
      return await sendToNativeAutomation({ type: "TYPE", payload: "" });
    }
    if (action.type === "ARTEMIS_CLIPBOARD") {
      const text = typeof action.target === "string" ? action.target : "";
      const result = await artemisClipboard(text);
      if (result.success) {
        console.log(`[Router] ARTEMIS_CLIPBOARD completed in ${Date.now() - startMs}ms`);
        return true;
      }
      console.warn(`[Router] ARTEMIS_CLIPBOARD failed or helper unreachable`);
      return false;
    }

    // Browser control — real-time human-like browser automation
    const BROWSER_ACTION_TYPES: AssistantIntentType[] = [
      "BROWSER_OPEN",
      "BROWSER_SEARCH",
      "BROWSER_CLICK",
      "BROWSER_TYPE",
      "BROWSER_SCROLL",
      "BROWSER_BACK",
      "BROWSER_FORWARD",
      "BROWSER_REFRESH",
      "BROWSER_NEW_TAB",
      "BROWSER_CLOSE_TAB",
      "BROWSER_SWITCH_TAB",
      "BROWSER_NAVIGATE",
      // Account management
      "BROWSER_ACCOUNT_CREATE",
      "BROWSER_ACCOUNT_LOGIN",
      "BROWSER_ACCOUNT_LOGOUT",
      "BROWSER_ACCOUNT_SWITCH",
      // Settings control
      "BROWSER_SETTINGS_OPEN",
      "BROWSER_SETTINGS_CONTROL",
      // History management
      "BROWSER_HISTORY_VIEW",
      "BROWSER_HISTORY_DELETE",
      "BROWSER_HISTORY_DELETE_RANGE",
      "BROWSER_HISTORY_DELETE_ALL",
      // Autofill
      "BROWSER_AUTOFILL_ENABLE",
      "BROWSER_AUTOFILL_DISABLE",
      "BROWSER_AUTOFILL_FILL",
      "BROWSER_AUTOFILL_MANAGE",
      // Copy / paste
      "BROWSER_COPY",
      "BROWSER_PASTE",
      "BROWSER_COPY_SELECTED",
      "BROWSER_PASTE_TO_FIELD",
      // Form filling
      "BROWSER_FILL_FORM",
      "BROWSER_FILL_FIELD",
      "BROWSER_FORM_SUBMIT",
      // Research
      "BROWSER_RESEARCH",
      "BROWSER_RESEARCH_EXTRACT",
      "BROWSER_RESEARCH_SUMMARIZE",
      // Installed browsers
      "BROWSER_DETECT_INSTALLED",
      "BROWSER_LAUNCH_INSTALLED",
    ];
    if (BROWSER_ACTION_TYPES.includes(action.type)) {
      const result = await executeBrowserAction(action as BrowserAction);
      console.log(`[Router] Browser action ${action.type} completed in ${Date.now() - startMs}ms (success=${result.success})`);
      return result.success;
    }

    if (NATIVE_ACTION_TYPES.includes(action.type) && isNativeAndroid()) {
      const res = await sendToNativeAutomation({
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
      console.log(`[Router] Native action ${action.type} completed in ${Date.now() - startMs}ms (success=${res})`);
      return res;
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
 * Executes a batch of actions: background actions (torch/volume/etc.) run in
 * parallel, foreground actions run sequentially. Returns an array of booleans
 * indicating success per action.
 */
export async function executeActionQueue(
  actions: AssistantAction[]
): Promise<boolean[]> {
  const background: AssistantAction[] = [];
  const foreground: AssistantAction[] = [];

  for (const a of actions) {
    if (BACKGROUND_ACTION_TYPES.includes(a.type)) {
      background.push(a);
    } else {
      foreground.push(a);
    }
  }

  const backgroundResults = await Promise.all(
    background.map((a) => executeAndroidAction(a))
  );
  const foregroundResults: boolean[] = [];
  for (const a of foreground) {
    foregroundResults.push(await executeAndroidAction(a));
  }

  return [...backgroundResults, ...foregroundResults];
}

/**
 * Extracts the spoken text from a streaming JSON reply while it is still
 * being generated. Handles incomplete JSON, fenced code blocks, plain
 * conversation, and strips [VISION_MOOD: ...] tags.
 */
export function extractSpeakText(rawText: string): string {
  // Strip vision mood tags first
  const cleaned = rawText.replace(/\[VISION_MOOD:\s*[^\]]*\]/gi, "").trim();

  // Try to extract speakText from JSON (complete or incomplete streaming JSON).
  // Matches both `"speakText":"value"` and incomplete `"speakText":"value` (no closing quote).
  const speakMatch = cleaned.match(/"speakText"\s*:\s*"([^"]*)"?/);
  if (speakMatch) {
    return speakMatch[1].trim();
  }

  // If there's JSON-like content but no speakText yet, stay silent
  if (cleaned.includes("{") || cleaned.includes("```json")) {
    return "";
  }

  // Plain conversation: return as-is
  return cleaned;
}

/**
 * A single structured action the assistant can request the device to perform.
 */
export interface AssistantAction {
  type: AssistantIntentType;
  target?: string;
  payload?: AssistantActionPayload | string | Record<string, any>;
  speakText?: string;
  x?: number;
  y?: number;
  direction?: "up" | "down" | "left" | "right";
  action?: string;
  enable?: boolean;
  volumeAction?: "up" | "down" | "mute";
  level?: number;
}

/**
 * Free-form payload object carried by an AssistantAction.
 * WhatsApp/media actions use contactName, message, phone, mediaType, filePath, etc.
 */
export interface AssistantActionPayload {
  contactName?: string;
  message?: string;
  phone?: string;
  mediaType?: "photo" | "document" | "video";
  filePath?: string;
  caption?: string;
  query?: string;
  [key: string]: any;
}

/**
 * A model reply may contain a single action or an array of actions.
 */
export type AssistantResponse = AssistantAction | AssistantAction[];

/**
 * Parses a model reply (plain text, fenced JSON, or JSON array) into
 * AssistantAction(s). Unknown action types are downgraded to NONE while
 * preserving any speakText for TTS.
 */
export function parseAssistantResponse(raw: string): AssistantResponse {
  let cleaned = raw.trim();

  // Strip markdown fences
  cleaned = cleaned.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();

  try {
    const parsed = JSON.parse(cleaned);

    if (Array.isArray(parsed)) {
      return parsed.map((entry) => normalizeAction(entry));
    }

    return normalizeAction(parsed);
  } catch {
    // Not JSON — treat as plain conversation
    return {
      type: "NONE",
      speakText: cleaned,
    };
  }
}

function normalizeAction(entry: any): AssistantAction {
  if (!entry || typeof entry !== "object") {
    return { type: "NONE", speakText: String(entry ?? "") };
  }

  const type = entry.type || "NONE";
  const validTypes: Set<string> = new Set([
    "CALL", "WHATSAPP", "NAVIGATE", "OPEN_URL", "SEARCH", "TAP", "TYPE",
    "LAUNCH_APP", "CLOSE_NAMED_APP", "CLOSE_CURRENT_APP", "RETURN_TO_MAYA",
    "GO_HOME", "PRESS_HOME", "PRESS_BACK", "OPEN_NOTIFICATIONS", "OPEN_RECENTS",
    "SCROLL", "TORCH", "VOLUME", "BRIGHTNESS", "BLUETOOTH", "WIFI", "AUTO_FLOW",
    "WHATSAPP_AUDIO_CALL", "WHATSAPP_VIDEO_CALL", "WHATSAPP_SEND_MEDIA",
    "WHATSAPP_VOICE_NOTE", "WHATSAPP_SEND_ATTACHMENT", "WHATSAPP_MANAGE_PROFILE",
    "YOUTUBE_SEARCH_PLAY", "YOUTUBE_PLAY_PAUSE", "YOUTUBE_NEXT_VIDEO",
    "YOUTUBE_SKIP_AD", "YOUTUBE_SHORTS_SCROLL", "YOUTUBE_LIKE",
    "YOUTUBE_FULLSCREEN", "GENERATE_AND_UPLOAD_VIDEO", "DEV_AGENT_BUILD_WEBSITE",
    "SELF_MODIFY", "NONE", "ARTEMIS_PING", "ARTEMIS_DUMP", "ARTEMIS_SNAPSHOT",
    "ARTEMIS_DUMP_XML", "ARTEMIS_TAP", "ARTEMIS_DOUBLE_TAP", "ARTEMIS_LONG_PRESS",
    "ARTEMIS_SWIPE", "ARTEMIS_TYPE", "ARTEMIS_CLEAR", "ARTEMIS_CLIPBOARD",
    "ARTEMIS_GLOBAL", "BROWSER_OPEN", "BROWSER_SEARCH", "BROWSER_CLICK",
    "BROWSER_TYPE", "BROWSER_SCROLL", "BROWSER_BACK", "BROWSER_FORWARD",
    "BROWSER_REFRESH", "BROWSER_NEW_TAB", "BROWSER_CLOSE_TAB",
    "BROWSER_SWITCH_TAB", "BROWSER_NAVIGATE", "BROWSER_ACCOUNT_CREATE",
    "BROWSER_ACCOUNT_LOGIN", "BROWSER_ACCOUNT_LOGOUT", "BROWSER_ACCOUNT_SWITCH",
    "BROWSER_SETTINGS_OPEN", "BROWSER_SETTINGS_CONTROL", "BROWSER_HISTORY_VIEW",
    "BROWSER_HISTORY_DELETE", "BROWSER_HISTORY_DELETE_RANGE",
    "BROWSER_HISTORY_DELETE_ALL", "BROWSER_AUTOFILL_ENABLE",
    "BROWSER_AUTOFILL_DISABLE", "BROWSER_AUTOFILL_FILL",
    "BROWSER_AUTOFILL_MANAGE", "BROWSER_COPY", "BROWSER_PASTE",
    "BROWSER_COPY_SELECTED", "BROWSER_PASTE_TO_FIELD", "BROWSER_FILL_FORM",
    "BROWSER_FILL_FIELD", "BROWSER_FORM_SUBMIT", "BROWSER_RESEARCH",
    "BROWSER_RESEARCH_EXTRACT", "BROWSER_RESEARCH_SUMMARIZE",
    "BROWSER_DETECT_INSTALLED", "BROWSER_LAUNCH_INSTALLED", "OPEN_YOUTUBE",
    "YOUTUBE_SEARCH", "SEARCH_VIDEO", "PLAY_VIDEO", "OPEN_DIALER",
    "CALL_NUMBER", "CALL_CONTACT", "SEARCH_CONTACT", "END_CALL",
    "SEARCH_IN_APP", "PLAY_MEDIA",
  ]);

  if (!validTypes.has(String(type))) {
    return {
      type: "NONE",
      speakText: entry.speakText ?? "",
    };
  }

  return {
    type: type as AssistantIntentType,
    target: entry.target ?? undefined,
    payload: entry.payload ?? undefined,
    speakText: entry.speakText ?? "",
    x: entry.x ?? undefined,
    y: entry.y ?? undefined,
    direction: entry.direction ?? undefined,
    action: entry.action ?? undefined,
    enable: entry.enable ?? undefined,
    volumeAction: entry.volumeAction ?? undefined,
    level: entry.level ?? undefined,
  };
}
