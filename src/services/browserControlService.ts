/**
 * BrowserControlService — real-time, human-like browser control.
 *
 * Controls the browser (or Android WebView) the way a human would:
 * open URLs, search, click elements, type into fields, scroll pages,
 * go back/forward, refresh, open/switch/close tabs.
 *
 * Works on web (DOM APIs) and degrades gracefully on Android WebView
 * via the Capacitor native bridge when available.
 */

import {
  isNativeAndroid,
  sendToNativeAutomation,
  tapRelative,
  typeInCurrentScreen,
  scrollScreen,
  pressBack,
} from "./nativeBridge";

export type BrowserActionType =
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
  // Browser detection / installed browsers
  | "BROWSER_DETECT_INSTALLED"
  | "BROWSER_LAUNCH_INSTALLED";

export interface BrowserAction {
  type: BrowserActionType;
  target?: string;        // URL, selector, or tab index
  payload?: string;       // text to type, search query, or JSON data
  x?: number;             // click x (0-1) or scroll px
  y?: number;             // click y (0-1) or scroll px
  speakText: string;
}

/** Result of a browser control step. */
export interface BrowserStepResult {
  success: boolean;
  message: string;
  data?: any;
}

/** Information about an installed browser. */
export interface InstalledBrowser {
  name: string;
  packageName: string;
  isDefault: boolean;
}

/** Browser account information. */
export interface BrowserAccount {
  email: string;
  username?: string;
  isSignedIn: boolean;
  browser: string;
}

/** Browser history entry. */
export interface BrowserHistoryEntry {
  url: string;
  title: string;
  visitTime: number;
}

/** Autofill profile data. */
export interface AutofillProfile {
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  country?: string;
  creditCard?: string;
  expiry?: string;
  cvv?: string;
}

/** Research result. */
export interface ResearchResult {
  query: string;
  sources: Array<{ title: string; url: string; snippet: string }>;
  summary: string;
}

/**
 * Normalise a URL: ensure it has a scheme.
 */
function normaliseUrl(target: string): string {
  const trimmed = target.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^www\./i.test(trimmed)) return `https://${trimmed}`;
  return `https://${trimmed}`;
}

/**
 * Open a URL in the browser. On mobile (Android WebView) this navigates
 * the current WebView; on desktop web it opens a new tab.
 */
export async function browserOpen(target: string): Promise<BrowserStepResult> {
  const url = normaliseUrl(target);
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_OPEN",
        target: url,
      });
      if (res) return { success: true, message: `Browser mein ${url} khol diya hai.` };
      // Fallback: navigate WebView
      const win = window as any;
      if (win.location) {
        win.location.href = url;
      }
      return { success: true, message: `Browser mein ${url} khol diya hai.` };
    }
    // Web: open in new tab
    const tab = window.open(url, "_blank");
    if (tab) {
      tab.opener = null;
      return { success: true, message: `Naye tab mein ${url} khol diya hai.` };
    }
    // Popup blocked — navigate current tab instead
    window.location.href = url;
    return { success: true, message: `${url} khol diya hai.` };
  } catch (err: any) {
    return { success: false, message: `Browser kholne mein dikkat aayi: ${err.message}` };
  }
}

/**
 * Search the web using Google.
 */
export async function browserSearch(query: string): Promise<BrowserStepResult> {
  const url = `https://www.google.com/search?q=${encodeURIComponent(query.trim())}`;
  return browserOpen(url).then((r) => ({
    ...r,
    message: r.success ? `Google par "${query}" search kiya hai.` : r.message,
  }));
}

/**
 * Navigate directly to a URL (alias of open, kept for intent clarity).
 */
export async function browserNavigate(target: string): Promise<BrowserStepResult> {
  return browserOpen(target);
}

/**
 * Click an element on the current page.
 * - On web: uses document.querySelector(selector) and .click(), or falls back
 *   to clicking at relative coordinates (x, y in 0-1 range).
 * - On Android: delegates to native tap.
 */
export async function browserClick(
  selectorOrText: string,
  x?: number,
  y?: number
): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      if (x !== undefined && y !== undefined) {
        const ok = await tapRelative(x, y);
        return {
          success: ok,
          message: ok ? "Element par click kar diya hai." : "Click karne mein dikkat aayi.",
        };
      }
      const res = await sendToNativeAutomation({
        type: "BROWSER_CLICK",
        target: selectorOrText,
      });
      return {
        success: res,
        message: res ? "Element par click kar diya hai." : "Click karne mein dikkat aayi.",
      };
    }

    // Web DOM path
    if (document) {
      let el: Element | null = null;

      // Try CSS selector first
      if (selectorOrText.startsWith("#") || selectorOrText.startsWith(".") || selectorOrText.includes("[")) {
        el = document.querySelector(selectorOrText);
      }

      // Fallback: match by text content
      if (!el) {
        const match = Array.from(document.querySelectorAll("a, button, [role='button'], input[type='submit'], input[type='button']"))
          .find((e) => e.textContent?.trim().toLowerCase().includes(selectorOrText.toLowerCase()));
        el = match ?? null;
      }

      if (el) {
        (el as HTMLElement).click();
        return { success: true, message: "Element par click kar diya hai." };
      }

      // Last resort: click at relative coordinates
      if (x !== undefined && y !== undefined) {
        const cx = x * window.innerWidth;
        const cy = y * window.innerHeight;
        const elementAt = document.elementFromPoint(cx, cy);
        if (elementAt) {
          (elementAt as HTMLElement).click();
          return { success: true, message: "Position par click kar diya hai." };
        }
      }

      return { success: false, message: "Element nahi mila click karne ke liye." };
    }

    return { success: false, message: "Browser DOM uplabdh nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Click fail hua: ${err.message}` };
  }
}

/**
 * Type text into a focused element or an input matched by selector.
 */
export async function browserType(
  text: string,
  selector?: string
): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      if (selector) {
        const res = await sendToNativeAutomation({
          type: "BROWSER_TYPE",
          target: selector,
          payload: text,
        });
        return {
          success: res,
          message: res ? "Text type kar diya hai." : "Type karne mein dikkat aayi.",
        };
      }
      const res = await typeInCurrentScreen(text);
      return {
        success: res.success,
        message: res.success ? "Text type kar diya hai." : "Type karne mein dikkat aayi.",
      };
    }

    if (document && selector) {
      const el = document.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement | null;
      if (el) {
        el.focus();
        el.value = text;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { success: true, message: "Text type kar diya hai." };
      }
      return { success: false, message: "Input field nahi mila." };
    }

    // No selector: type into the active element
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) {
      (active as HTMLInputElement).value = text;
      active.dispatchEvent(new Event("input", { bubbles: true }));
      return { success: true, message: "Text type kar diya hai." };
    }

    return { success: false, message: "Koi focusable input field nahi mila." };
  } catch (err: any) {
    return { success: false, message: `Type fail hua: ${err.message}` };
  }
}

/**
 * Scroll the current page.
 * direction: "up" | "down" | "left" | "right"
 * px: optional pixel amount (defaults to a human-like viewport scroll)
 */
export async function browserScroll(
  direction: "up" | "down" | "left" | "right",
  px?: number
): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      await scrollScreen(direction);
      return {
        success: true,
        message: `Screen ${direction} scroll ki hai.`,
      };
    }

    if (document) {
      const amount = px ?? Math.round(window.innerHeight * 0.7);
      let scrollX = 0;
      let scrollY = 0;

      switch (direction) {
        case "up": scrollY = -amount; break;
        case "down": scrollY = amount; break;
        case "left": scrollX = -amount; break;
        case "right": scrollX = amount; break;
      }

      window.scrollBy({ left: scrollX, top: scrollY, behavior: "smooth" });
      return { success: true, message: `Page ${direction} scroll kar di hai.` };
    }

    return { success: false, message: "Browser DOM uplabdh nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Scroll fail hua: ${err.message}` };
  }
}

/**
 * Go back in browser history.
 */
export async function browserBack(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_BACK" });
      return {
        success: res,
        message: res ? "Peeche gaye hain." : "Back karne mein dikkat aayi.",
      };
    }
    if (history.length > 1) {
      history.back();
      return { success: true, message: "Peeche gaye hain." };
    }
    return { success: false, message: "History mein peeche jane ke liye kuch nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Back fail hua: ${err.message}` };
  }
}

/**
 * Go forward in browser history.
 */
export async function browserForward(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_FORWARD" });
      return {
        success: res,
        message: res ? "Aage badh gaye hain." : "Forward karne mein dikkat aayi.",
      };
    }
    history.forward();
    return { success: true, message: "Aage badh gaye hain." };
  } catch (err: any) {
    return { success: false, message: `Forward fail hua: ${err.message}` };
  }
}

/**
 * Refresh the current page.
 */
export async function browserRefresh(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_REFRESH" });
      return {
        success: res,
        message: res ? "Page refresh kar diya hai." : "Refresh karne mein dikkat aayi.",
      };
    }
    location.reload();
    return { success: true, message: "Page refresh kar diya hai." };
  } catch (err: any) {
    return { success: false, message: `Refresh fail hua: ${err.message}` };
  }
}

/**
 * Open a new tab.
 */
export async function browserNewTab(url?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_NEW_TAB",
        target: url,
      });
      return {
        success: res,
        message: res ? "Naya tab khol diya hai." : "Naya tab kholne mein dikkat aayi.",
      };
    }
    const targetUrl = url ? normaliseUrl(url) : "about:blank";
    const tab = window.open(targetUrl, "_blank");
    if (tab) {
      tab.opener = null;
      return { success: true, message: "Naya tab khol diya hai." };
    }
    return { success: false, message: "Popup block kar diya gaya hai. Naya tab nahi khul paaya." };
  } catch (err: any) {
    return { success: false, message: `Naya tab kholne mein dikkat: ${err.message}` };
  }
}

/**
 * Close the current tab.
 */
export async function browserCloseTab(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_CLOSE_TAB" });
      return {
        success: res,
        message: res ? "Tab band kar diya hai." : "Tab band karne mein dikkat aayi.",
      };
    }
    window.close();
    return { success: true, message: "Tab band kar diya hai." };
  } catch (err: any) {
    return { success: false, message: `Tab band karne mein dikkat: ${err.message}` };
  }
}

/**
 * Switch to a tab by index (0-based).
 */
export async function browserSwitchTab(index: number): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_SWITCH_TAB",
        target: String(index),
      });
      return {
        success: res,
        message: res ? `Tab ${index + 1} par switch kar diya hai.` : "Tab switch karne mein dikkat aayi.",
      };
    }
    // Web: window.open tabs can't be enumerated reliably from JS for security.
    // We open the target URL in a new tab as a best-effort switch.
    return { success: false, message: "Web par tab switch swachalit roop se supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Tab switch fail hua: ${err.message}` };
  }
}

// ============================================================================
// Account Management
// ============================================================================

/**
 * Create a new account on the current page by filling registration fields.
 * payload should be a JSON string with account details.
 */
export async function browserAccountCreate(payload?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_ACCOUNT_CREATE",
        target: payload,
      });
      return {
        success: res,
        message: res ? "Naya account banaya gaya hai." : "Account banane mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    const data = payload ? JSON.parse(payload) : {};
    // Fill common registration fields
    const fields: Record<string, string> = {
      "input[name='email'], input[type='email']": data.email || "",
      "input[name='username'], input[type='text']": data.username || "",
      "input[name='password'], input[type='password']": data.password || "",
      "input[name='confirm_password'], input[name='confirmPassword']": data.confirmPassword || "",
    };
    let filled = 0;
    for (const [selector, value] of Object.entries(fields)) {
      if (!value) continue;
      const el = document.querySelector(selector) as HTMLInputElement | null;
      if (el) {
        el.focus();
        el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        filled++;
      }
    }
    return {
      success: filled > 0,
      message: filled > 0 ? `${filled} field bhare gaye hain. Submit karein.` : "Registration field nahi mile.",
    };
  } catch (err: any) {
    return { success: false, message: `Account create fail hua: ${err.message}` };
  }
}

/**
 * Log into an account by filling login fields.
 */
export async function browserAccountLogin(payload?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_ACCOUNT_LOGIN",
        target: payload,
      });
      return {
        success: res,
        message: res ? "Login kar diya gaya hai." : "Login mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    const data = payload ? JSON.parse(payload) : {};
    const emailEl = document.querySelector("input[name='email'], input[type='email'], input[name='username'], input[type='text']") as HTMLInputElement | null;
    const passEl = document.querySelector("input[name='password'], input[type='password']") as HTMLInputElement | null;
    let filled = 0;
    if (emailEl && data.email) {
      emailEl.focus();
      emailEl.value = data.email;
      emailEl.dispatchEvent(new Event("input", { bubbles: true }));
      filled++;
    }
    if (passEl && data.password) {
      passEl.focus();
      passEl.value = data.password;
      passEl.dispatchEvent(new Event("input", { bubbles: true }));
      filled++;
    }
    return {
      success: filled > 0,
      message: filled > 0 ? "Login details bhare gaye hain. Submit karein." : "Login field nahi mile.",
    };
  } catch (err: any) {
    return { success: false, message: `Login fail hua: ${err.message}` };
  }
}

/**
 * Log out of the current account by clicking logout/sign-out elements.
 */
export async function browserAccountLogout(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_ACCOUNT_LOGOUT" });
      return {
        success: res,
        message: res ? "Logout kar diya gaya hai." : "Logout mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    // Try common logout selectors
    const logoutSelectors = [
      "a[href*='logout']", "a[href*='signout']", "a[href*='sign-out']",
      "button[href*='logout']", "button[href*='signout']",
      "[role='button'][href*='logout']", "[role='button'][href*='signout']",
    ];
    for (const sel of logoutSelectors) {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (el) {
        el.click();
        return { success: true, message: "Logout kar diya gaya hai." };
      }
    }
    // Try by text content
    const logoutText = Array.from(document.querySelectorAll("a, button, [role='button']"))
      .find((e) => /logout|sign.?out|sign out|log out/i.test(e.textContent?.trim() || ""));
    if (logoutText) {
      (logoutText as HTMLElement).click();
      return { success: true, message: "Logout kar diya gaya hai." };
    }
    return { success: false, message: "Logout button nahi mila." };
  } catch (err: any) {
    return { success: false, message: `Logout fail hua: ${err.message}` };
  }
}

/**
 * Switch between signed-in accounts.
 */
export async function browserAccountSwitch(account?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_ACCOUNT_SWITCH",
        target: account,
      });
      return {
        success: res,
        message: res ? "Account switch kar diya gaya hai." : "Account switch mein dikkat aayi.",
      };
    }
    return { success: false, message: "Account switch web par supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Account switch fail hua: ${err.message}` };
  }
}

// ============================================================================
// Settings Control
// ============================================================================

/**
 * Open browser settings.
 */
export async function browserSettingsOpen(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_SETTINGS_OPEN" });
      return {
        success: res,
        message: res ? "Browser settings khol diye hain." : "Settings kholne mein dikkat aayi.",
      };
    }
    return { success: false, message: "Browser settings web par directly accessible nahi hain." };
  } catch (err: any) {
    return { success: false, message: `Settings open fail hua: ${err.message}` };
  }
}

/**
 * Control a specific browser setting.
 * payload: JSON with { setting: "cookies|popups|notifications|location|camera|microphone|javascript", value: true|false }
 */
export async function browserSettingsControl(payload?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_SETTINGS_CONTROL",
        target: payload,
      });
      return {
        success: res,
        message: res ? "Browser setting control ki gayi hai." : "Setting control mein dikkat aayi.",
      };
    }
    return { success: false, message: "Browser setting control web par supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Setting control fail hua: ${err.message}` };
  }
}

// ============================================================================
// History Management
// ============================================================================

/**
 * View browsing history.
 */
export async function browserHistoryView(): Promise<BrowserStepResult & { data?: BrowserHistoryEntry[] }> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_HISTORY_VIEW" });
      return {
        success: res,
        message: res ? "History view ki gayi hai." : "History view mein dikkat aayi.",
      };
    }
    // Web: access browser history (limited)
    const entries: BrowserHistoryEntry[] = [];
    try {
      for (let i = 0; i < history.length; i++) {
        // Note: Web security restricts accessing actual URLs from history
        entries.push({ url: "", title: "", visitTime: 0 });
      }
    } catch {}
    return {
      success: true,
      message: `History mein ${entries.length} entries hain.`,
      data: entries,
    };
  } catch (err: any) {
    return { success: false, message: `History view fail hua: ${err.message}` };
  }
}

/**
 * Delete specific history entry by URL.
 */
export async function browserHistoryDelete(url?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_HISTORY_DELETE",
        target: url,
      });
      return {
        success: res,
        message: res ? "History entry delete kar di gayi hai." : "History delete mein dikkat aayi.",
      };
    }
    return { success: false, message: "Web par specific history delete supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `History delete fail hua: ${err.message}` };
  }
}

/**
 * Delete history within a date range.
 * payload: JSON with { startDate, endDate }
 */
export async function browserHistoryDeleteRange(payload?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_HISTORY_DELETE_RANGE",
        target: payload,
      });
      return {
        success: res,
        message: res ? "History range delete kar di gayi hai." : "History range delete mein dikkat aayi.",
      };
    }
    return { success: false, message: "Web par history range delete supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `History range delete fail hua: ${err.message}` };
  }
}

/**
 * Delete all browsing history.
 */
export async function browserHistoryDeleteAll(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_HISTORY_DELETE_ALL" });
      return {
        success: res,
        message: res ? "Sabhi history delete kar di gayi hai." : "History delete mein dikkat aayi.",
      };
    }
    return { success: false, message: "Web par sabhi history delete supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `History delete all fail hua: ${err.message}` };
  }
}

// ============================================================================
// Autofill
// ============================================================================

/**
 * Enable browser autofill.
 */
export async function browserAutofillEnable(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_AUTOFILL_ENABLE" });
      return {
        success: res,
        message: res ? "Autofill enable kar diya gaya hai." : "Autofill enable mein dikkat aayi.",
      };
    }
    return { success: false, message: "Autofill enable web par supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Autofill enable fail hua: ${err.message}` };
  }
}

/**
 * Disable browser autofill.
 */
export async function browserAutofillDisable(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_AUTOFILL_DISABLE" });
      return {
        success: res,
        message: res ? "Autofill disable kar diya gaya hai." : "Autofill disable mein dikkat aayi.",
      };
    }
    return { success: false, message: "Autofill disable web par supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Autofill disable fail hua: ${err.message}` };
  }
}

/**
 * Autofill a form with profile data.
 * payload: JSON with autofill profile data
 */
export async function browserAutofillFill(payload?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_AUTOFILL_FILL",
        target: payload,
      });
      return {
        success: res,
        message: res ? "Autofill kar diya gaya hai." : "Autofill mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    const data = payload ? JSON.parse(payload) : {};
    const profile: AutofillProfile = data;
    let filled = 0;
    const fieldMap: Record<string, string | undefined> = {
      "input[name='name'], input[name='full_name'], input[type='text']": profile.name,
      "input[name='email'], input[type='email']": profile.email,
      "input[name='phone'], input[name='tel'], input[type='tel']": profile.phone,
      "input[name='address'], input[name='street']": profile.address,
      "input[name='city']": profile.city,
      "input[name='state'], input[name='province']": profile.state,
      "input[name='zip'], input[name='postal_code'], input[name='zipcode']": profile.zipCode,
      "input[name='country']": profile.country,
    };
    for (const [selector, value] of Object.entries(fieldMap)) {
      if (!value) continue;
      const el = document.querySelector(selector) as HTMLInputElement | null;
      if (el) {
        el.focus();
        el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        filled++;
      }
    }
    return {
      success: filled > 0,
      message: filled > 0 ? `${filled} field autofill kiye gaye hain.` : "Autofill ke liye koi field nahi mila.",
    };
  } catch (err: any) {
    return { success: false, message: `Autofill fill fail hua: ${err.message}` };
  }
}

/**
 * Manage autofill profiles (view, add, edit, delete).
 * payload: JSON with { action: "view|add|edit|delete", profile: {...} }
 */
export async function browserAutofillManage(payload?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_AUTOFILL_MANAGE",
        target: payload,
      });
      return {
        success: res,
        message: res ? "Autofill manage kar liya gaya hai." : "Autofill manage mein dikkat aayi.",
      };
    }
    return { success: false, message: "Autofill manage web par supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Autofill manage fail hua: ${err.message}` };
  }
}

// ============================================================================
// Copy / Paste
// ============================================================================

/**
 * Copy text to clipboard.
 */
export async function browserCopy(text?: string): Promise<BrowserStepResult> {
  try {
    const textToCopy = text ?? (document ? window.getSelection()?.toString() || "" : "");
    if (!textToCopy) {
      return { success: false, message: "Copy karne ke liye koi text nahi hai." };
    }
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_COPY",
        target: textToCopy,
      });
      return {
        success: res,
        message: res ? "Clipboard mein copy kar diya gaya hai." : "Copy mein dikkat aayi.",
      };
    }
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(textToCopy);
      return { success: true, message: "Clipboard mein copy kar diya gaya hai." };
    }
    // Fallback: use execCommand
    const textArea = document.createElement("textarea");
    textArea.value = textToCopy;
    document.body.appendChild(textArea);
    textArea.select();
    document.execCommand("copy");
    document.body.removeChild(textArea);
    return { success: true, message: "Clipboard mein copy kar diya gaya hai." };
  } catch (err: any) {
    return { success: false, message: `Copy fail hua: ${err.message}` };
  }
}

/**
 * Paste text from clipboard.
 */
export async function browserPaste(): Promise<BrowserStepResult & { data?: string }> {
  try {
    let text = "";
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_PASTE" });
      // For native, we can't easily get clipboard back; return success
      return { success: res, message: res ? "Clipboard se paste kiya gaya hai." : "Paste mein dikkat aayi." };
    }
    if (navigator.clipboard) {
      text = await navigator.clipboard.readText();
      return { success: true, message: "Clipboard se text read kar liya gaya hai.", data: text };
    }
    return { success: false, message: "Clipboard access supported nahi hai." };
  } catch (err: any) {
    return { success: false, message: `Paste fail hua: ${err.message}` };
  }
}

/**
 * Copy selected text on the page.
 */
export async function browserCopySelected(): Promise<BrowserStepResult> {
  try {
    const selection = document ? window.getSelection()?.toString() || "" : "";
    if (!selection) {
      return { success: false, message: "Koi text selected nahi hai." };
    }
    return browserCopy(selection);
  } catch (err: any) {
    return { success: false, message: `Copy selected fail hua: ${err.message}` };
  }
}

/**
 * Paste clipboard content into a focused field.
 */
export async function browserPasteToField(selector?: string): Promise<BrowserStepResult> {
  try {
    const pasteResult = await browserPaste();
    if (!pasteResult.success || !pasteResult.data) {
      return pasteResult as BrowserStepResult;
    }
    const text = pasteResult.data;
    if (isNativeAndroid()) {
      const res = await typeInCurrentScreen(text);
      return {
        success: res.success,
        message: res.success ? "Clipboard content field mein paste kar diya gaya hai." : "Paste mein dikkat aayi.",
      };
    }
    if (document && selector) {
      const el = document.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement | null;
      if (el) {
        el.focus();
        el.value = text;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { success: true, message: "Clipboard content field mein paste kar diya gaya hai." };
      }
      return { success: false, message: "Input field nahi mila." };
    }
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) {
      (active as HTMLInputElement).value = text;
      active.dispatchEvent(new Event("input", { bubbles: true }));
      return { success: true, message: "Clipboard content field mein paste kar diya gaya hai." };
    }
    return { success: false, message: "Koi focusable input field nahi mila." };
  } catch (err: any) {
    return { success: false, message: `Paste to field fail hua: ${err.message}` };
  }
}

// ============================================================================
// Form Filling
// ============================================================================

/**
 * Fill an entire form with provided data.
 * payload: JSON with field mappings { "selector": "value", ... } or field names
 */
export async function browserFillForm(payload?: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_FILL_FORM",
        target: payload,
      });
      return {
        success: res,
        message: res ? "Form fill kar diya gaya hai." : "Form fill mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    const data = payload ? JSON.parse(payload) : {};
    let filled = 0;
    for (const [key, value] of Object.entries(data)) {
      if (typeof value !== "string") continue;
      let el: Element | null = null;
      // Try by selector if key starts with # or .
      if (key.startsWith("#") || key.startsWith(".") || key.includes("[")) {
        el = document.querySelector(key);
      } else {
        // Try by name attribute
        el = document.querySelector(`[name="${key}"], [id="${key}"]`);
      }
      if (el) {
        (el as HTMLInputElement).focus();
        (el as HTMLInputElement).value = value;
        (el as HTMLInputElement).dispatchEvent(new Event("input", { bubbles: true }));
        (el as HTMLInputElement).dispatchEvent(new Event("change", { bubbles: true }));
        filled++;
      }
    }
    return {
      success: filled > 0,
      message: filled > 0 ? `${filled} field form mein bhare gaye hain.` : "Form field nahi mile.",
    };
  } catch (err: any) {
    return { success: false, message: `Form fill fail hua: ${err.message}` };
  }
}

/**
 * Fill a single field by selector or name.
 */
export async function browserFillField(selector: string, value: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_FILL_FIELD",
        target: selector,
        payload: value,
      });
      return {
        success: res,
        message: res ? "Field fill kar diya gaya hai." : "Field fill mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    let el: Element | null = null;
    if (selector.startsWith("#") || selector.startsWith(".") || selector.includes("[")) {
      el = document.querySelector(selector);
    } else {
      el = document.querySelector(`[name="${selector}"], [id="${selector}"]`);
    }
    if (el) {
      (el as HTMLInputElement).focus();
      (el as HTMLInputElement).value = value;
      (el as HTMLInputElement).dispatchEvent(new Event("input", { bubbles: true }));
      (el as HTMLInputElement).dispatchEvent(new Event("change", { bubbles: true }));
      return { success: true, message: "Field fill kar diya gaya hai." };
    }
    return { success: false, message: "Field nahi mila." };
  } catch (err: any) {
    return { success: false, message: `Field fill fail hua: ${err.message}` };
  }
}

/**
 * Submit the current form.
 */
export async function browserFormSubmit(): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_FORM_SUBMIT" });
      return {
        success: res,
        message: res ? "Form submit kar diya gaya hai." : "Form submit mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    const form = document.querySelector("form") as HTMLFormElement | null;
    if (form) {
      form.requestSubmit();
      return { success: true, message: "Form submit kar diya gaya hai." };
    }
    // Try clicking submit button
    const submitBtn = document.querySelector("input[type='submit'], button[type='submit'], button:not([type])") as HTMLElement | null;
    if (submitBtn) {
      submitBtn.click();
      return { success: true, message: "Form submit kar diya gaya hai." };
    }
    return { success: false, message: "Koi form ya submit button nahi mila." };
  } catch (err: any) {
    return { success: false, message: `Form submit fail hua: ${err.message}` };
  }
}

// ============================================================================
// Research
// ============================================================================

/**
 * Research a topic by searching and extracting information from results.
 * payload: JSON with { query, maxResults }
 */
export async function browserResearch(payload?: string): Promise<BrowserStepResult & { data?: ResearchResult }> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_RESEARCH",
        target: payload,
      });
      return {
        success: res,
        message: res ? "Research complete ho gaya hai." : "Research mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    const data = payload ? JSON.parse(payload) : {};
    const query = data.query || "";
    if (!query) {
      return { success: false, message: "Research ke liye query chahiye hai." };
    }
    // Open search results
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    await browserOpen(searchUrl);
    return {
      success: true,
      message: `Research query "${query}" ke liye search results khole gaye hain.`,
      data: { query, sources: [], summary: "Search results khole gaye hain. Manual review karein." },
    };
  } catch (err: any) {
    return { success: false, message: `Research fail hua: ${err.message}` };
  }
}

/**
 * Extract key information from the current page.
 */
export async function browserResearchExtract(): Promise<BrowserStepResult & { data?: any }> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_RESEARCH_EXTRACT" });
      return {
        success: res,
        message: res ? "Page extract kar liya gaya hai." : "Extract mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    const title = document.title || "";
    const text = document.body?.innerText?.slice(0, 2000) || "";
    return {
      success: true,
      message: "Page content extract kar liya gaya hai.",
      data: { title, text, url: window.location.href },
    };
  } catch (err: any) {
    return { success: false, message: `Extract fail hua: ${err.message}` };
  }
}

/**
 * Summarize the current page content.
 */
export async function browserResearchSummarize(): Promise<BrowserStepResult & { data?: { summary: string } }> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_RESEARCH_SUMMARIZE" });
      return {
        success: res,
        message: res ? "Page summarize kar liya gaya hai." : "Summarize mein dikkat aayi.",
      };
    }
    if (!document) {
      return { success: false, message: "Browser DOM uplabdh nahi hai." };
    }
    const text = document.body?.innerText?.slice(0, 3000) || "";
    const summary = text.length > 0 ? `Page summary: ${text.slice(0, 200)}...` : "Koi content nahi mila.";
    return {
      success: true,
      message: "Page summarize kar liya gaya hai.",
      data: { summary },
    };
  } catch (err: any) {
    return { success: false, message: `Summarize fail hua: ${err.message}` };
  }
}

// ============================================================================
// Installed Browser Detection
// ============================================================================

/**
 * Detect installed browsers on the device.
 */
export async function browserDetectInstalled(): Promise<BrowserStepResult & { data?: InstalledBrowser[] }> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({ type: "BROWSER_DETECT_INSTALLED" });
      return {
        success: res,
        message: res ? "Installed browsers detect kar liye gaye hain." : "Browser detection mein dikkat aayi.",
      };
    }
    return { success: false, message: "Installed browser detection sirf Android par available hai." };
  } catch (err: any) {
    return { success: false, message: `Browser detection fail hua: ${err.message}` };
  }
}

/**
 * Launch a specific installed browser.
 * target: package name or browser name
 */
export async function browserLaunchInstalled(target: string): Promise<BrowserStepResult> {
  try {
    if (isNativeAndroid()) {
      const res = await sendToNativeAutomation({
        type: "BROWSER_LAUNCH_INSTALLED",
        target,
      });
      return {
        success: res,
        message: res ? `${target} launch kar diya gaya hai.` : "Browser launch mein dikkat aayi.",
      };
    }
    return { success: false, message: "Installed browser launch sirf Android par available hai." };
  } catch (err: any) {
    return { success: false, message: `Browser launch fail hua: ${err.message}` };
  }
}

/**
 * Execute a single browser action. Returns a BrowserStepResult.
 */
export async function executeBrowserAction(action: BrowserAction): Promise<BrowserStepResult> {
  switch (action.type) {
    case "BROWSER_OPEN":
      return browserOpen(action.target || "");
    case "BROWSER_NAVIGATE":
      return browserNavigate(action.target || "");
    case "BROWSER_SEARCH":
      return browserSearch(action.payload || action.target || "");
    case "BROWSER_CLICK":
      return browserClick(action.target || "", action.x, action.y);
    case "BROWSER_TYPE":
      return browserType(action.payload || action.target || "", action.target);
    case "BROWSER_SCROLL": {
      const dir = (action.payload as "up" | "down" | "left" | "right") || "down";
      return browserScroll(dir);
    }
    case "BROWSER_BACK":
      return browserBack();
    case "BROWSER_FORWARD":
      return browserForward();
    case "BROWSER_REFRESH":
      return browserRefresh();
    case "BROWSER_NEW_TAB":
      return browserNewTab(action.target);
    case "BROWSER_CLOSE_TAB":
      return browserCloseTab();
    case "BROWSER_SWITCH_TAB":
      return browserSwitchTab(typeof action.target === "string" ? parseInt(action.target, 10) || 0 : 0);
    // Account management
    case "BROWSER_ACCOUNT_CREATE":
      return browserAccountCreate(action.payload);
    case "BROWSER_ACCOUNT_LOGIN":
      return browserAccountLogin(action.payload);
    case "BROWSER_ACCOUNT_LOGOUT":
      return browserAccountLogout();
    case "BROWSER_ACCOUNT_SWITCH":
      return browserAccountSwitch(action.target);
    // Settings control
    case "BROWSER_SETTINGS_OPEN":
      return browserSettingsOpen();
    case "BROWSER_SETTINGS_CONTROL":
      return browserSettingsControl(action.payload);
    // History management
    case "BROWSER_HISTORY_VIEW":
      return browserHistoryView();
    case "BROWSER_HISTORY_DELETE":
      return browserHistoryDelete(action.target);
    case "BROWSER_HISTORY_DELETE_RANGE":
      return browserHistoryDeleteRange(action.payload);
    case "BROWSER_HISTORY_DELETE_ALL":
      return browserHistoryDeleteAll();
    // Autofill
    case "BROWSER_AUTOFILL_ENABLE":
      return browserAutofillEnable();
    case "BROWSER_AUTOFILL_DISABLE":
      return browserAutofillDisable();
    case "BROWSER_AUTOFILL_FILL":
      return browserAutofillFill(action.payload);
    case "BROWSER_AUTOFILL_MANAGE":
      return browserAutofillManage(action.payload);
    // Copy / paste
    case "BROWSER_COPY":
      return browserCopy(action.payload);
    case "BROWSER_PASTE":
      return browserPaste();
    case "BROWSER_COPY_SELECTED":
      return browserCopySelected();
    case "BROWSER_PASTE_TO_FIELD":
      return browserPasteToField(action.target);
    // Form filling
    case "BROWSER_FILL_FORM":
      return browserFillForm(action.payload);
    case "BROWSER_FILL_FIELD":
      return browserFillField(action.target || "", action.payload || "");
    case "BROWSER_FORM_SUBMIT":
      return browserFormSubmit();
    // Research
    case "BROWSER_RESEARCH":
      return browserResearch(action.payload);
    case "BROWSER_RESEARCH_EXTRACT":
      return browserResearchExtract();
    case "BROWSER_RESEARCH_SUMMARIZE":
      return browserResearchSummarize();
    // Installed browsers
    case "BROWSER_DETECT_INSTALLED":
      return browserDetectInstalled();
    case "BROWSER_LAUNCH_INSTALLED":
      return browserLaunchInstalled(action.target || "");
    default:
      return { success: false, message: "Unknown browser action type." };
  }
}
