// Capacitor bridge to the Android automation plugin. Everything degrades to a
// no-op on the web so the same bundle runs in the browser and in the APK.

import { Capacitor, registerPlugin } from "@capacitor/core";
import { resolveAppName, makeEntry, type AppCatalogEntry } from "./appResolver";

export interface NativeAutomationAction {
  type: string;
  target?: string;
  payload?: string | Record<string, any>;
  x?: number;
  y?: number;
  [key: string]: unknown;
}

interface MayaAutomationPlugin {
  executeAction(action: NativeAutomationAction): Promise<Record<string, any> | null>;
  launchAppAndVerify(options: { target: string }): Promise<{
    success: boolean;
    verified: boolean;
    packageName: string | null;
    message: string;
  }>;
  getInstalledApps(): Promise<{ apps: Array<{ label: string; packageName: string }> }>;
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
  // YouTube automation
  openYouTube(): Promise<{ success: boolean; message: string; verified: boolean }>;
  youtubeSearch(query: string): Promise<{ success: boolean; message: string; verified: boolean }>;
  searchVideo(query: string): Promise<{ success: boolean; message: string; verified: boolean }>;
  playVideo(query: string): Promise<{ success: boolean; message: string; verified: boolean }>;
  openDialer(): Promise<{ success: boolean; message: string; verified: boolean }>;
  callNumber(phone: string): Promise<{ success: boolean; message: string; verified: boolean }>;
  callContact(contactName: string): Promise<{ success: boolean; message: string; verified: boolean }>;
  searchContact(query: string): Promise<{ success: boolean; message: string; verified: boolean; contacts: any[] }>;
}

const MayaAutomation = ((globalThis as any).__mayaAutomationPlugin ??=
  registerPlugin<MayaAutomationPlugin>("MayaAutomation"));

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

/**
 * Cached installed-app catalog for JS-side name resolution.
 * Loaded on demand from the device — the device catalog is the source of truth.
 */
let appCatalogCache: AppCatalogEntry[] | null = null;
let catalogLoaded = false;

/**
 * Load the installed app catalog from the device.
 */
export async function loadAppCatalog(): Promise<AppCatalogEntry[]> {
  if (catalogLoaded) return appCatalogCache ?? [];
  try {
    const apps = await getInstalledApps();
    appCatalogCache = apps.map((a) => makeEntry(a.label, a.packageName));
    catalogLoaded = true;
    return appCatalogCache;
  } catch (error) {
    console.error("Failed to load app catalog:", error);
    appCatalogCache = [];
    catalogLoaded = true;
    return [];
  }
}

/**
 * Invalidate the catalog cache (call after installing/uninstalling apps).
 */
export function invalidateAppCatalog(): void {
  appCatalogCache = null;
  catalogLoaded = false;
}

/**
 * Runs an action in the Accessibility Service. Returns the actual success
 * value from the native plugin. Never fabricates success.
 *
 * For LAUNCH_APP and CLOSE_NAMED_APP, the target app name is resolved against
 * the device's installed catalog before dispatching. If ambiguous, the action
 * is NOT dispatched — the caller must ask the user.
 */
export async function sendToNativeAutomation(
  action: NativeAutomationAction
): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    // Resolve app name for LAUNCH_APP and CLOSE_NAMED_APP
    if ((action.type === "LAUNCH_APP" || action.type === "CLOSE_NAMED_APP") && action.target) {
      const catalog = await loadAppCatalog();
      const resolution = resolveAppName(action.target, catalog);

      if (resolution.action === "AMBIGUOUS") {
        console.warn("[AppResolver] Ambiguous app name: '" + action.target + "' matches: "
          + resolution.matches.map((m) => m.label).join(", "));
        return false; // Do not dispatch — caller must ask user
      }
      if (resolution.action === "NOT_FOUND" || resolution.action === "NOT_INSTALLED") {
        console.warn("[AppResolver] App not found: '" + action.target + "' — " + resolution.message);
        return false; // Do not dispatch — app not installed
      }
      if (resolution.entry) {
        // Override target with the resolved package name for unambiguous dispatch
        action.target = resolution.entry.packageName;
        console.log("[AppResolver] Resolved '" + action.target + "' -> '" + resolution.entry.label + "' ("
          + resolution.entry.packageName + ")");
      }
    }

    const result = await MayaAutomation.executeAction(action);
    return result?.success === true;
  } catch (error) {
    console.error("Failed to send to native automation:", error);
    return false;
  }
}

/**
 * Detailed result of an app launch attempt.
 */
export interface LaunchAppResult {
  success: boolean;
  verified: boolean;
  packageName: string | null;
  message: string;
}

/**
 * Launch an app by name and return the actual execution result.
 * Never returns success unless the native plugin reports it.
 */
export async function launchApp(appName: string): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    // Resolve app name against installed catalog before dispatching.
    // The native plugin needs a package name (e.g. com.google.android.youtube),
    // not a user-friendly name (e.g. "youtube").
    const catalog = await loadAppCatalog();
    const resolution = resolveAppName(appName, catalog);
    if (resolution.action === "AMBIGUOUS" || resolution.action === "NOT_FOUND" || resolution.action === "NOT_INSTALLED") {
      console.warn("[launchApp] Could not resolve app: '" + appName + "' — " + resolution.message);
      return false;
    }
    const target = resolution.entry ? resolution.entry.packageName : appName;
    const result = await MayaAutomation.executeAction({ type: "LAUNCH_APP", target });
    return result?.success === true;
  } catch (error) {
    console.error("Failed to launch app:", error);
    return false;
  }
}

/**
 * Launch an app by name with full verification details.
 * Returns whether the app launched AND whether foreground verification succeeded.
 */
export async function launchAppAndVerify(appName: string): Promise<LaunchAppResult> {
  const defaultResult: LaunchAppResult = {
    success: false,
    verified: false,
    packageName: null,
    message: "Not on Android",
  };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.launchAppAndVerify({ target: appName });
    return {
      success: result?.success === true,
      verified: result?.verified === true,
      packageName: result?.packageName ?? null,
      message: result?.message ?? "",
    };
  } catch (error) {
    console.error("Failed to launch app with verify:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Close a named app by sending HOME (leaves app, returns to launcher/Maya).
 * Returns true when the HOME action was dispatched successfully.
 */
export async function closeApp(appName: string): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    // Resolve app name against installed catalog before dispatching.
    const catalog = await loadAppCatalog();
    const resolution = resolveAppName(appName, catalog);
    if (resolution.action === "AMBIGUOUS" || resolution.action === "NOT_FOUND" || resolution.action === "NOT_INSTALLED") {
      console.warn("[closeApp] Could not resolve app: '" + appName + "' — " + resolution.message);
      return false;
    }
    const target = resolution.entry ? resolution.entry.packageName : appName;
    const result = await MayaAutomation.executeAction({
      type: "CLOSE_NAMED_APP",
      target,
    });
    return result?.success === true;
  } catch (error) {
    console.error("Failed to close app:", error);
    return false;
  }
}

/**
 * Close the currently foreground app by sending HOME.
 * Returns true when the HOME action was dispatched successfully.
 */
export async function closeCurrentApp(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const result = await MayaAutomation.executeAction({
      type: "CLOSE_CURRENT_APP",
    });
    return result?.success === true;
  } catch (error) {
    console.error("Failed to close current app:", error);
    return false;
  }
}

/**
 * Return to Maya's main activity. Launches Maya's own package.
 * Returns true when the launch was dispatched successfully.
 */
export async function returnToMaya(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const result = await MayaAutomation.executeAction({
      type: "RETURN_TO_MAYA",
    });
    return result?.success === true;
  } catch (error) {
    console.error("Failed to return to Maya:", error);
    return false;
  }
}

/**
 * Get the catalog of installed launchable apps from the device.
 * Used for app name resolution — the device catalog is the source of truth.
 */
export async function getInstalledApps(): Promise<Array<{ label: string; packageName: string }>> {
  if (!isNativeAndroid()) return [];
  try {
    const result = await MayaAutomation.getInstalledApps();
    return result?.apps ?? [];
  } catch (error) {
    console.error("Failed to get installed apps:", error);
    return [];
  }
}

/**
 * Go to the Android home screen.
 * Returns true when the HOME action was dispatched successfully.
 */
export async function goHome(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const result = await MayaAutomation.executeAction({
      type: "GO_HOME",
    });
    return result?.success === true;
  } catch (error) {
    console.error("Failed to go home:", error);
    return false;
  }
}

/**
 * Result of an Artemis helper operation.
 */
export interface ArtemisResult {
  success: boolean;
  message: string;
  error?: string;
}

/**
 * Ping the Artemis helper to check availability.
 */
export async function artemisPing(): Promise<{
  success: boolean;
  service: string;
  authenticated: boolean;
  tokenSet: boolean;
  message: string;
}> {
  const defaultResult = {
    success: false,
    service: "",
    authenticated: false,
    tokenSet: false,
    message: "Not on Android",
  };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisPing();
    return {
      success: result?.success === true,
      service: result?.service ?? "",
      authenticated: result?.authenticated === true,
      tokenSet: result?.tokenSet === true,
      message: result?.message ?? "",
    };
  } catch (error) {
    console.error("Failed to ping Artemis helper:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Check whether the Artemis helper is reachable on 127.0.0.1:18888.
 * Caches the result briefly to avoid repeated failed pings.
 */
let artemisAvailableCache: { available: boolean; checkedAt: number } | null = null;
const ARTEMIS_CACHE_TTL_MS = 30000;

export async function isArtemisAvailable(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  const now = Date.now();
  if (artemisAvailableCache && now - artemisAvailableCache.checkedAt < ARTEMIS_CACHE_TTL_MS) {
    return artemisAvailableCache.available;
  }
  try {
    const result = await artemisPing();
    artemisAvailableCache = { available: result.success, checkedAt: now };
    return result.success;
  } catch {
    artemisAvailableCache = { available: false, checkedAt: now };
    return false;
  }
}

/**
 * Dump UI hierarchy via Artemis helper.
 */
export async function artemisDump(): Promise<ArtemisResult> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisDump();
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      error: result?.success === true ? undefined : result?.message,
    };
  } catch (error) {
    console.error("Failed to dump via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Take a snapshot (screenshot) via Artemis helper.
 */
export async function artemisSnapshot(): Promise<ArtemisResult & { screenshotBase64?: string }> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisSnapshot();
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      screenshotBase64: result?.screenshotBase64 ?? undefined,
      error: result?.success === true ? undefined : result?.message,
    };
  } catch (error) {
    console.error("Failed to snapshot via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Dump UI hierarchy as XML via Artemis helper.
 */
export async function artemisDumpXml(): Promise<ArtemisResult & { xml?: string }> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisDumpXml();
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      xml: result?.xml ?? undefined,
      error: result?.success === true ? undefined : result?.message,
    };
  } catch (error) {
    console.error("Failed to dump XML via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Tap at coordinates via Artemis helper.
 */
export async function artemisTap(x: number, y: number): Promise<ArtemisResult> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisTap({ x, y });
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      error: result?.success === true ? undefined : result?.error,
    };
  } catch (error) {
    console.error("Failed to tap via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Double-tap at coordinates via Artemis helper.
 */
export async function artemisDoubleTap(x: number, y: number): Promise<ArtemisResult> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisDoubleTap({ x, y });
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      error: result?.success === true ? undefined : result?.error,
    };
  } catch (error) {
    console.error("Failed to double-tap via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Long press at coordinates via Artemis helper.
 */
export async function artemisLongPress(
  x: number,
  y: number,
  durationMs = 500
): Promise<ArtemisResult> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisLongPress({ x, y, duration: durationMs });
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      error: result?.success === true ? undefined : result?.error,
    };
  } catch (error) {
    console.error("Failed to long press via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Swipe via Artemis helper.
 */
export async function artemisSwipe(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  durationMs = 300,
): Promise<ArtemisResult> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisSwipe({ x1, y1, x2, y2, duration: durationMs });
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      error: result?.success === true ? undefined : result?.error,
    };
  } catch (error) {
    console.error("Failed to swipe via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Type text via Artemis helper.
 */
export async function artemisType(text: string, append = false): Promise<ArtemisResult> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisType({ text, append });
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      error: result?.success === true ? undefined : result?.error,
    };
  } catch (error) {
    console.error("Failed to type via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Clear the current focus or selection via Artemis helper.
 */
export async function artemisClear(): Promise<ArtemisResult> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisClear();
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      error: result?.success === true ? undefined : result?.error,
    };
  } catch (error) {
    console.error("Failed to clear via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Set clipboard text via Artemis helper.
 */
export async function artemisClipboard(text: string): Promise<ArtemisResult> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisClipboard(text);
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      error: result?.success === true ? undefined : result?.error,
    };
  } catch (error) {
    console.error("Failed to set clipboard via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Execute a global action via Artemis helper (back, home, recents, etc.).
 */
export async function artemisGlobal(action: string): Promise<ArtemisResult> {
  const defaultResult: ArtemisResult = { success: false, message: "Not on Android" };
  if (!isNativeAndroid()) return defaultResult;
  try {
    const result = await MayaAutomation.artemisGlobal({ action });
    return {
      success: result?.success === true,
      message: result?.message ?? "",
      error: result?.success === true ? undefined : result?.error,
    };
  } catch (error) {
    console.error("Failed to execute global action via Artemis:", error);
    return {
      ...defaultResult,
      message: error instanceof Error ? error.message : String(error),
    };
  }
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

export async function automateWhatsAppSendMedia(
  contactName: string,
  mediaType: "photo" | "document" | "video",
  filePath?: string,
  caption?: string,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  try {
    const { automateWhatsAppSendMedia } = await import("./agentLoop");
    return await automateWhatsAppSendMedia(contactName, mediaType, filePath, caption, phone);
  } catch (error: any) {
    return { success: false, message: `WhatsApp media send failed: ${error.message}` };
  }
}

export async function automateWhatsAppVoiceNote(
  contactName: string,
  durationSec: number = 5,
  phone?: string
): Promise<{ success: boolean; message: string }> {
  try {
    const { automateWhatsAppVoiceNote } = await import("./agentLoop");
    return await automateWhatsAppVoiceNote(contactName, durationSec, phone);
  } catch (error: any) {
    return { success: false, message: `WhatsApp voice note failed: ${error.message}` };
  }
}

export async function automateWhatsAppProfile(
  action: "change" | "remove",
  photoPath?: string
): Promise<{ success: boolean; message: string }> {
  try {
    const { automateWhatsAppProfile } = await import("./agentLoop");
    return await automateWhatsAppProfile(action, photoPath);
  } catch (error: any) {
    return { success: false, message: `Profile update failed: ${error.message}` };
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
// GPS / Location
// =========================================================================

export async function getCurrentLocation(): Promise<{
  success: boolean;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  provider?: string;
  timestamp?: number;
  error?: string;
  permissionRequired?: boolean;
  locationDisabled?: boolean;
  message?: string;
}> {
  if (!isNativeAndroid()) return { success: false };
  try {
    const result = await MayaAutomation.getCurrentLocation();
    return {
      success: result?.success === true,
      latitude: result?.latitude,
      longitude: result?.longitude,
      accuracy: result?.accuracy,
      provider: result?.provider,
      timestamp: result?.timestamp,
      error: result?.success === true ? undefined : result?.error,
      permissionRequired: result?.permissionRequired === true,
      locationDisabled: result?.locationDisabled === true,
      message: result?.message ?? "",
    };
  } catch (error) {
    console.error("Failed to get current location:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function requestLocationPermission(): Promise<{ requested?: boolean; granted?: boolean }> {
  if (!isNativeAndroid()) return { requested: false, granted: false };
  try {
    const result = await MayaAutomation.requestLocationPermission();
    return {
      requested: result?.requested === true,
      granted: result?.granted === true,
    };
  } catch (error) {
    console.error("Failed to request location permission:", error);
    return { requested: false, granted: false };
  }
}

export async function openLocationSettings(): Promise<{ opened?: boolean }> {
  if (!isNativeAndroid()) return { opened: false };
  try {
    const result = await MayaAutomation.openLocationSettings();
    return result;
  } catch (error) {
    console.error("Failed to open location settings:", error);
    return { opened: false };
  }
}

export async function openMap(options: { latitude: number; longitude: number; label?: string }): Promise<{
  success: boolean;
  message: string;
}> {
  if (!isNativeAndroid()) return { success: false, message: "Not on Android" };
  try {
    const result = await MayaAutomation.openMap(options);
    return result as { success: boolean; message: string };
  } catch (error: any) {
    console.error("Failed to open map:", error);
    return { success: false, message: `Open map failed: ${error.message}` };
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
