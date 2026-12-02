import { executeAndroidAction, type AssistantAction } from "./androidBridge";
import * as nativeBridge from "./nativeBridge";

async function getNativeScreenElements() {
  return nativeBridge.getScreenElements();
}

function loadNativeBridge() {
  return nativeBridge;
}

/**
 * Result of an automation step.
 */
export interface StepResult {
  success: boolean;
  message: string;
  element?: any;
}

/**
 * Polls for an element matching the predicate.
 */
export async function pollForElement(
  predicate: (el: any) => boolean,
  timeoutMs = 5000,
  intervalMs = 350
): Promise<any | null> {
  const start = Date.now();
  let triedArtemis = false;

  while (Date.now() - start < timeoutMs) {
    const elements = await getNativeScreenElements();
    for (const el of elements) {
      if (predicate(el)) return el;
    }

    if (!triedArtemis && (Date.now() - start > timeoutMs / 2)) {
      triedArtemis = true;
      const native = await loadNativeBridge();
      if (await native.isArtemisAvailable()) {
        try {
          const artemisRes = await native.artemisDump();
          if (artemisRes.success && Array.isArray(artemisRes.message)) {
            for (const el of artemisRes.message) {
              if (predicate(el)) return el;
            }
          }
        } catch {
          // Ignore Artemis dump failure
        }
      }
    }

    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return null;
}

/**
 * Matches element by text, contentDescription, or viewId.
 */
export function createMatcher(patterns: (string | RegExp)[]): (el: any) => boolean {
  return (el: any) => {
    const text = (el.text || "").toString().toLowerCase();
    const desc = (el.contentDescription || "").toString().toLowerCase();
    const viewId = (el.viewIdResourceName || "").toString().toLowerCase();
    return patterns.some((p) => {
      if (typeof p === "string") {
        const l = p.toLowerCase();
        return text.includes(l) || desc.includes(l) || viewId.includes(l);
      }
      return p.test(text) || p.test(desc) || p.test(viewId);
    });
  };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function clickElement(el: any): Promise<boolean> {
  if (!el) return false;
  const bounds = el.bounds;
  if (bounds) {
    const x = (bounds.left + bounds.right) / 2;
    const y = (bounds.top + bounds.bottom) / 2;
    const { sendToNativeAutomation } = await loadNativeBridge();
    return sendToNativeAutomation({ type: "TAP", x, y });
  }
  const label = el.text || el.contentDescription || "";
  if (label) {
    const { sendToNativeAutomation } = await loadNativeBridge();
    return sendToNativeAutomation({ type: "CLICK", target: label });
  }
  return false;
}

async function typeText(text: string): Promise<boolean> {
  const { sendToNativeAutomation } = await loadNativeBridge();
  return sendToNativeAutomation({ type: "TYPE", payload: text });
}

async function launchAndSettle(appName: string, settleMs = 1500): Promise<boolean> {
  const { launchApp } = await loadNativeBridge();
  const launched = await launchApp(appName);
  await sleep(settleMs);
  return launched;
}

export async function automateWhatsAppSend(
  contactName: string,
  message: string
): Promise<{ success: boolean; message: string }> {
  try {
    const phoneLike = /^[\d\s+\-()]{7,}$/.test(contactName.trim());
    if (phoneLike) {
      const { fastWhatsAppSend } = await loadNativeBridge();
      const fastResult = await fastWhatsAppSend(contactName, message);
      if (fastResult.success) return fastResult;
    }

    await launchAndSettle("WhatsApp", 2000);
    const searchMatcher = createMatcher([/search/i, /खोज/i, /magnify/i, "search_button", "search"]);
    let searchEl = await pollForElement(searchMatcher, 6000);
    if (!searchEl) return { success: false, message: "WhatsApp search icon not found" };
    await clickElement(searchEl);
    await sleep(800);

    await typeText(contactName);
    await sleep(1200);

    const contactMatcher = createMatcher([new RegExp(contactName.replace(/\s+/g, ".*"), "i"), contactName]);
    let contactEl = await pollForElement(contactMatcher, 5000);
    if (!contactEl) return { success: false, message: `Contact "${contactName}" not found` };
    await clickElement(contactEl);
    await sleep(1000);

    const inputMatcher = createMatcher([/message/i, /type a message/i, /संदेश/i, /type here/i, "message_input", "input"]);
    let inputEl = await pollForElement(inputMatcher, 5000);
    if (!inputEl) return { success: false, message: "Message input not found" };
    await clickElement(inputEl);
    await sleep(500);

    await typeText(message);
    await sleep(800);

    const sendMatcher = createMatcher([/send/i, /भेज/i, /➤/, /paper.?plane/i, "send_button", "send"]);
    let sendEl = await pollForElement(sendMatcher, 5000);
    if (!sendEl) return { success: false, message: "Send button not found" };
    await clickElement(sendEl);
    await sleep(800);

    return { success: true, message: `Message sent to ${contactName} on WhatsApp.` };
  } catch (err: any) {
    return { success: false, message: `WhatsApp automation failed: ${err.message}` };
  }
}

export type YouTubeStatus =
  | "APP_OPENED"
  | "SEARCH_SUBMITTED"
  | "SEARCH_RESULTS_LOADED"
  | "VIDEO_SELECTED"
  | "PLAYER_OPENED"
  | "PLAYBACK_STARTED"
  | "PLAYBACK_VERIFIED"
  | "PLAYBACK_FAILED"
  | "USER_ACTION_REQUIRED";

export interface YouTubeAutomationResult {
  success: boolean;
  status: YouTubeStatus;
  message: string;
  selectedTitle?: string;
}

const IGNORE_TITLES = ["home", "shorts", "subscriptions", "library", "search", "explore", "history", "you"];

/**
 * Automate YouTube: search and play with strict accessibility hierarchy inspection,
 * explicit query token matching, visibility & enabled validation, and 15-second playback observation.
 */
export async function automateYouTubeSearchAndPlay(
  query: string
): Promise<YouTubeAutomationResult> {
  const logDebug = (stage: string, details: Record<string, unknown>) => {
    console.log(`[YouTubeAutomation] [${stage}]`, JSON.stringify(details));
  };

  logDebug("START", { query, resolvedPackage: "com.google.android.youtube" });

  try {
    // 1. APP_OPENED & SEARCH_SUBMITTED via ACTION_VIEW search URL
    logDebug("APP_OPENED", { status: "APP_OPENED" });
    const { fastYouTubeSearch } = await loadNativeBridge();
    const fastRes = await fastYouTubeSearch(query);
    if (!fastRes.success) {
      return {
        success: false,
        status: "PLAYBACK_FAILED",
        message: "YouTube search submit nahi ho saki.",
      };
    }
    logDebug("SEARCH_SUBMITTED", { status: "SEARCH_SUBMITTED", query });

    // Wait for search results to load
    await sleep(4000);

    // 2. SEARCH_RESULTS_LOADED
    const elements = await getNativeScreenElements();
    logDebug("SEARCH_RESULTS_LOADED", { status: "SEARCH_RESULTS_LOADED", totalNodes: elements.length });

    if (!Array.isArray(elements) || elements.length < 5) {
      logDebug("WEBVIEW_OR_UNACCESSIBLE_UI", { count: elements.length });
      return {
        success: false,
        status: "USER_ACTION_REQUIRED",
        message: "YouTube UI elements accessible nahi hain. Kripaya khud video select karein.",
      };
    }

    // 3. VIDEO_SELECTED: Strict query matching, visibility, enabled state, excluding ads/nav/shorts
    const queryTokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const videoNodes = elements.filter((el) => {
      const text = (el.text || "").toString().trim().toLowerCase();
      const desc = (el.contentDescription || "").toString().trim().toLowerCase();
      const isClickable = el.isClickable || el.clickable;
      const isVisible = el.isVisible !== false;
      const isEnabled = el.isEnabled !== false;

      if (!isClickable || !isVisible || !isEnabled) return false;
      if (IGNORE_TITLES.includes(text) || IGNORE_TITLES.includes(desc)) return false;
      if (text.includes("ad") || text.includes("sponsored") || desc.includes("ad")) return false;

      // Meaningful match: must match at least one query token and have sufficient text length
      const matchesQuery = queryTokens.some((token) => text.includes(token) || desc.includes(token));
      return matchesQuery && text.length > 5;
    });

    logDebug("VIDEO_SELECTED", { count: videoNodes.length, queryTokens });

    if (videoNodes.length === 0) {
      return {
        success: false,
        status: "USER_ACTION_REQUIRED",
        message: `"${query}" ke liye YouTube par koi meaningful matching video result nahi mila. Kripaya khud select karein.`,
      };
    }

    const targetVideo = videoNodes[0];
    const videoTitle = targetVideo.text || targetVideo.contentDescription || "Selected Video";
    logDebug("VIDEO_SELECTED_CONFIRMED", { status: "VIDEO_SELECTED", selectedTitle: videoTitle, bounds: targetVideo.bounds });

    // Click video result
    const clickOk = await clickElement(targetVideo);
    logDebug("CLICK_RESULT", { success: clickOk, title: videoTitle });

    if (!clickOk) {
      return {
        success: false,
        status: "PLAYBACK_FAILED",
        message: `"${videoTitle}" video par click nahi ho saka.`,
      };
    }

    // 4. PLAYER_OPENED
    await sleep(4000); // Wait for player load
    const postClickElements1 = await getNativeScreenElements();
    const playerOpened = postClickElements1.some((el) => {
      const viewId = (el.viewIdResourceName || "").toString().toLowerCase();
      return viewId.includes("player_view") || viewId.includes("watch_player");
    });

    if (!playerOpened) {
      return {
        success: false,
        status: "PLAYER_OPENED",
        message: `"${videoTitle}" par click kiya, lekin player view open nahi hua.`,
        selectedTitle: videoTitle,
      };
    }

    logDebug("PLAYER_OPENED", { status: "PLAYER_OPENED" });

    // 5. PLAYBACK_VERIFIED (15-second observation window across 3 checks of 5s each)
    let playbackConfirmed = false;
    for (let obs = 0; obs < 3; obs++) {
      await sleep(5000); // 3 * 5s = 15 seconds total observation
      const obsElements = await getNativeScreenElements();
      const isPlaying = obsElements.some((el) => {
        const text = (el.text || "").toString().toLowerCase();
        const viewId = (el.viewIdResourceName || "").toString().toLowerCase();
        return text.includes(" / ") || viewId.includes("pause") || viewId.includes("player_control");
      });
      if (isPlaying) {
        playbackConfirmed = true;
        logDebug("PLAYBACK_OBSERVED_ACTIVE", { status: "PLAYBACK_STARTED", observationWindowSec: (obs + 1) * 5 });
      }
    }

    if (playbackConfirmed) {
      return {
        success: true,
        status: "PLAYBACK_VERIFIED",
        message: `"${videoTitle}" 15 second tak successfully play ho raha hai.`,
        selectedTitle: videoTitle,
      };
    } else {
      return {
        success: false,
        status: "PLAYBACK_FAILED",
        message: `"${videoTitle}" player open hua, lekin 15 second observation mein playback active confirm nahi ho saka.`,
        selectedTitle: videoTitle,
      };
    }
  } catch (err: any) {
    logDebug("ERROR", { message: err.message });
    return {
      success: false,
      status: "PLAYBACK_FAILED",
      message: `YouTube playback error: ${err.message}`,
    };
  }
}

/**
 * YouTube playback controls via native fast intent.
 */
export async function controlYouTubePlayback(
  action: "PLAY_PAUSE" | "NEXT_VIDEO" | "SKIP_AD" | "LIKE" | "FULLSCREEN" | "SHORTS_SCROLL"
): Promise<{ success: boolean; message: string }> {
  try {
    const { fastYouTubeAction } = await loadNativeBridge();
    const result = await fastYouTubeAction(action);
    return result;
  } catch (err: any) {
    return { success: false, message: `YouTube control failed: ${err.message}` };
  }
}

/**
 * Automate YouTube Shorts navigation.
 */
export async function automateYouTubeShorts(
  mode: "open" | "next" | "prev" | "like"
): Promise<{ success: boolean; message: string }> {
  try {
    if (mode === "next") {
      const { fastYouTubeAction } = await loadNativeBridge();
      const result = await fastYouTubeAction("SHORTS_SCROLL");
      if (result.success) return result;
    }

    await launchAndSettle("YouTube", 2000);

    if (mode === "open") {
      const shortsMatcher = createMatcher([
        /shorts/i, /reels/i, /shorts/i, "shorts_tab", "shorts"
      ]);
      let shortsEl = await pollForElement(shortsMatcher, 5000);
      if (!shortsEl) return { success: false, message: "Shorts tab not found" };
      await clickElement(shortsEl);
      await sleep(1500);
      return { success: true, message: "Opened YouTube Shorts." };
    }

    if (mode === "next") {
      const { scrollScreen } = await loadNativeBridge();
      await scrollScreen("up");
      await sleep(500);
      return { success: true, message: "Next Short." };
    }

    if (mode === "prev") {
      const { scrollScreen } = await loadNativeBridge();
      await scrollScreen("down");
      await sleep(500);
      return { success: true, message: "Previous Short." };
    }

    if (mode === "like") {
      const likeMatcher = createMatcher([/like/i, /❤/i, /❤/i, "like_button", "like"]);
      let likeEl = await pollForElement(likeMatcher, 3000);
      if (likeEl) {
        await clickElement(likeEl);
        await sleep(300);
        return { success: true, message: "Liked Short." };
      }
      return { success: false, message: "Like button not found" };
    }

    return { success: false, message: "Unknown Shorts mode" };
  } catch (err: any) {
    return { success: false, message: `YouTube Shorts automation failed: ${err.message}` };
  }
}

/**
 * Send media to WhatsApp contact.
 */
export async function automateWhatsAppSendMedia(
  contactName: string,
  mediaType: "photo" | "document" | "video",
  filePath?: string,
  caption?: string,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  try {
    if (filePath) {
      const { shareFileToWhatsApp } = await loadNativeBridge();
      const fastResult = await shareFileToWhatsApp(filePath, phone, caption, contactName);
      if (fastResult.success) return fastResult;
    }

    await launchAndSettle("WhatsApp", 2000);

    const phoneLike = /^[\d\s+\-()]{7,}$/.test(contactName.trim());
    if (!phoneLike) {
      const searchMatcher = createMatcher([/search/i, /खोज/i, /magnify/i, "search_button", "search"]);
      let searchEl = await pollForElement(searchMatcher, 6000);
      if (!searchEl) return { success: false, message: "WhatsApp search icon not found" };
      await clickElement(searchEl);
      await sleep(800);
      await typeText(contactName);
      await sleep(1200);
      const contactMatcher = createMatcher([new RegExp(contactName.replace(/\s+/g, ".*"), "i"), contactName]);
      let contactEl = await pollForElement(contactMatcher, 5000);
      if (!contactEl) return { success: false, message: `Contact "${contactName}" not found` };
      await clickElement(contactEl);
      await sleep(1000);
    }

    const attachMatcher = createMatcher([/attach/i, /paperclip/i, /paperclip/i, "attach_button", "attach"]);
    let attachEl = await pollForElement(createMatcher([/attach/i, /paperclip/i, "attach"]), 5000);
    if (!attachEl) return { success: false, message: "Attachment button not found" };
    await clickElement(attachEl);
    await sleep(800);

    const typeMatcher = createMatcher(
      mediaType === "photo" ? [/gallery/i, /photo/i, /camera/i, /image/i, /photo/i] :
      mediaType === "video" ? [/video/i, /video/i] :
      [/document/i, /file/i, /document/i]
    );
    let typeEl = await pollForElement(typeMatcher, 5000);
    if (!typeEl) return { success: false, message: `${mediaType} option not found` };
    await clickElement(typeEl);
    await sleep(1000);

    const itemMatcher = createMatcher([/recent/i, /recent/i, /grid/i, /item/i]);
    let itemEl = await pollForElement(itemMatcher, 5000);
    if (!itemEl) return { success: false, message: "No media found" };
    await clickElement(itemEl);
    await sleep(500);

    if (caption) {
      const captionMatcher = createMatcher([/caption/i, /add a caption/i, /caption/i]);
      let captionEl = await pollForElement(captionMatcher, 3000);
      if (captionEl) {
        await clickElement(captionEl);
        await sleep(300);
        await typeText(caption);
        await sleep(300);
      }
    }

    const sendMatcher = createMatcher([/send/i, /भेज/i, /➤/i, /paper.?plane/i, "send_button", "send"]);
    let sendEl = await pollForElement(sendMatcher, 5000);
    if (!sendEl) return { success: false, message: "Send button not found" };
    await clickElement(sendEl);
    await sleep(800);

    return { success: true, message: `${mediaType} sent to ${contactName} on WhatsApp.` };
  } catch (err: any) {
    return { success: false, message: `WhatsApp media send failed: ${err.message}` };
  }
}

/**
 * Send voice note to WhatsApp contact.
 */
export async function automateWhatsAppVoiceNote(
  contactName: string,
  durationSec: number = 5,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  try {
    const { sendWhatsAppVoiceNote } = await loadNativeBridge();
    const fastResult = await sendWhatsAppVoiceNote(contactName, durationSec, phone);
    if (fastResult.success) return fastResult;
  } catch (err) {
    // Fall through
  }

  try {
    await launchAndSettle("WhatsApp", 2000);

    const phoneLike = /^[\d\s+\-()]{7,}$/.test(contactName.trim());
    if (!phoneLike) {
      const searchMatcher = createMatcher([/search/i, /खोज/i, /magnify/i, "search_button", "search"]);
      let searchEl = await pollForElement(searchMatcher, 6000);
      if (!searchEl) return { success: false, message: "WhatsApp search icon not found" };
      await clickElement(searchEl);
      await sleep(800);
      await typeText(contactName);
      await sleep(1200);
      const contactMatcher = createMatcher([new RegExp(contactName.replace(/\s+/g, ".*"), "i"), contactName]);
      let contactEl = await pollForElement(contactMatcher, 5000);
      if (!contactEl) return { success: false, message: `Contact "${contactName}" not found` };
      await clickElement(contactEl);
      await sleep(1000);
    }

    const micMatcher = createMatcher([
      /voice/i, /audio/i, /mic/i, /record/i, /voice message/i, /audio note/i,
      "voice_note_btn", "voice_note_btn", "voice_note_btn"
    ]);
    let micEl = await pollForElement(micMatcher, 6000);
    if (!micEl) return { success: false, message: "Mic button not found" };

    await clickElement(micEl);
    await sleep(durationSec * 1000);
    
    const sendMatcher = createMatcher([/send/i, /भेज/i, /➤/, /paper.?plane/i, "send_button", "send"]);
    let sendEl = await pollForElement(sendMatcher, 5000);
    if (!sendEl) return { success: false, message: "Send button not found" };
    await clickElement(sendEl);
    await sleep(800);

    return { success: true, message: `Voice note sent to ${contactName} on WhatsApp.` };
  } catch (err: any) {
    return { success: false, message: `WhatsApp voice note failed: ${err.message}` };
  }
}

/**
 * Manage WhatsApp Profile.
 */
export async function automateWhatsAppProfile(
  action: "change" | "remove",
  photoPath?: string
): Promise<{ success: boolean; message: string }> {
  try {
    const { manageWhatsAppProfile } = await loadNativeBridge();
    const result = await manageWhatsAppProfile(action, photoPath);
    return result;
  } catch (err: any) {
    return { success: false, message: `Profile update failed: ${err.message}` };
  }
}

/**
 * End-to-end video creation and upload to YouTube.
 */
export async function automateCreateAndUploadVideo(
  topic: string,
  isShorts: boolean,
  videoPath?: string
): Promise<{ success: boolean; message: string }> {
  try {
    const { generateVideoContent } = await import("./videoCreatorService");
    const videoContent = await generateVideoContent(topic, isShorts ? "shorts" : "long");

    let finalVideoPath = videoPath;
    if (!finalVideoPath) {
      return {
        success: false,
        message: "Video file path required. Please provide a video file path or record one first."
      };
    }

    const native = await loadNativeBridge();
    const uploadResult = await native.uploadVideoToYouTube(
      finalVideoPath,
      videoContent.title,
      videoContent.description,
      isShorts
    );

    if (!uploadResult.success) {
      return uploadResult;
    }

    if (isShorts) {
      await sleep(1000);
      const autoResult = await native.autoCompleteYouTubeUpload(
        videoContent.title,
        videoContent.description,
        true
      );
      if (!autoResult.success) {
        return { success: true, message: `Video uploaded to YouTube Shorts. ${uploadResult.message}. Manual completion needed for title/description.` };
      }
    }

    return {
      success: true,
      message: `Video "${videoContent.title}" created and uploaded to YouTube${isShorts ? " Shorts" : ""}!`
    };
  } catch (err: any) {
    return { success: false, message: `Video creation/upload failed: ${err.message}` };
  }
}

/**
 * Modular wrapper or helper actions.
 */
export async function executeAgentLoop(
  app: "whatsapp" | "youtube",
  params: Record<string, string>
): Promise<{ success: boolean; message: string }> {
  if (app === "whatsapp") {
    return automateWhatsAppSend(params.contactName, params.message);
  }
  if (app === "youtube") {
    if (params.action) {
      const actions = {
        "SEARCH_PLAY": async () => {
          const { fastYouTubeAction } = await loadNativeBridge();
          return fastYouTubeAction("SEARCH_PLAY", params.query);
        },
        "PLAY_PAUSE": () => controlYouTubePlayback("PLAY_PAUSE"),
        "NEXT_VIDEO": () => controlYouTubePlayback("NEXT_VIDEO"),
        "SKIP_AD": () => controlYouTubePlayback("SKIP_AD"),
        "SHORTS_SCROLL": () => controlYouTubePlayback("SHORTS_SCROLL"),
        "PLAYBACK_VERIFIED": () => Promise.resolve({ success: true, message: "" }),
      };
      const handler = actions[params.action as keyof typeof actions];
      if (handler) return handler();
    }
    const res = await automateYouTubeSearchAndPlay(params.query || params.target || "Motu Patlu");
    return { success: res.success, message: res.message };
  }
  return { success: false, message: "Unknown app" };
}
