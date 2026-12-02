/**
 * AppResolver — dynamic installed-application discovery and name resolution.
 *
 * The resolved installed-application catalog is the source of truth. Gemini or
 * any other AI model must never invent package names.
 *
 * Resolution flow:
 *   1. Discover installed launchable apps via PackageManager (native side).
 *   2. Build a catalog of { label, packageName, aliases[] } from ACTUAL installed data.
 *   3. Match user-spoken name case-insensitively against label + aliases.
 *   4. Detect ambiguity (multiple matches) → ask user instead of guessing.
 *   5. Never fall back to Dialer/Phone when recognition fails.
 *
 * Hindi/Hinglish aliases cover common pronunciations:
 *   YouTube → youtube, यूट्यूब, यू ट्यूब, ट्यूब
 *   WhatsApp → whatsapp, व्हाट्सएप, व्हाट्सअप
 *   Chrome → chrome, क्रोम
 *   Instagram → instagram, इंस्टाग्राम
 *   Phone/Dialer → phone, डायलर, फोन, कॉल
 *   Settings → settings, सेटिंग्ज़, सेटिंग्स
 */

export interface AppCatalogEntry {
  label: string;          // User-visible app label (e.g. "YouTube")
  packageName: string;    // Actual Android package (e.g. "com.google.android.youtube")
  aliases: string[];      // Hindi/Hinglish/English alternate names
  matchScore: number;     // 0-100 confidence of last match
}

export type ResolveAction =
  | "RESOLVED"
  | "AMBIGUOUS"
  | "NOT_FOUND"
  | "NOT_INSTALLED";

export interface ResolveResult {
  success: boolean;
  entry: AppCatalogEntry | null;
  matches: AppCatalogEntry[];   // All candidate matches (for ambiguity)
  message: string;              // Human-readable result in Hinglish
  action: ResolveAction;
}

/**
 * Common app aliases mapped by package name, short key, and label name.
 * Supports English, Hindi, and Hinglish pronunciations.
 *
 * These aliases are used ONLY for matching against the user's spoken name.
 * The actual package name always comes from the installed catalog (PackageManager),
 * never from this table alone.
 */
const COMMON_APP_ALIASES: Record<string, string[]> = {
  // YouTube
  "com.google.android.youtube": ["youtube", "yt", "यूट्यूब", "यू ट्यूब", "ट्यूब", "ट्यूब पर"],
  "youtube": ["youtube", "yt", "यूट्यूब", "यू ट्यूब", "ट्यूब", "ट्यूब पर"],

  // WhatsApp
  "com.whatsapp": ["whatsapp", "wa", "व्हाट्सएप", "व्हाट्सअप", "व्हाट्सएप पर"],
  "com.whatsapp.w4b": ["whatsapp business", "wa business", "व्हाट्सएप बिजनेस"],
  "whatsapp": ["whatsapp", "wa", "व्हाट्सएप", "व्हाट्सअप", "व्हाट्सएप पर"],

  // Chrome
  "com.android.chrome": ["chrome", "google chrome", "गूगल क्रोम", "क्रोम", "ब्राउज़र"],
  "chrome": ["chrome", "google chrome", "गूगल क्रोम", "क्रोम", "ब्राउज़र"],

  // Instagram
  "com.instagram.android": ["instagram", "insta", "इंस्टाग्राम", "इंस्टा"],
  "instagram": ["instagram", "insta", "इंस्टाग्राम", "इंस्टा"],

  // Settings
  "com.android.settings": ["settings", "setting", "सेटिंग्ज़", "सेटिंग्स", "सेटिंग"],
  "settings": ["settings", "setting", "सेटिंग्ज़", "सेटिंग्स", "सेटिंग"],

  // Phone / Dialer
  "com.google.android.dialer": ["phone", "dialer", "डायलर", "फोन", "कॉल", "डायल"],
  "phone": ["phone", "dialer", "डायलर", "फोन", "कॉल", "डायल"],
  "com.samsung.android.dialer": ["phone", "dialer", "सैमसंग फोन", "सैमसंग डायलर", "सैमसंग कॉल"],
  "com.oneplus.dialer": ["phone", "dialer", "वनप्लस फोन", "वनप्लस डायलर"],
  "com.miui.dialer": ["phone", "dialer", "मी फोन", "मी डायलर", "शाओमी फोन"],
  "com.android.incallui": ["phone", "dialer", "इनकॉल यूआई", "कॉल स्क्रीन"],
  "com.android.phone": ["phone", "dialer", "एंड्रॉइड फोन", "सिस्टम डायलर"],
  "com.oppo.dialer": ["phone", "dialer", "ओप्पो फोन", "ओप्पो डायलर"],
  "com.realme.dialer": ["phone", "dialer", "रियलमी फोन", "रियलमी डायलर"],
  "com.vivo.dialer": ["phone", "dialer", "विवो फोन", "विवो डायलर"],

  // Google Maps
  "com.google.android.apps.maps": ["maps", "google maps", "मैप्स", "नेविगेशन"],
  "maps": ["maps", "google maps", "मैप्स", "नेविगेशन"],

  // Gmail / Email
  "com.google.android.gm": ["gmail", "email", "जीमेल", "ईमेल"],
  "gmail": ["gmail", "email", "जीमेल", "ईमेल"],

  // Facebook
  "com.facebook.katana": ["facebook", "fb", "फेसबुक"],
  "facebook": ["facebook", "fb", "फेसबुक"],

  // Telegram
  "org.telegram.messenger": ["telegram", "टेलीग्राम"],
  "telegram": ["telegram", "टेलीग्राम"],

  // Spotify
  "com.spotify.music": ["spotify", "स्पॉटिफाई"],
  "spotify": ["spotify", "स्पॉटिफाई"],

  // Netflix
  "com.netflix.mediaclient": ["netflix", "नेटफ्लिक्स"],
  "netflix": ["netflix", "नेटफ्लिक्स"],

  // Truecaller
  "com.truecaller": ["truecaller", "ट्रूकॉलर"],
  "truecaller": ["truecaller", "ट्रूकॉलर"],

  // PhonePe
  "com.phonepe.app": ["phonepe", "फोनपे"],
  "phonepe": ["phonepe", "फोनपे"],

  // Paytm
  "net.one97.paytm": ["paytm", "पेटीएम"],
  "paytm": ["paytm", "पेटीएम"],

  // Amazon
  "com.amazon.mShop.android.shopping": ["amazon", "अमेज़न", "अमेजॉन"],
  "amazon": ["amazon", "अमेज़न", "अमेजॉन"],

  // Flipkart
  "com.flipkart.android": ["flipkart", "फ्लिपकार्ट"],
  "flipkart": ["flipkart", "फ्लिपकार्ट"],

  // Snapchat
  "com.snapchat.android": ["snapchat", "स्नैपचैट"],
  "snapchat": ["snapchat", "स्नैपचैट"],

  // Twitter / X
  "com.twitter.android": ["twitter", "x", "एक्स", "ट्विटर"],
  "twitter": ["twitter", "x", "एक्स", "ट्विटर"],
};

/**
 * Normalize a spoken/app name for matching:
 * - Lowercase
 * - Remove common command words (kholo, khol, open, launch, chalao, band karo, etc.)
 * - Trim whitespace
 * - Normalize speech-recognition variations (e.g. "You Tube" → "youtube")
 */
export function normalizeName(raw: string): string {
  let name = raw.trim().toLowerCase();

  // Normalize common speech-recognition variations
  name = name.replace(/\byou\s*tube\b/g, "youtube");
  name = name.replace(/\bwts?app\b/g, "whatsapp");
  name = name.replace(/\bgtalk\b/g, "gtalk");
  name = name.replace(/\bplay\s*store\b/g, "play store");

  // Remove command verbs and particles in English/Hindi/Hinglish
  const stopWords = [
    "open", "launch", "start", "run", "chala", "chalao", "chalu", "khol", "kholna",
    "kholo", "khol do", "band", "karo", "close", "exit", "quit", "stop", "wapas",
    "apas", "home", "ghar", "घर", "मुख्य", "स्क्रीन", "current", "this", "is",
    "app", "application", "mera", "mera app", "current app", "is application",
    "se", "bahar", "aao", "come", "back", "return", "maya", "माया", "पर", "पे",
    "को", "का", "की", "ने", "से", "बाहर", "आओ", "please", "kripaya",
    "lagao", "laga", "dikh", "dikhayi", "dikhao", "search", "karo", "kar",
  ];

  for (const sw of stopWords) {
    const regex = new RegExp(`\\b${sw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
    name = name.replace(regex, " ");
  }

  // Collapse multiple spaces and trim
  name = name.replace(/\s+/g, " ").trim();
  return name;
}

/**
 * Compute Levenshtein distance between two strings for fuzzy matching.
 */
function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = [];
  for (let i = 0; i <= m; i++) dp[i] = [i];
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,      // deletion
          dp[i][j - 1] + 1,      // insertion
          dp[i - 1][j - 1] + 1   // substitution
        );
      }
    }
  }
  return dp[m][n];
}

/**
 * Compute fuzzy similarity score (0-100) based on Levenshtein distance.
 * Returns 100 for identical strings, lower for more distant strings.
 */
function fuzzyScore(userName: string, candidate: string): number {
  if (!userName || !candidate) return 0;
  const maxLen = Math.max(userName.length, candidate.length);
  if (maxLen === 0) return 100;
  const dist = levenshteinDistance(userName, candidate);
  return Math.round((1 - dist / maxLen) * 100);
}

/**
 * Compute a match score between a normalized user name and a catalog entry.
 * Exact matches receive 100 points; fuzzy matches are scored by similarity.
 * Loose substring matches are heavily constrained to prevent unrelated apps
 * from overriding exact matches.
 */
export function scoreMatch(userName: string, entry: AppCatalogEntry): number {
  const u = userName;
  if (!u) return 0;

  const label = entry.label.toLowerCase();
  const pkg = entry.packageName.toLowerCase();
  const allAliases = [label, ...entry.aliases.map((a) => a.toLowerCase())];

  let best = 0;

  for (const alias of allAliases) {
    // Exact match against full label or alias
    if (u === alias) return 100;

    // Exact match against word boundaries in multi-word alias/label
    const wordBoundaryRegex = new RegExp(`\\b${u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (wordBoundaryRegex.test(alias)) {
      best = Math.max(best, 95);
    }

    // Token equality
    const uTokens = u.split(/\s+/).filter(Boolean);
    const aTokens = alias.split(/\s+/).filter(Boolean);
    if (uTokens.length > 0 && aTokens.length > 0) {
      const exactTokenMatches = uTokens.filter((ut) => aTokens.includes(ut)).length;
      if (exactTokenMatches === uTokens.length && uTokens.length === aTokens.length) {
        return 100;
      }
      if (exactTokenMatches > 0) {
        const ratio = exactTokenMatches / Math.max(uTokens.length, aTokens.length);
        best = Math.max(best, Math.round(85 * ratio));
      }
    }

    // Fuzzy match: similarity between user name and alias/label
    const fz = fuzzyScore(u, alias);
    if (fz >= 80) {
      best = Math.max(best, fz);
    }
  }

  // Package name match (e.g. user typed raw package suffix)
  if (pkg === u || pkg.endsWith("." + u)) {
    best = Math.max(best, 90);
  }

  return best;
}

/**
 * Resolve a user-spoken app name against the installed catalog.
 * Returns RESOLVED (one confident match), AMBIGUOUS (multiple close matches),
 * NOT_FOUND (no match at all), or NOT_INSTALLED (name matched but not installed).
 */
export function resolveAppName(
  userName: string,
  catalog: AppCatalogEntry[]
): ResolveResult {
  const normalized = normalizeName(userName);
  if (!normalized) {
    return {
      success: false,
      entry: null,
      matches: [],
      message: "App ka naam samajh nahi aaya. Kripaya dobara bolen.",
      action: "NOT_FOUND",
    };
  }

  // Score all entries
  const scored = catalog.map((e) => {
    const score = scoreMatch(normalized, e);
    return { ...e, matchScore: score };
  });

  // Filter to confident matches (score >= 60)
  const confident = scored.filter((e) => e.matchScore >= 60);

  // Sort by score descending
  confident.sort((a, b) => b.matchScore - a.matchScore);

  const topMatches = confident.slice(0, 3);

  if (topMatches.length === 0) {
    return {
      success: false,
      entry: null,
      matches: [],
      message: `"${userName}" installed nahi hai. Kripaya koi aur app ka naam bolen.`,
      action: "NOT_INSTALLED",
    };
  }

  const best = topMatches[0];

  // Ambiguity check: top two matches are both high scoring (>=80) and within 10 points
  if (
    topMatches.length >= 2 &&
    topMatches[1].matchScore >= 80 &&
    topMatches[1].matchScore >= best.matchScore - 10 &&
    topMatches[1].packageName !== best.packageName
  ) {
    return {
      success: false,
      entry: null,
      matches: topMatches,
      message: `Aapko "${userName}" mein se kaunsa kholna hai? ${topMatches.map((m) => m.label).join(" ya ")}?`,
      action: "AMBIGUOUS",
    };
  }

  return {
    success: true,
    entry: best,
    matches: [best],
    message: `Resolved: ${best.label} (${best.packageName})`,
    action: "RESOLVED",
  };
}

/**
 * Build a catalog entry from a resolved package name and label.
 *
 * The packageName and label MUST come from the actual installed app data
 * (PackageManager). Aliases are looked up from COMMON_APP_ALIASES as hints
 * but are never used as the sole source of the package name.
 */
export function makeEntry(
  label: string,
  packageName: string,
  extraAliases: string[] = []
): AppCatalogEntry {
  const fullPkg = packageName.toLowerCase();
  const shortPkg = fullPkg.split(".").pop() || fullPkg;
  const labelKey = label.toLowerCase();

  const pkgAliases = COMMON_APP_ALIASES[fullPkg] || [];
  const shortAliases = COMMON_APP_ALIASES[shortPkg] || [];
  const labelAliases = COMMON_APP_ALIASES[labelKey] || [];

  const allAliases = [...new Set([...pkgAliases, ...shortAliases, ...labelAliases, ...extraAliases])];
  return { label, packageName, aliases: allAliases, matchScore: 0 };
}

/**
 * Build a full catalog from raw installed app data (label + packageName pairs).
 * This is the single source of truth — package names come from PackageManager,
 * never hardcoded.
 */
export function buildCatalog(
  apps: Array<{ label: string; packageName: string }>
): AppCatalogEntry[] {
  return apps.map((a) => makeEntry(a.label, a.packageName));
}

/**
 * Extract common app keywords from a spoken name to suggest aliases.
 */
export function getAliasesFor(label: string): string[] {
  const key = label.toLowerCase();
  return COMMON_APP_ALIASES[key] || [];
}