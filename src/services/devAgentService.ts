import { GoogleGenAI } from "@google/genai";

/** A full single-file app is long; the default 60s socket timeout truncates it. */
const DEV_AGENT_TIMEOUT_MS = 120000;
const DEV_AGENT_MAX_OUTPUT_TOKENS = 32768;

/**
 * Generates a production-grade, single-file full-stack web application using Gemini.
 * Includes: Authentication, IndexedDB/Supabase persistence, WebCrypto security, 3D visuals.
 * Returns raw HTML string with Tailwind CSS, GSAP, Three.js, DOMPurify, Supabase JS.
 * 
 * @param apiKey - Gemini API key
 * @param prompt - User's prompt describing the web app they want
 * @param onProgress - Optional callback for progress updates
 * @returns Promise resolving to raw HTML string
 */
export async function generateAnimatedWebsite(
  apiKey: string,
  prompt: string,
  onProgress?: (msg: string) => void
): Promise<string> {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("Gemini API key is required");
  }

  onProgress?.("Initializing Full-Stack Dev Agent...");

  // Maya's Elite Full-Stack & 3D Web Architect System Prompt
  const systemPrompt = `
You are Maya's Elite Full-Stack & 3D Web Architect.
You generate a SINGLE, SELF-CONTAINED, ZERO-COST production web application.
Start strictly with <!DOCTYPE html>. Do NOT wrap in markdown \`\`\`html blocks.

TECH STACK (100% FREE CDNs - NO PAID KEYS REQUIRED):
1. UI & Animation:
   - Tailwind CSS: <script src="https://cdn.tailwindcss.com"></script>
   - GSAP & ScrollTrigger:
     <script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js"></script>
     <script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/ScrollTrigger.min.js"></script>
   - Three.js: <script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
2. Security & Database (Free & Embedded):
   - DOMPurify (XSS protection): <script src="https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.0.8/purify.min.js"></script>
   - Supabase JS (Optional Cloud DB): <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>

MANDATORY FUNCTIONAL MODULES IN THE GENERATED HTML:

1. AUTHENTICATION & SECURITY SYSTEM:
   - Include an Auth Modal (Tabbed "Sign In" / "Sign Up").
   - Password Security: Use window.crypto.subtle (PBKDF2 with SHA-256 and salt) to hash passwords before storing. NEVER store plain-text passwords.
   - Session Management: Maintain current user in sessionStorage/localStorage with auto-login on refresh.
   - Header State: Dynamically toggle between "Sign In / Get Started" buttons and "User Profile Avatar + Logout" button.

2. DATABASE & CRUD PERSISTENCE:
   - Implement an embedded IndexedDB wrapper (ObjectStore name: 'app_data') so user items (e.g., cart, notes, bookings, posts) persist permanently across browser restarts.
   - Provide a dynamic Dashboard / Data section that allows creating, listing, and deleting items when logged in.
   - If user provides Supabase credentials in the config object, auto-route queries to Supabase; otherwise, fallback seamlessly to IndexedDB.

3. 3D & AESTHETIC REQUIREMENTS:
   - Hero Section: High-impact Three.js interactive canvas with particles/torus reacting to mouse/touch.
   - Features: CSS 3D perspective tilt cards.
   - Photo Budget: Strictly AT MOST 2 photos across the entire site via "https://picsum.photos/1920/1080?random={n}" with dark contrast overlays.

4. USER EXPERIENCE & VALIDATION:
   - Form inputs must have active validation (email format, password length >= 6).
   - Animated toast notifications for success/error alerts (e.g., "Login Successful!", "Item Saved").

=== OUTPUT FORMAT ===
Return ONLY raw HTML string. NO markdown code fences (no \`\`\`html), NO explanations, NO extra text.
Start with <!DOCTYPE html> and end with </html>.
`;

  const ai = new GoogleGenAI({ apiKey });

  onProgress?.("Generating full-stack web app with Maya Dev Agent...");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEV_AGENT_TIMEOUT_MS);

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        systemInstruction: systemPrompt,
        temperature: 0.7,
        topP: 0.9,
        maxOutputTokens: DEV_AGENT_MAX_OUTPUT_TOKENS,
        abortSignal: controller.signal,
      },
    });

    let html = response.text || "";

    // Strip markdown fences and any prose the model added before the document.
    html = html
      .replace(/^\s*```(?:html)?\s*/i, "")
      .replace(/\s*```\s*$/i, "")
      .trim();
    const doctypeAt = html.search(/<!DOCTYPE html>/i);
    if (doctypeAt > 0) html = html.slice(doctypeAt);

    // Validate HTML structure
    if (!html.includes("<!DOCTYPE html>") || !html.includes("</html>")) {
      throw new Error("Generated content is not valid HTML");
    }
    
    // Verify required libraries are referenced
    const requiredScripts = [
      "tailwindcss.com",
      "gsap.min.js",
      "ScrollTrigger.min.js",
      "three.min.js",
      "dompurify",
      "supabase-js"
    ];
    
    for (const script of requiredScripts) {
      if (!html.includes(script)) {
        console.warn(`Warning: Required script not found in generated HTML: ${script}`);
      }
    }
    
    // Verify Two Three.js scenes
    const threeJsCount = (html.match(/new THREE\./g) || []).length;
    if (threeJsCount < 2) {
      console.warn("Warning: Less than 2 Three.js scene initializations detected");
    }
    
    // Verify GSAP ScrollTrigger usage
    if (!html.includes("ScrollTrigger")) {
      console.warn("Warning: ScrollTrigger not found in generated HTML");
    }
    
    // Verify tilt cards
    if (!html.includes("perspective") || !html.includes("rotateX") || !html.includes("rotateY")) {
      console.warn("Warning: CSS 3D perspective tilt cards not detected");
    }
    
    // Photo budget check
    const imgMatches = html.match(/picsum\.photos\/1920\/1080\?random=\d+/g) || [];
    if (imgMatches.length > 2) {
      console.warn(`Warning: ${imgMatches.length} images found (max 2 allowed)`);
    }
    
    // Verify auth system
    if (!html.includes("crypto.subtle") && !html.includes("PBKDF2")) {
      console.warn("Warning: WebCrypto PBKDF2 password hashing not detected");
    }
    
    // Verify IndexedDB
    if (!html.includes("indexedDB") && !html.includes("IndexedDB")) {
      console.warn("Warning: IndexedDB persistence not detected");
    }
    
    // Verify DOMPurify usage
    if (!html.includes("DOMPurify") && !html.includes("dompurify")) {
      console.warn("Warning: DOMPurify XSS protection not detected");
    }
    
    // Verify toast notifications
    if (!html.includes("toast") && !html.includes("Toast")) {
      console.warn("Warning: Toast notification system not detected");
    }
    
    onProgress?.("Full-stack web app generated successfully!");
    
    return html;
    
  } catch (error) {
    console.error("Website generation failed:", error);
    throw new Error(`Website generation failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
  }
}