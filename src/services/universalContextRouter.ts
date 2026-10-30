// Universal screen-context router.
//
// Keeps an 8-second "hot follow-up" window open after a voice command and
// executes common in-app follow-ups (YouTube search/next, WhatsApp type/send,
// call speaker/end) directly through the Accessibility Service, without an
// LLM round-trip. Anything it cannot handle falls through to the normal AI
// path, enriched with the foreground package.

import {
  clickInCurrentScreen,
  endCall,
  fastYouTubeAction,
  getCallState,
  getForegroundAppContext,
  isNativeAndroid,
  toggleSpeakerphone,
  typeInCurrentScreen,
  youTubeNextVideo,
  youTubePlayPause,
  youTubeSkipAd,
} from "./nativeBridge";

export const HOT_FOLLOW_UP_WINDOW_MS = 8000;

export interface ActiveAppContext {
  packageName: string;
  activityName: string;
}

export interface FollowUpResult {
  handled: boolean;
  message: string;
}

let hotWindowExpiresAt = 0;
let activeContext: ActiveAppContext = { packageName: "", activityName: "" };
let contextExpiresAt = 0;

const notHandled = (): FollowUpResult => ({ handled: false, message: "" });

/** Opens (or refreshes) the 8-second follow-up listening window. */
export function armHotFollowUpWindow(): void {
  hotWindowExpiresAt = Date.now() + HOT_FOLLOW_UP_WINDOW_MS;
}

export function isHotFollowUpWindowActive(): boolean {
  return Date.now() < hotWindowExpiresAt;
}

export function clearHotFollowUpWindow(): void {
  hotWindowExpiresAt = 0;
}

/** Returns the current foreground app, cached for the hot-window duration. */
export async function getActiveAppContext(
  forceRefresh = false
): Promise<ActiveAppContext> {
  if (!isNativeAndroid()) return { packageName: "", activityName: "" };
  if (!forceRefresh && Date.now() < contextExpiresAt) return activeContext;

  const context = await getForegroundAppContext();
  if (context.packageName) {
    activeContext = context;
    contextExpiresAt = Date.now() + HOT_FOLLOW_UP_WINDOW_MS;
  }
  return context;
}

/**
 * Tries to handle a short follow-up against the app that is currently in the
 * foreground. Returns `handled: false` when the normal AI path should run.
 */
export async function handleFollowUpCommand(
  userSpeech: string
): Promise<FollowUpResult> {
  const speech = userSpeech.trim();
  if (!speech || !isNativeAndroid()) return notHandled();

  const context = await getActiveAppContext(true);
  const pkg = context.packageName.toLowerCase();
  if (!pkg) return notHandled();

  armHotFollowUpWindow();

  const youtube = await handleYouTube(pkg, speech);
  if (youtube) return youtube;

  const messaging = await handleMessaging(pkg, speech);
  if (messaging) return messaging;

  const phone = await handlePhone(pkg, speech);
  if (phone) return phone;

  const typing = await handleGenericTyping(speech);
  if (typing) return typing;

  return notHandled();
}

async function handleYouTube(
  pkg: string,
  speech: string
): Promise<FollowUpResult | null> {
  if (!pkg.includes("youtube")) return null;

  if (/^(?:skip(?:\s+ad)?|ad\s+skip|स्किप|विज्ञापन\s+हटाओ)(?:\s+please)?[.!]?$/i.test(speech)) {
    const result = await youTubeSkipAd();
    return result.success ? { handled: true, message: "Ad skip kar diya" } : null;
  }

  if (/^(?:next(?:\s+video)?|agla(?:\s+video)?|अगला(?:\s+वीडियो)?)(?:\s+please)?[.!]?$/i.test(speech)) {
    const result = await youTubeNextVideo();
    return result.success ? { handled: true, message: "Next video" } : null;
  }

  if (/^(?:play|pause|resume|रोको|चलाओ|फिर\s+चलाओ)[.!]?$/i.test(speech)) {
    const result = await youTubePlayPause();
    return result.success ? { handled: true, message: "Play/pause" } : null;
  }

  const match = speech.match(
    /^(?:search|find|look\s+up|play|सर्च|खोजो|चलाओ|लगाओ)\s+(?:for\s+)?(.+)$/i
  );
  const query = match?.[1]?.trim();
  if (!query) return null;

  const result = await fastYouTubeAction("SEARCH_PLAY", query);
  return result.success
    ? { handled: true, message: `YouTube par search: ${query}` }
    : null;
}

async function handleMessaging(
  pkg: string,
  speech: string
): Promise<FollowUpResult | null> {
  if (
    !pkg.includes("whatsapp") &&
    !pkg.includes("messaging") &&
    !pkg.includes("mms")
  ) {
    return null;
  }

  const typing = speech.match(
    /^(?:type|write|say|likho|likh\s*do|likh|टाइप\s*करो|टाइप|लिखो|लिख\s*दो|कहो|कह\s*दो)\s*[:,]?\s*(.+)$/i
  );
  const text = typing?.[1]?.trim();
  if (text) {
    const result = await typeInCurrentScreen(text);
    return result.success ? { handled: true, message: "Type kar diya" } : null;
  }

  if (
    /^(?:ab\s+|please\s+)?(?:send(?:\s+(?:it|message|kar\s*do))?|भेज\s*(?:दो|दें|दे)|भेजो)[.!]?$/i.test(
      speech
    )
  ) {
    const result = await clickInCurrentScreen(["send", "भेजें", "भेज दो"]);
    return result.success ? { handled: true, message: "Send kar diya" } : null;
  }

  return null;
}

async function handlePhone(
  pkg: string,
  speech: string
): Promise<FollowUpResult | null> {
  const isCallUi =
    pkg.includes("dialer") ||
    pkg.includes("telecom") ||
    pkg.includes("incallui");
  if (!isCallUi) return null;

  if (/speaker|loudspeaker|स्पीकर/i.test(speech)) {
    let enabled: boolean;
    if (/\boff\b|बंद|band/i.test(speech)) {
      enabled = false;
    } else if (/\bon\b|चालू|chalu/i.test(speech)) {
      enabled = true;
    } else {
      const state = await getCallState();
      enabled = !state.speakerphoneOn;
    }

    const result = await toggleSpeakerphone(enabled);
    return result.success
      ? { handled: true, message: enabled ? "Speaker on" : "Speaker off" }
      : null;
  }

  if (
    /end\s+(?:the\s+)?call|hang\s*up|cut\s+(?:the\s+)?call|कॉल\s*(?:काटो|बंद|काट)|फोन\s*रखो|काट\s*दो/i.test(
      speech
    )
  ) {
    const result = await endCall();
    return result.success ? { handled: true, message: "Call end kar diya" } : null;
  }

  return null;
}

async function handleGenericTyping(
  speech: string
): Promise<FollowUpResult | null> {
  const match =
    speech.match(/^(?:type|write)\s+(.+)$/i) ||
    speech.match(/^(?:लिखो|टाइप\s*करो)\s+(.+)$/i);
  const text = match?.[1]?.trim();
  if (!text) return null;

  const result = await typeInCurrentScreen(text);
  return result.success ? { handled: true, message: "Type kar diya" } : null;
}
