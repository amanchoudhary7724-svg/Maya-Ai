import { getScreenElements, launchApp, sendToNativeAutomation, fastWhatsAppSend, fastYouTubeSearch, shareFileToWhatsApp, sendWhatsAppVoiceNote, sendWhatsAppAttachment, manageWhatsAppProfile, fastYouTubeAction, scrollScreen, uploadVideoToYouTube, autoCompleteYouTubeUpload } from "./nativeBridge";
import { executeAndroidAction, type AssistantAction } from "./androidBridge";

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
 * Returns the matched element or null on timeout.
 */
export async function pollForElement(
  predicate: (el: any) => boolean,
  timeoutMs = 5000,
  intervalMs = 350
): Promise<any | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const elements = await getScreenElements();
    for (const el of elements) {
      if (predicate(el)) return el;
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

/**
 * Sleeps for ms.
 */
function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Click an element via native automation.
 */
async function clickElement(el: any): Promise<boolean> {
  if (!el) return false;
  const bounds = el.bounds;
  if (bounds) {
    const x = (bounds.left + bounds.right) / 2;
    const y = (bounds.top + bounds.bottom) / 2;
    return sendToNativeAutomation({ type: "TAP", x, y });
  }
  // Fallback: try click by text/desc
  const label = el.text || el.contentDescription || "";
  if (label) {
    return sendToNativeAutomation({ type: "CLICK", target: label });
  }
  return false;
}

/**
 * Type text into focused element.
 */
async function typeText(text: string): Promise<boolean> {
  return sendToNativeAutomation({ type: "TYPE", payload: text });
}

/**
 * Launch app and wait for screen to settle.
 */
async function launchAndSettle(appName: string, settleMs = 1500): Promise<void> {
  await launchApp(appName);
  await sleep(settleMs);
}

/**
 * Automate WhatsApp: send message to contact.
 * FAST PATH: If phone number provided, uses native fastWhatsAppSend (sub-second).
 * FALLBACK: Dynamic node polling for contact search.
 */
export async function automateWhatsAppSend(
  contactName: string,
  message: string
): Promise<{ success: boolean; message: string }> {
  try {
    // FAST PATH: Check if contactName looks like a phone number
    const phoneLike = /^[\d\s+\-()]{7,}$/.test(contactName.trim());
    if (phoneLike) {
      const fastResult = await fastWhatsAppSend(contactName, message);
      if (fastResult.success) return fastResult;
      // Fall through to dynamic path if fast path didn't fully succeed
    }

    // DYNAMIC PATH: Contact search flow
    // Step 1: Launch WhatsApp
    await launchAndSettle("WhatsApp", 2000);

    // Step 2: Find and click search icon
    const searchMatcher = createMatcher([
      /search/i,
      /खोज/i,
      /magnify/i,
      "search_button",
      "search",
    ]);
    let searchEl = await pollForElement(searchMatcher, 6000);
    if (!searchEl) {
      return { success: false, message: "WhatsApp search icon not found" };
    }
    await clickElement(searchEl);
    await sleep(800);

    // Step 3: Type contact name
    await typeText(contactName);
    await sleep(1200);

    // Step 4: Find and click contact in results
    const contactMatcher = createMatcher([
      new RegExp(contactName.replace(/\s+/g, ".*"), "i"),
      contactName,
    ]);
    let contactEl = await pollForElement(contactMatcher, 5000);
    if (!contactEl) {
      return { success: false, message: `Contact "${contactName}" not found` };
    }
    await clickElement(contactEl);
    await sleep(1000);

    // Step 5: Find message input box
    const inputMatcher = createMatcher([
      /message/i,
      /type a message/i,
      /संदेश/i,
      /type here/i,
      "message_input",
      "input",
    ]);
    let inputEl = await pollForElement(inputMatcher, 5000);
    if (!inputEl) {
      return { success: false, message: "Message input not found" };
    }
    await clickElement(inputEl);
    await sleep(500);

    // Step 6: Type message
    await typeText(message);
    await sleep(800);

    // Step 7: Find and click send button
    const sendMatcher = createMatcher([
      /send/i,
      /भेज/i,
      /➤/,
      /paper.?plane/i,
      "send_button",
      "send",
    ]);
    let sendEl = await pollForElement(sendMatcher, 5000);
    if (!sendEl) {
      return { success: false, message: "Send button not found" };
    }
    await clickElement(sendEl);
    await sleep(800);

    return { success: true, message: `Message sent to ${contactName} on WhatsApp.` };
  } catch (err: any) {
    return { success: false, message: `WhatsApp automation failed: ${err.message}` };
  }
}

/**
 * Automate YouTube: search and play.
 * FAST PATH: Uses native fastYouTubeSearch (sub-second).
 * FALLBACK: Dynamic node polling.
 */
export async function automateYouTubeSearchAndPlay(
  query: string
): Promise<{ success: boolean; message: string }> {
  try {
    // FAST PATH: Native intent
    const fastResult = await fastYouTubeSearch(query);
    if (fastResult.success) return fastResult;
    // Fall through to dynamic path if fast path failed
  } catch (err) {
    // Ignore fast path error, fall through to dynamic
    console.warn("Fast YouTube search failed, falling back to dynamic:", err);
  }

  // DYNAMIC PATH: Full UI navigation
  try {
    // Step 1: Launch YouTube
    await launchAndSettle("YouTube", 2500);

    // Step 2: Find and click search button
    const searchMatcher = createMatcher([
      /search/i,
      /खोज/i,
      /magnify/i,
      "search_button",
      "search",
    ]);
    let searchEl = await pollForElement(searchMatcher, 6000);
    if (!searchEl) {
      return { success: false, message: "YouTube search icon not found" };
    }
    await clickElement(searchEl);
    await sleep(1000);

    // Step 3: Type search query
    await typeText(query);
    await sleep(1200);

    // Step 4: Submit search (press enter or click search submit)
    // Try to find search submit or first suggestion
    const submitMatcher = createMatcher([
      /search/i,
      /submit/i,
      /go/i,
      /enter/i,
      "search_submit",
      "search_go",
    ]);
    let submitEl = await pollForElement(submitMatcher, 3000);
    if (submitEl) {
      await clickElement(submitEl);
    } else {
      // Fallback: press keyboard enter via TYPE with newline
      await typeText("\n");
    }
    await sleep(2000);

    // Step 5: Find first video result and click to play
    const videoMatcher = createMatcher([
      /video/i,
      /play/i,
      /thumbnail/i,
      "video_renderer",
      "video_item",
    ]);
    let videoEl = await pollForElement(videoMatcher, 5000);
    if (!videoEl) {
      // Broader fallback: click first clickable item after search
      const allElements = await getScreenElements();
      const clickableVideo = allElements.find(
        (e) => e.isClickable && (e.text || e.contentDescription)
      );
      if (clickableVideo) {
        await clickElement(clickableVideo);
      } else {
        return { success: false, message: "No video result found to play" };
      }
    } else {
      await clickElement(videoEl);
    }
    await sleep(2000);

    return { success: true, message: `Playing "${query}" on YouTube.` };
  } catch (err: any) {
    return { success: false, message: `YouTube automation failed: ${err.message}` };
  }
}

/**
 * YouTube playback controls via native fast intent.
 * Supports: PLAY_PAUSE, NEXT_VIDEO, SKIP_AD, LIKE, FULLSCREEN, SHORTS_SCROLL (next)
 */
export async function controlYouTubePlayback(
  action: "PLAY_PAUSE" | "NEXT_VIDEO" | "SKIP_AD" | "LIKE" | "FULLSCREEN" | "SHORTS_SCROLL"
): Promise<{ success: boolean; message: string }> {
  try {
    const result = await fastYouTubeAction(action);
    return result;
  } catch (err: any) {
    return { success: false, message: `YouTube control failed: ${err.message}` };
  }
}

/**
 * Automate YouTube Shorts navigation.
 * Opens Shorts tab and scrolls to next/previous short.
 */
export async function automateYouTubeShorts(
  mode: "open" | "next" | "prev" | "like"
): Promise<{ success: boolean; message: string }> {
  try {
    // FAST PATH: Use native intent for next short
    if (mode === "next") {
      const result = await fastYouTubeAction("SHORTS_SCROLL");
      if (result.success) return result;
    }

    // For other modes, we need dynamic automation
    await launchAndSettle("YouTube", 2000);

    if (mode === "open") {
      // Click Shorts tab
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
      // Swipe up for next short
      await scrollScreen("up");
      await sleep(500);
      return { success: true, message: "Next Short." };
    }

    if (mode === "prev") {
      // Swipe down for previous short (may not work in all versions)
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
 * Send media (photo/document/video) to WhatsApp contact.
 * FAST PATH: Uses native shareFileToWhatsApp (sub-second).
 * FALLBACK: Opens chat and uses attachment flow.
 */
export async function automateWhatsAppSendMedia(
  contactName: string,
  mediaType: "photo" | "document" | "video",
  filePath?: string,
  caption?: string,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  try {
    // FAST PATH: If filePath provided, use native share intent
    if (filePath) {
      const fastResult = await shareFileToWhatsApp(filePath, phone, caption, contactName);
      if (fastResult.success) return fastResult;
      // Fall through to dynamic path if fast path didn't fully succeed
    }

    // DYNAMIC PATH: Open chat and use attachment flow
    await launchAndSettle("WhatsApp", 2000);

    // Search for contact if not direct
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

    // Click attachment button
    const attachMatcher = createMatcher([/attach/i, /paperclip/i, /paperclip/i, "attach_button", "attach"]);
    let attachEl = await pollForElement(createMatcher([/attach/i, /paperclip/i, "attach"]), 5000);
    if (!attachEl) return { success: false, message: "Attachment button not found" };
    await clickElement(attachEl);
    await sleep(800);

    // Select media type
    const typeMatcher = createMatcher(
      mediaType === "photo" ? [/gallery/i, /photo/i, /camera/i, /image/i, /photo/i] :
      mediaType === "video" ? [/video/i, /video/i] :
      [/document/i, /file/i, /document/i]
    );
    let typeEl = await pollForElement(typeMatcher, 5000);
    if (!typeEl) return { success: false, message: `${mediaType} option not found` };
    await clickElement(typeEl);
    await sleep(1000);

    // Select first media item
    const itemMatcher = createMatcher([/recent/i, /recent/i, /grid/i, /item/i]);
    let itemEl = await pollForElement(itemMatcher, 5000);
    if (!itemEl) return { success: false, message: "No media found" };
    await clickElement(itemEl);
    await sleep(500);

    // Add caption if provided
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

    // Click send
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
 * Send a voice note (audio message) to a WhatsApp contact.
 * FAST PATH: Uses native whatsAppVoiceNote (sub-second).
 * FALLBACK: Opens chat, long-presses mic button, records, sends.
 */
export async function automateWhatsAppVoiceNote(
  contactName: string,
  durationSec: number = 5,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  try {
    // FAST PATH: Native voice note
    const fastResult = await sendWhatsAppVoiceNote(contactName, durationSec, phone);
    if (fastResult.success) return fastResult;
  } catch (err) {
    // Fall through to dynamic
  }

  // DYNAMIC PATH: Open chat and record voice note
  try {
    await launchAndSettle("WhatsApp", 2000);

    // Search for contact if needed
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

    // Find mic button
    const micMatcher = createMatcher([
      /voice/i, /audio/i, /mic/i, /record/i, /voice message/i, /audio note/i,
      "voice_note_btn", "voice_note_btn", "voice_note_btn"
    ]);
    let micEl = await pollForElement(micMatcher, 6000);
    if (!micEl) return { success: false, message: "Mic button not found" };

    // For now, fall back to clicking mic then tapping send
    await clickElement(micEl);
    await sleep(durationSec * 1000);
    
    // Tap send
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
 * Manage WhatsApp Profile (change/remove profile photo).
 */
export async function automateWhatsAppProfile(
  action: "change" | "remove",
  photoPath?: string
): Promise<{ success: boolean; message: string }> {
  try {
    const result = await manageWhatsAppProfile(action, photoPath);
    return result;
  } catch (err: any) {
    return { success: false, message: `Profile update failed: ${err.message}` };
  }
}

/**
 * End-to-end video creation and upload to YouTube.
 * Generates content, finds/uses video file, uploads to YouTube/Shorts.
 */
export async function automateCreateAndUploadVideo(
  topic: string,
  isShorts: boolean,
  videoPath?: string
): Promise<{ success: boolean; message: string }> {
  try {
    // Step 1: Generate video content (metadata, script, narration)
    const { generateVideoContent } = await import("./videoCreatorService");
    const videoContent = await generateVideoContent(topic, isShorts ? "shorts" : "long");
    
    // Step 2: Determine video file path
    let finalVideoPath = videoPath;
    if (!finalVideoPath) {
      // Try to find a recent video file in common directories
      // This would need actual file system access - for now, user must provide path
      return { 
        success: false, 
        message: "Video file path required. Please provide a video file path or record one first." 
      };
    }
    
    // Step 3: Upload to YouTube via native intent
    const uploadResult = await uploadVideoToYouTube(
      finalVideoPath,
      videoContent.title,
      videoContent.description,
      isShorts
    );
    
    if (!uploadResult.success) {
      return uploadResult;
    }
    
    // Step 4: Auto-complete the upload flow (title, description, audience, upload)
    if (isShorts) {
      await sleep(1000); // Wait for YouTube to process
      const autoResult = await autoCompleteYouTubeUpload(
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
 * Generic multi-step automation with tool calling.
 * Can be extended for other apps.
 */
export async function executeAgentLoop(
  app: "whatsapp" | "youtube",
  params: Record<string, string>
): Promise<{ success: boolean; message: string }> {
  if (app === "whatsapp") {
    return automateWhatsAppSend(params.contactName, params.message);
  }
  if (app === "youtube") {
    // Check for YouTube control actions
    if (params.action) {
      const actions = {
        "SEARCH_PLAY": () => fastYouTubeAction("SEARCH_PLAY", params.query),
        "PLAY_PAUSE": () => controlYouTubePlayback("PLAY_PAUSE"),
        "NEXT_VIDEO": () => controlYouTubePlayback("NEXT_VIDEO"),
        "SKIP_AD": () => controlYouTubePlayback("SKIP_AD"),
        "SHORTS_SCROLL": () => controlYouTubePlayback("SHORTS_SCROLL"),
        "LIKE": () => controlYouTubePlayback("LIKE"),
        "FULLSCREEN": () => controlYouTubePlayback("FULLSCREEN"),
      };
      const handler = actions[params.action as keyof typeof actions];
      if (handler) return handler();
    }
    return automateYouTubeSearchAndPlay(params.query);
  }
  return { success: false, message: "Unknown app" };
}