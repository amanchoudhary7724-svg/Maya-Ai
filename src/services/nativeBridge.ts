// Capacitor bridge to the Android automation plugin. Everything degrades to a
// no-op on the web so the same bundle runs in the browser and in the APK.

import { Capacitor, registerPlugin } from "@capacitor/core";

export interface NativeAutomationAction {
  type: string;
  target?: string;
  payload?: string | Record<string, any>;
  x?: number;
  y?: number;
  [key: string]: unknown;
}

interface MayaAutomationPlugin {
  executeAction(action: NativeAutomationAction): Promise<Record<string, any> | void>;
  dumpScreenHierarchy(): Promise<{ success: boolean; elements: any[]; nodes: any[]; error?: string }>;
  clickNodeByText(options: { target: string }): Promise<{ success: boolean; target?: string; fallback?: boolean; error?: string }>;
  clickNodeById(options: { target: string }): Promise<{ success: boolean; id?: string; fallback?: boolean; error?: string }>;
  tapRelative(options: { xPercent: number; yPercent: number }): Promise<{ success?: boolean; fallback?: boolean; error?: string }>;
  startWakeService(): Promise<void>;
  stopWakeService(): Promise<void>;
  pauseWakeWord(): Promise<void>;
  resumeWakeWord(): Promise<void>;
  showOverlay(): Promise<void>;
  hideOverlay(): Promise<void>;
  updateOverlayState(state: string): Promise<void>;
  openOverlaySettings(): Promise<{ overlay: boolean }>;
  openAccessibilitySettings(): Promise<{ accessibility: boolean }>;
  requestBatteryOptimizationExemption(): Promise<{ batteryExempt: boolean }>;
  requestBatteryWhitelist(): Promise<{ status: string }>;
  openAutoStartSettings(): Promise<{ opened: boolean }>;
  checkSystemPermissions(): Promise<{ overlay: boolean; accessibility: boolean; batteryExempt: boolean }>;
  fastWhatsAppSend(text: string, phone?: string): Promise<{ success: boolean; message: string }>;
  fastYouTubeSearch(options: { query: string }): Promise<{ success: boolean; message: string }>;
  fastYouTubeAction(options: { action: "SEARCH_PLAY" | "PLAY_PAUSE" | "NEXT_VIDEO" | "SKIP_AD" | "SHORTS_SCROLL" | "LIKE" | "FULLSCREEN"; query?: string }): Promise<{ success: boolean; message: string }>;
  whatsAppAudioCall(contactName?: string, phone?: string): Promise<{ success: boolean; message: string }>;
  whatsAppVideoCall(contactName?: string, phone?: string): Promise<{ success: boolean; message: string }>;
  shareFileToWhatsApp(filePath: string, phone?: string, caption?: string, contactName?: string): Promise<{ success: boolean; message: string }>;
  whatsAppVoiceNote(contactName: string, durationSec?: number, phone?: string): Promise<{ success: boolean; message: string }>;
  whatsAppSendAttachment(contactName: string, mediaType: "photo" | "document", phone?: string): Promise<{ success: boolean; message: string }>;
  whatsAppManageProfile(action: "change" | "remove", photoPath?: string): Promise<{ success: boolean; message: string }>;
  whatsAppGetRecentMedia(): Promise<{ success: boolean; message: string; media: any[] }>;
  uploadVideoToYouTube(videoPath: string, title: string, description: string, isShorts: boolean): Promise<{ success: boolean; message: string }>;
  autoCompleteYouTubeUpload(title: string, description: string, isShorts: boolean): Promise<{ success: boolean; message: string }>;
  getLatestVideo(): Promise<{ videoPath: string | null }>;
  autoUploadToYouTube(videoPath: string, title: string, description: string, thumbnailPath?: string): Promise<{ success: boolean; message: string }>;
  saveAndOpenWebsite(html: string, fileName?: string): Promise<{ success: boolean; message: string }>;
  // SIM Phone Calling
  makePhoneCall(contactName?: string, phone?: string): Promise<{ success: boolean; message: string; number?: string }>;
  searchContacts(query: string): Promise<{ success: boolean; contacts: any[] }>;
  getAllContacts(): Promise<{ success: boolean; contacts: any[] }>;
  toggleSpeakerphone(options: { enabled: boolean }): Promise<{ success: boolean; message: string }>;
  endCall(): Promise<{ success: boolean; message: string }>;
  getCallState(): Promise<{ success: boolean; speakerphoneOn: boolean; activeCall: boolean }>;
  // Universal screen context
  getForegroundAppContext(): Promise<{ packageName: string; activityName: string }>;
  typeInCurrentScreen(options: { text: string }): Promise<{ success: boolean }>;
  clickInCurrentScreen(options: { keywords: string[] }): Promise<{ success: boolean }>;
  addListener(
    eventName: "onWakeWord" | "onWhatsAppMessageReceived" | "onWhatsAppReplySent" | "onWhatsAppMediaReceived",
    listenerFunc: (data: any) => void
  ): Promise<{ remove: () => void }>;
  removeAllListeners(eventName?: string): Promise<void>;
}

const MayaAutomation = registerPlugin<MayaAutomationPlugin>("MayaAutomation");

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

/**
 * Runs an action in the Accessibility Service. Returns false when the plugin is
 * unavailable. A rejected plugin call propagates to the caller, which owns the
 * fallback decision.
 */
export async function sendToNativeAutomation(
  action: NativeAutomationAction
): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  await MayaAutomation.executeAction(action);
  return true;
}

/** Starts the background wake-word foreground service. */
export async function startWakeWordService(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.startWakeService();
  } catch (error) {
    console.error("Failed to start wake word service:", error);
  }
}

/** Stops the background wake-word foreground service. */
export async function stopWakeWordService(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.stopWakeService();
  } catch (error) {
    console.error("Failed to stop wake word service:", error);
  }
}

/** Pauses wake word detection (releases microphone for STT). */
export async function pauseWakeWordListening(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.pauseWakeWord();
  } catch (error) {
    console.error("Failed to pause wake word service:", error);
  }
}

/** Resumes wake word detection after STT completes. */
export async function resumeWakeWordListening(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.resumeWakeWord();
  } catch (error) {
    console.error("Failed to resume wake word service:", error);
  }
}

/** Shows the floating overlay bubble. */
export async function showOverlayBubble(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.showOverlay();
  } catch (error) {
    console.error("Failed to show overlay bubble:", error);
  }
}

/** Hides the floating overlay bubble. */
export async function hideOverlayBubble(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.hideOverlay();
  } catch (error) {
    console.error("Failed to hide overlay bubble:", error);
  }
}

/** Updates the overlay bubble visual state. */
export async function updateOverlayBubbleState(state: "idle" | "listening" | "processing" | "speaking"): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.updateOverlayState(state);
  } catch (error) {
    console.error("Failed to update overlay state:", error);
  }
}

/** Opens the SYSTEM_ALERT_WINDOW settings page if not granted. */
export async function openOverlaySettings(): Promise<{ overlay: boolean }> {
  if (!isNativeAndroid()) return { overlay: false };
  try {
    const result = await MayaAutomation.openOverlaySettings();
    return result as { overlay: boolean };
  } catch (error) {
    console.error("Failed to open overlay settings:", error);
    return { overlay: false };
  }
}

/** Opens the Accessibility settings page if not enabled. */
export async function openAccessibilitySettings(): Promise<{ accessibility: boolean }> {
  if (!isNativeAndroid()) return { accessibility: false };
  try {
    const result = await MayaAutomation.openAccessibilitySettings();
    return result as { accessibility: boolean };
  } catch (error) {
    console.error("Failed to open accessibility settings:", error);
    return { accessibility: false };
  }
}

/** Requests battery optimization exemption. */
export async function requestBatteryExemption(): Promise<{ batteryExempt: boolean }> {
  if (!isNativeAndroid()) return { batteryExempt: false };
  try {
    const result = await MayaAutomation.requestBatteryOptimizationExemption();
    return result as { batteryExempt: boolean };
  } catch (error) {
    console.error("Failed to request battery exemption:", error);
    return { batteryExempt: false };
  }
}

/** Checks all system permissions status. */
export async function checkNativePermissions(): Promise<{
  overlay: boolean;
  accessibility: boolean;
  batteryExempt: boolean;
}> {
  if (!isNativeAndroid()) return { overlay: false, accessibility: false, batteryExempt: false };
  try {
    const result = await MayaAutomation.checkSystemPermissions();
    return result as { overlay: boolean; accessibility: boolean; batteryExempt: boolean };
  } catch (error) {
    console.error("Failed to check native permissions:", error);
    return { overlay: false, accessibility: false, batteryExempt: false };
  }
}

export const checkSystemPermissions = checkNativePermissions;

/** Requests battery optimization whitelist via power helper. */
export async function requestBatteryWhitelist(): Promise<{ status: string }> {
  if (!isNativeAndroid()) return { status: "UNSUPPORTED" };
  try {
    const result = await MayaAutomation.requestBatteryWhitelist();
    return result;
  } catch (error) {
    console.error("Failed to request battery whitelist:", error);
    return { status: "FAILED" };
  }
}

/** Opens OEM specific auto-start settings page. */
export async function openAutoStartSettings(): Promise<{ opened: boolean }> {
  if (!isNativeAndroid()) return { opened: false };
  try {
    const result = await MayaAutomation.openAutoStartSettings();
    return result;
  } catch (error) {
    console.error("Failed to open auto-start settings:", error);
    return { opened: false };
  }
}

/** Subscribes to wake-word detection events from the native service. */
export function onWakeWord(
  callback: (detected: boolean) => void
): () => void {
  if (!isNativeAndroid()) return () => {};
  const listener = MayaAutomation.addListener("onWakeWord", (data: { detected: boolean }) => {
    callback(data.detected);
  });
  return () => {
    listener.then((l) => l.remove());
  };
}

// =========================================================================
// Global Actions
// =========================================================================

export async function pressHome(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.executeAction({ type: "GLOBAL_ACTION", action: "HOME" });
  } catch (error) {
    console.error("Failed to press home:", error);
  }
}

export async function pressBack(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.executeAction({ type: "GLOBAL_ACTION", action: "BACK" });
  } catch (error) {
    console.error("Failed to press back:", error);
  }
}

export async function openRecents(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.executeAction({ type: "GLOBAL_ACTION", action: "RECENTS" });
  } catch (error) {
    console.error("Failed to open recents:", error);
  }
}

export async function openNotifications(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.executeAction({ type: "GLOBAL_ACTION", action: "NOTIFICATIONS" });
  } catch (error) {
    console.error("Failed to open notifications:", error);
  }
}

// =========================================================================
// Scrolling
// =========================================================================

export async function scrollScreen(direction: "up" | "down" | "left" | "right"): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.executeAction({ type: "SCROLL", direction });
  } catch (error) {
    console.error("Failed to scroll:", error);
  }
}

// =========================================================================
// Screen Elements & Direct Node Automation
// =========================================================================

export async function dumpScreenHierarchy(): Promise<any[]> {
  if (!isNativeAndroid()) return [];
  try {
    const res = await MayaAutomation.dumpScreenHierarchy();
    return res?.elements || res?.nodes || [];
  } catch {
    const fallbackRes = (await MayaAutomation.executeAction({ type: "DUMP_SCREEN" })) as any;
    return fallbackRes?.elements || fallbackRes?.nodes || [];
  }
}

export async function getScreenElements(): Promise<any[]> {
  return dumpScreenHierarchy();
}

export async function clickNodeByText(target: string): Promise<boolean> {
  if (!isNativeAndroid() || !target) return false;
  try {
    const res = await MayaAutomation.clickNodeByText({ target });
    return res?.success === true;
  } catch {
    const fallbackRes = (await MayaAutomation.executeAction({ type: "CLICK", target })) as any;
    return fallbackRes?.success === true;
  }
}

export async function clickNodeById(target: string): Promise<boolean> {
  if (!isNativeAndroid() || !target) return false;
  try {
    const res = await MayaAutomation.clickNodeById({ target });
    return res?.success === true;
  } catch {
    const fallbackRes = (await MayaAutomation.executeAction({ type: "CLICK_ID", target })) as any;
    return fallbackRes?.success === true;
  }
}

export async function tapRelative(xPercent: number, yPercent: number): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await MayaAutomation.tapRelative({ xPercent, yPercent });
    return res?.success === true;
  } catch {
    const fallbackRes = (await MayaAutomation.executeAction({ type: "TAP_RELATIVE", xPercent, yPercent })) as any;
    return fallbackRes?.success === true;
  }
}

// =========================================================================
// App Launch
// =========================================================================

export async function launchApp(appName: string): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await MayaAutomation.executeAction({ type: "LAUNCH_APP", target: appName });
  } catch (error) {
    console.error("Failed to launch app:", error);
  }
}

// =========================================================================
// Device Hardware
// =========================================================================

export async function toggleFlashlight(enabled: boolean): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  const res = await MayaAutomation.executeAction({ type: "TORCH", enable: enabled });
  return (res as { success?: boolean })?.success === true;
}

export async function setSystemVolume(
  action: "up" | "down" | "mute",
  level?: number
): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  const res = await MayaAutomation.executeAction({
    type: "VOLUME",
    volumeAction: action,
    level,
  });
  return (res as { success?: boolean })?.success === true;
}

// =========================================================================
// Agent Loop - Multi-step Automation
// =========================================================================

export async function automateWhatsAppSend(
  contactName: string,
  message: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const { automateWhatsAppSend } = await import("./agentLoop");
    return await automateWhatsAppSend(contactName, message);
  } catch (error: any) {
    console.error("Failed to automate WhatsApp send:", error);
    return { success: false, message: `WhatsApp automation failed: ${error.message}` };
  }
}

export async function automateYouTubeSearchAndPlay(
  query: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const { automateYouTubeSearchAndPlay } = await import("./agentLoop");
    return await automateYouTubeSearchAndPlay(query);
  } catch (error: any) {
    console.error("Failed to automate YouTube search:", error);
    return { success: false, message: `YouTube automation failed: ${error.message}` };
  }
}

export async function executeAgentLoop(
  app: "whatsapp" | "youtube",
  params: Record<string, string>
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const { executeAgentLoop } = await import("./agentLoop");
    return await executeAgentLoop(app, params);
  } catch (error: any) {
    console.error("Failed to execute agent loop:", error);
    return { success: false, message: `Agent loop failed: ${error.message}` };
  }
}

// =========================================================================
// Ultra-Fast Native Intents (Sub-Second)
// =========================================================================

export async function fastWhatsAppSend(
  text: string,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.fastWhatsAppSend(text, phone);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed fast WhatsApp send:", error);
    return { success: false, message: `Fast WhatsApp send failed: ${error.message}` };
  }
}

export async function fastYouTubeSearch(
  query: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.fastYouTubeSearch({ query });
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed fast YouTube search:", error);
    return { success: false, message: `Fast YouTube search failed: ${error.message}` };
  }
}

/**
 * Ultra-fast YouTube action via explicit native intent.
 * Supports: SEARCH_PLAY, PLAY_PAUSE, NEXT_VIDEO, SKIP_AD, SHORTS_SCROLL, LIKE, FULLSCREEN
 */
export async function fastYouTubeAction(
  action: "SEARCH_PLAY" | "PLAY_PAUSE" | "NEXT_VIDEO" | "SKIP_AD" | "SHORTS_SCROLL" | "LIKE" | "FULLSCREEN",
  query?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.fastYouTubeAction({ action, query });
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed fast YouTube action:", error);
    return { success: false, message: `Fast YouTube action failed: ${error.message}` };
  }
}

// =========================================================================
// YouTube Playback Controls
// =========================================================================

export async function youTubePlayPause(): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.fastYouTubeAction({ action: "PLAY_PAUSE" });
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed YouTube play/pause:", error);
    return { success: false, message: `YouTube play/pause failed: ${error.message}` };
  }
}

export async function youTubeNextVideo(): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.fastYouTubeAction({ action: "NEXT_VIDEO" });
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed YouTube next video:", error);
    return { success: false, message: `YouTube next video failed: ${error.message}` };
  }
}

export async function youTubeSkipAd(): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.fastYouTubeAction({ action: "SKIP_AD" });
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed YouTube skip ad:", error);
    return { success: false, message: `YouTube skip ad failed: ${error.message}` };
  }
}

export async function youTubeLike(): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.fastYouTubeAction({ action: "LIKE" });
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed YouTube like:", error);
    return { success: false, message: `YouTube like failed: ${error.message}` };
  }
}

export async function youTubeFullscreen(): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.fastYouTubeAction({ action: "FULLSCREEN" });
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed YouTube fullscreen:", error);
    return { success: false, message: `YouTube fullscreen failed: ${error.message}` };
  }
}

export async function youTubeShortsNext(): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.fastYouTubeAction({ action: "SHORTS_SCROLL" });
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed YouTube Shorts next:", error);
    return { success: false, message: `YouTube Shorts next failed: ${error.message}` };
  }
}

// =========================================================================
// WhatsApp Call Controls (Audio/Video)
// =========================================================================

export async function whatsAppAudioCall(
  contactName?: string,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.whatsAppAudioCall(contactName, phone);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed WhatsApp audio call:", error);
    return { success: false, message: `WhatsApp audio call failed: ${error.message}` };
  }
}

export async function whatsAppVideoCall(
  contactName?: string,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.whatsAppVideoCall(contactName, phone);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed WhatsApp video call:", error);
    return { success: false, message: `WhatsApp video call failed: ${error.message}` };
  }
}

// =========================================================================
// WhatsApp Notification Listener Events
// =========================================================================

export function onWhatsAppMessageReceived(
  callback: (data: { sender: string; message: string; key: string; media?: { type: string; hasImage: boolean } }) => void
): () => void {
  if (!isNativeAndroid()) return () => {};
  const listener = MayaAutomation.addListener("onWhatsAppMessageReceived", callback);
  return () => {
    listener.then((l) => l.remove());
  };
}

export function onWhatsAppReplySent(
  callback: (data: { key: string; success: boolean }) => void
): () => void {
  if (!isNativeAndroid()) return () => {};
  const listener = MayaAutomation.addListener("onWhatsAppReplySent", callback);
  return () => {
    listener.then((l) => l.remove());
  };
}

// =========================================================================
// WhatsApp Media & Profile Management
// =========================================================================

export async function shareFileToWhatsApp(
  filePath: string,
  phone?: string,
  caption?: string,
  contactName?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.shareFileToWhatsApp(filePath, phone, caption, contactName);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to share file to WhatsApp:", error);
    return { success: false, message: `Share file failed: ${error.message}` };
  }
}

export async function sendWhatsAppVoiceNote(
  contactName: string,
  durationSec?: number,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.whatsAppVoiceNote(contactName, durationSec, phone);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to send WhatsApp voice note:", error);
    return { success: false, message: `Voice note failed: ${error.message}` };
  }
}

export async function sendWhatsAppAttachment(
  contactName: string,
  mediaType: "photo" | "document",
  phone?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.whatsAppSendAttachment(contactName, mediaType, phone);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to send WhatsApp attachment:", error);
    return { success: false, message: `Attachment failed: ${error.message}` };
  }
}

export async function manageWhatsAppProfile(
  action: "change" | "remove",
  photoPath?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.whatsAppManageProfile(action, photoPath);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to manage WhatsApp profile:", error);
    return { success: false, message: `Profile update failed: ${error.message}` };
  }
}

export async function getWhatsAppRecentMedia(): Promise<{ success: boolean; message: string; media: any[] }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android", media: [] };
  try {
    const result = await MayaAutomation.whatsAppGetRecentMedia();
    return result as { success: boolean; message: string; media: any[] };
  } catch (error: any) {
    console.error("Failed to get WhatsApp media:", error);
    return { success: false, message: `Media fetch failed: ${error.message}`, media: [] };
  }
}

export function onWhatsAppMediaReceived(
  callback: (data: { sender: string; message: string; key: string; media?: any }) => void
): () => void {
  if (!isNativeAndroid()) return () => {};
  const listener = MayaAutomation.addListener("onWhatsAppMediaReceived", callback);
  return () => {
    listener.then((l) => l.remove());
  };
}

// =========================================================================
// YouTube Upload
// =========================================================================

export async function uploadVideoToYouTube(
  videoPath: string,
  title: string,
  description: string,
  isShorts: boolean
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.uploadVideoToYouTube(videoPath, title, description, isShorts);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to upload video to YouTube:", error);
    return { success: false, message: `YouTube upload failed: ${error.message}` };
  }
}

export async function autoCompleteYouTubeUpload(
  title: string,
  description: string,
  isShorts: boolean
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.autoCompleteYouTubeUpload(title, description, isShorts);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to auto-complete YouTube upload:", error);
    return { success: false, message: `YouTube upload auto-complete failed: ${error.message}` };
  }
}

// =========================================================================
// YouTube Video Upload (Multi-App Pipeline)
// =========================================================================

export async function getLatestVideo(): Promise<{ videoPath: string | null }> {
  if (!isNativeAndroid()) return { videoPath: null };
  try {
    const result = await MayaAutomation.getLatestVideo();
    return result as { videoPath: string | null };
  } catch (error: any) {
    console.error("Failed to get latest video:", error);
    return { videoPath: null };
  }
}

export async function autoUploadToYouTube(
  videoPath: string,
  title: string,
  description: string,
  thumbnailPath?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.autoUploadToYouTube(videoPath, title, description, thumbnailPath);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to auto-upload to YouTube:", error);
    return { success: false, message: `Auto-upload failed: ${error.message}` };
  }
}

// =========================================================================
// Website Generation & Preview
// =========================================================================

export async function saveAndOpenGeneratedWebsite(
  html: string,
  fileName?: string
): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) {
    // Web fallback: open in new tab via blob URL
    try {
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const tab = window.open(url, "_blank");
      if (tab) {
        tab.opener = null;
        return { success: true, message: "Website opened in new tab" };
      }
      URL.revokeObjectURL(url);
      return { success: false, message: "Popup blocked" };
    } catch (error) {
      console.error("Failed to open website in browser:", error);
      return { success: false, message: "Failed to open website" };
    }
  }
  try {
    const finalFileName = fileName || `maya-website-${Date.now()}.html`;
    const result = await MayaAutomation.saveAndOpenWebsite(html, finalFileName);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to save and open website:", error);
    return { success: false, message: `Failed to save website: ${error.message}` };
  }
}

// =========================================================================
// SIM Phone Calling
// =========================================================================

export async function makePhoneCall(
  contactName?: string,
  phone?: string
): Promise<{ success: boolean; message: string; number?: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.makePhoneCall(contactName, phone);
    return result as { success: boolean; message: string; number?: string };
  } catch (error: any) {
    console.error("Failed to make phone call:", error);
    return { success: false, message: `Failed to make call: ${error.message}` };
  }
}

export async function searchContacts(
  query: string
): Promise<{ success: boolean; contacts: any[] }> {
  if (!isNativeAndroid()) return { success: false, contacts: [] };
  try {
    const result = await MayaAutomation.searchContacts(query);
    return result as { success: boolean; contacts: any[] };
  } catch (error: any) {
    console.error("Failed to search contacts:", error);
    return { success: false, contacts: [] };
  }
}

export async function getAllContacts(): Promise<{ success: boolean; contacts: any[] }> {
  if (!isNativeAndroid()) return { success: false, contacts: [] };
  try {
    const result = await MayaAutomation.getAllContacts();
    return result as { success: boolean; contacts: any[] };
  } catch (error: any) {
    console.error("Failed to get all contacts:", error);
    return { success: false, contacts: [] };
  }
}

export async function toggleSpeakerphone(enabled: boolean): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.toggleSpeakerphone({ enabled });
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to toggle speakerphone:", error);
    return { success: false, message: `Failed to toggle speakerphone: ${error.message}` };
  }
}

export async function endCall(): Promise<{ success: boolean; message: string }> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.endCall();
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to end call:", error);
    return { success: false, message: `Failed to end call: ${error.message}` };
  }
}

export async function getCallState(): Promise<{ success: boolean; speakerphoneOn: boolean; activeCall: boolean }> {
  if (!isNativeAndroid()) return { success: false, speakerphoneOn: false, activeCall: false };
  try {
    const result = await MayaAutomation.getCallState();
    return result as { success: boolean; speakerphoneOn: boolean; activeCall: boolean };
  } catch (error: any) {
    console.error("Failed to get call state:", error);
    return { success: false, speakerphoneOn: false, activeCall: false };
  }
}

// =========================================================================
// Universal Screen Context
// =========================================================================

export async function getForegroundAppContext(): Promise<{
  packageName: string;
  activityName: string;
}> {
  if (!isNativeAndroid()) return { packageName: "", activityName: "" };
  try {
    const result = await MayaAutomation.getForegroundAppContext();
    return {
      packageName: result?.packageName ?? "",
      activityName: result?.activityName ?? "",
    };
  } catch (error: any) {
    console.error("Failed to get foreground app context:", error);
    return { packageName: "", activityName: "" };
  }
}

export async function typeInCurrentScreen(text: string): Promise<{ success: boolean }> {
  if (!isNativeAndroid() || !text.trim()) return { success: false };
  try {
    const result = await MayaAutomation.typeInCurrentScreen({ text });
    return { success: result?.success === true };
  } catch (error: any) {
    console.error("Failed to type in current screen:", error);
    return { success: false };
  }
}

export async function clickInCurrentScreen(keywords: string[]): Promise<{ success: boolean }> {
  if (!isNativeAndroid() || keywords.length === 0) return { success: false };
  try {
    const result = await MayaAutomation.clickInCurrentScreen({ keywords });
    return { success: result?.success === true };
  } catch (error: any) {
    console.error("Failed to click in current screen:", error);
    return { success: false };
  }
}

// =========================================================================
// Re-exports from agentLoop and agentLoopService for convenience
// =========================================================================

export { 
  automateWhatsAppSendMedia, 
  automateWhatsAppVoiceNote, 
  automateWhatsAppProfile,
  automateCreateAndUploadVideo
} from "./agentLoop";

export { runAgentLoop, executeDeviceTask } from "./agentLoopService";

