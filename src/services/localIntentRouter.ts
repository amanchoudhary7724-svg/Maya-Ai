/**
 * LocalIntentRouter — deterministic, zero-latency local intent classification.
 *
 * Classifies simple voice/text commands in <15ms without invoking cloud LLMs or
 * ARTEMIS visual processing. Uses the installed application catalog as the source of truth.
 */

import { resolveAppName, type AppCatalogEntry, type ResolveResult } from "./appResolver";
import type { AssistantAction } from "./androidBridge";

export type LocalActionCategory =
  | "OPEN_APP"
  | "SEARCH_IN_APP"
  | "PLAY_MEDIA"
  | "CALL_CONTACT"
  | "CALL_NUMBER"
  | "OPEN_DIALER"
  | "SEARCH_CONTACT"
  | "NAVIGATE_BACK"
  | "SCROLL"
  | "TAP"
  | "CLOSE_CURRENT_APP"
  | "CLOSE_NAMED_APP"
  | "RETURN_TO_MAYA"
  | "GO_HOME"
  | "PRESS_BACK"
  | "LONG_PRESS"
  | "SWIPE"
  | "TYPE_TEXT"
  | "SEARCH"
  | "READ_SCREEN"
  | "COMPLEX_UI_WORKFLOW"
  | "UNKNOWN_ACTION";

export interface ClassifiedIntent {
  actionCategory: LocalActionCategory;
  action: AssistantAction | null;
  needsClarification: boolean;
  clarificationMessage?: string;
  matchedAppName?: string;
  confidence: number; // 0.0 to 1.0
}

/**
 * Classify a user command deterministically before falling back to cloud AI.
 */
export function classifyLocalIntent(
  userSpeech: string,
  catalog: AppCatalogEntry[]
): ClassifiedIntent {
  const raw = userSpeech.trim();
  if (!raw) {
    return {
      actionCategory: "UNKNOWN_ACTION",
      action: null,
      needsClarification: false,
      confidence: 0,
    };
  }

  const s = raw.toLowerCase().replace(/[.,!?]/g, "").trim();

  // 1. RETURN_TO_MAYA
  if (
    /^(?:return\s+to\s+maya|maya\s*(?:par\s*)?(?:wapas|vapas)\s*aao|wapas\s+maya|vapas\s+maya|maya\s+kholo|maya\s+app\s+kholo|open\s+maya)$/i.test(
      s
    )
  ) {
    return {
      actionCategory: "RETURN_TO_MAYA",
      action: {
        type: "RETURN_TO_MAYA",
        speakText: "Maya wapas foreground mein aa gayi hai.",
      },
      needsClarification: false,
      confidence: 1.0,
    };
  }

  // 2. CLOSE_CURRENT_APP
  if (
    /^(?:close\s*(?:current\s*)?app|app\s*band\s*karo|(?:is\s*)?app\s*se\s*bahar\s*aao|current\s*app\s*close|band\s*karo)$/i.test(
      s
    )
  ) {
    return {
      actionCategory: "CLOSE_CURRENT_APP",
      action: {
        type: "CLOSE_CURRENT_APP",
        speakText: "Current app se bahar aa gaye hain.",
      },
      needsClarification: false,
      confidence: 1.0,
    };
  }

  // 3. GO_HOME
  if (
    /^(?:go\s*home|home\s*screen(?:\s*par\s*jao)?|home\s*go|ghar\s*jao|go\s*to\s*home\s*screen)$/i.test(
      s
    )
  ) {
    return {
      actionCategory: "GO_HOME",
      action: {
        type: "GO_HOME",
        speakText: "Home screen par gaye hain.",
      },
      needsClarification: false,
      confidence: 1.0,
    };
  }

  // 4. PRESS_BACK
  if (/^(?:press\s*back|go\s*back|back\s*jao|peeche\s*jao|back)$/i.test(s)) {
    return {
      actionCategory: "PRESS_BACK",
      action: {
        type: "PRESS_BACK",
        action: "BACK",
        speakText: "Peeche gaye hain.",
      },
      needsClarification: false,
      confidence: 1.0,
    };
  }

  // 4b. OPEN_DIALER
  if (
    /^(?:open\s*(?:the\s*)?dialer|dialer\s*kholo|phone\s*kholo|call\s*screen\s*kholo|dialer\s*open)$/i.test(
      s
    )
  ) {
    return {
      actionCategory: "OPEN_APP",
      action: {
        type: "OPEN_DIALER",
        speakText: "Dialer khol diya hai.",
      },
      needsClarification: false,
      confidence: 1.0,
    };
  }

  // 4c. CALL_NUMBER — "Is number par call lagao", "call 9876543210"
  const callNumberMatch =
    s.match(/^(?:call\s+|phone\s+|dial\s+|number\s+)?(\d{7,})\s*(?:par\s*)?(?:call\s+)?(?:lagao|karo|do)?$/i) ||
    s.match(/^(?:is\s+number\s+par\s*)?(?:call\s+)?(?:lagao|karo|do)\s*(?:par\s*)?(\d{7,})$/i) ||
    s.match(/^(\d{7,})\s*(?:par\s*)?(?:call\s+)?(?:lagao|karo|do)$/i);

  if (callNumberMatch) {
    const number = callNumberMatch[1].replace(/\D/g, "");
    return {
      actionCategory: "CALL_NUMBER",
      action: {
        type: "CALL_NUMBER",
        target: number,
        speakText: number + " par call lagaya ja raha hai.",
      },
      needsClarification: false,
      confidence: 0.95,
    };
  }

  // 4d. CALL_CONTACT — "Rahul ko call karo", "Rahul ko phone karo"
  const callContactMatch =
    s.match(/^(?:call\s+|phone\s+|dial\s+)?(.+?)\s*(?:ko\s*)?(?:call\s+|phone\s+|dial\s+)?(?:karo|kar\s*do|lagao)$/i) ||
    s.match(/^(.+?)\s*(?:ko\s*)?(?:call\s+|phone\s+|dial\s+)?(?:karo|kar\s*do|lagao)$/i);

  if (callContactMatch) {
    const contactName = callContactMatch[1].trim();
    if (contactName && contactName.length > 1) {
      const res = resolveAppName(contactName, catalog);
      // We don't resolve against app catalog for contacts — just pass the name through
      return {
        actionCategory: "CALL_CONTACT",
        action: {
          type: "CALL_CONTACT",
          target: contactName,
          speakText: contactName + " ko call kar rahe hain.",
        },
        needsClarification: false,
        confidence: 0.9,
      };
    }
  }

  // 4e. SEARCH_CONTACT — "Rahul ka number", "search contact Rahul"
  const searchContactMatch =
    s.match(/^(?:search\s+contact|contact\s+search|find\s+contact)\s+(.+)$/i) ||
    s.match(/^(.+?)\s*(?:ka\s*)?(?:number|contact|phone)$/i);

  if (searchContactMatch) {
    const query = searchContactMatch[1].trim();
    if (query && query.length > 1) {
      return {
        actionCategory: "SEARCH_CONTACT",
        action: {
          type: "SEARCH_CONTACT",
          target: query,
          speakText: query + " ka contact search kiya ja raha hai.",
        },
        needsClarification: false,
        confidence: 0.9,
      };
    }
  }

  // 4f. YOUTUBE_SEARCH — "Comedy videos search karo", "youtube par search karo"
  const youtubeSearchMatch =
    s.match(/^(?:youtube\s+par\s*)?(?:search\s+|dhund\s+|khoj\s+)?(.+?)\s*(?:search\s+kar|search\s+karo|dhund\s+karo|khoj\s+karo)$/i) ||
    s.match(/^(?:search\s+|dhund\s+|khoj\s+)?(.+?)\s*(?:on\s+youtube|youtube\s+par)$/i) ||
    s.match(/^(?:youtube\s+search|yt\s+search)\s+(.+)$/i);

  if (youtubeSearchMatch) {
    const query = youtubeSearchMatch[1].trim();
    if (query && query.length > 1) {
      return {
        actionCategory: "SEARCH_IN_APP",
        action: {
          type: "SEARCH_IN_APP",
          target: "YouTube",
          payload: { query },
          speakText: "YouTube par " + query + " search kiya ja raha hai.",
        },
        needsClarification: false,
        confidence: 0.9,
      };
    }
  }

  // 4g. YOUTUBE_SEARCH_PLAY — "Comedy videos play karo", "play comedy on youtube"
  const youtubeSearchPlayMatch =
    s.match(/^(?:play\s+|chalao\s+)?(.+?)\s*(?:on\s+youtube|youtube\s+par|youtube\s+mein)$/i) ||
    s.match(/^(?:youtube\s+par\s*)?(?:play\s+|chalao\s+)?(.+?)\s*(?:video|videos)?\s*(?:play\s+kar|play\s+karo|chalao)$/i);

  if (youtubeSearchPlayMatch) {
    const query = youtubeSearchPlayMatch[1].trim();
    if (query && query.length > 1) {
      return {
        actionCategory: "PLAY_MEDIA",
        action: {
          type: "PLAY_MEDIA",
          target: "YouTube",
          payload: { query },
          speakText: "YouTube par " + query + " search aur play kiya ja raha hai.",
        },
        needsClarification: false,
        confidence: 0.9,
      };
    }
  }

  // 5. SCROLL / SWIPE
  const scrollMatch = s.match(
    /^(?:scroll|swipe|screen\s*scroll)\s*(up|down|left|right|neeche|upar)?$/i
  ) || s.match(/^(neeche|upar)\s*(?:scroll|jao)?$/i);

  if (scrollMatch) {
    const dirRaw = (scrollMatch[1] || "").toLowerCase();
    const direction: "up" | "down" | "left" | "right" =
      dirRaw === "up" || dirRaw === "upar"
        ? "up"
        : dirRaw === "left"
        ? "left"
        : dirRaw === "right"
        ? "right"
        : "down";

    return {
      actionCategory: "SCROLL",
      action: {
        type: "SCROLL",
        direction,
        speakText: `Screen ${direction} scroll kar di hai.`,
      },
      needsClarification: false,
      confidence: 1.0,
    };
  }

  // 6. READ_SCREEN / DUMP_SCREEN
  if (
    /^(?:read\s*screen|screen\s*padho|dump\s*screen|screen\s*par\s*kya\s*hai)$/i.test(
      s
    )
  ) {
    return {
      actionCategory: "READ_SCREEN",
      action: {
        type: "ARTEMIS_DUMP",
        speakText: "Screen read kar rahe hain.",
      },
      needsClarification: false,
      confidence: 1.0,
    };
  }

  // 7. CLOSE_NAMED_APP
  const closeAppMatch =
    s.match(/^(?:close|band\s*karo|band\s*kar\s*do)\s+(.+)$/i) ||
    s.match(/^(.+)\s+(?:close|band\s*karo|band\s*kar\s*do)$/i);

  if (closeAppMatch) {
    const appCandidate = closeAppMatch[1].trim();
    if (appCandidate && appCandidate !== "app" && appCandidate !== "current app") {
      const res = resolveAppName(appCandidate, catalog);
      if (res.action === "RESOLVED" && res.entry) {
        return {
          actionCategory: "CLOSE_NAMED_APP",
          action: {
            type: "CLOSE_NAMED_APP",
            target: res.entry.packageName,
            speakText: `${res.entry.label} band kar diya hai.`,
          },
          needsClarification: false,
          matchedAppName: res.entry.label,
          confidence: 0.95,
        };
      }
      if (res.action === "AMBIGUOUS") {
        return {
          actionCategory: "CLOSE_NAMED_APP",
          action: null,
          needsClarification: true,
          clarificationMessage: res.message,
          confidence: 0.5,
        };
      }
      if (res.action === "NOT_INSTALLED") {
        return {
          actionCategory: "CLOSE_NAMED_APP",
          action: null,
          needsClarification: false,
          clarificationMessage: res.message,
          confidence: 0,
        };
      }
    }
  }

  // 8. OPEN_APP (Explicit prefix or suffix verb)
  const openAppMatch =
    s.match(
      /^(?:open|launch|start|run|kholo|khol\s*do|chalao|chalu\s*karo)\s+(.+)$/i
    ) ||
    s.match(
      /^(.+)\s+(?:kholo|khol\s*do|chalao|chalu\s*karo|open|launch|start)$/i
    );

  if (openAppMatch) {
    const appCandidate = openAppMatch[1].trim();
    if (appCandidate) {
      const res = resolveAppName(appCandidate, catalog);
      if (res.action === "RESOLVED" && res.entry) {
        return {
          actionCategory: "OPEN_APP",
          action: {
            type: "LAUNCH_APP",
            target: res.entry.packageName,
            speakText: `${res.entry.label} khol diya hai.`,
          },
          needsClarification: false,
          matchedAppName: res.entry.label,
          confidence: 0.95,
        };
      }
      if (res.action === "AMBIGUOUS") {
        return {
          actionCategory: "OPEN_APP",
          action: null,
          needsClarification: true,
          clarificationMessage: res.message,
          confidence: 0.5,
        };
      }
      if (res.action === "NOT_INSTALLED") {
        return {
          actionCategory: "OPEN_APP",
          action: null,
          needsClarification: false,
          clarificationMessage: res.message,
          confidence: 0,
        };
      }
    }
  }

  // 9. Single-word App Launch (e.g. "YouTube", "यूट्यूब", "WhatsApp")
  const directRes = resolveAppName(raw, catalog);
  if (directRes.action === "RESOLVED" && directRes.entry) {
    return {
      actionCategory: "OPEN_APP",
      action: {
        type: "LAUNCH_APP",
        target: directRes.entry.packageName,
        speakText: `${directRes.entry.label} khol diya hai.`,
      },
      needsClarification: false,
      matchedAppName: directRes.entry.label,
      confidence: 0.9,
    };
  }
  if (directRes.action === "AMBIGUOUS") {
    return {
      actionCategory: "OPEN_APP",
      action: null,
      needsClarification: true,
      clarificationMessage: directRes.message,
      confidence: 0.5,
    };
  }

  // Fallback to cloud AI / complex workflow
  return {
    actionCategory: "UNKNOWN_ACTION",
    action: null,
    needsClarification: false,
    confidence: 0,
  };
}