import { getMoodSummaryForPrompt } from "./moodService";

export type MemoryCategory = "personal" | "preferences" | "work" | "device" | "family" | "routine" | "notes";

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  fact: string;
  createdAt: number;
  source: "user_command" | "auto_extracted" | "default" | "manual";
}

const STORAGE_KEY = "maya_long_term_memories";

const DEFAULT_MEMORIES: MemoryItem[] = [
  {
    id: "mem-routine-1",
    category: "routine",
    fact: "Sir ka daily routine: Subah 6:00 AM uthna, 7:00 AM workout, 8:30 AM nashta, 9:30 AM focus work/office, 1:30 PM lunch, 5:30 PM shaam ki chai/walk, 8:30 PM dinner aur raat 10:30 PM sleep.",
    createdAt: 1700000000000,
    source: "default"
  },
  {
    id: "mem-device-1",
    category: "device",
    fact: "Sir ke paas OnePlus Nord CE 5 5G smartphone hai.",
    createdAt: 1700000000100,
    source: "default"
  },
  {
    id: "mem-persona-1",
    category: "personal",
    fact: "Mera naam permanently Maya hai aur main Sir ki loyal, samjhdar aur witty AI Phone Assistant hoon.",
    createdAt: 1700000001000,
    source: "default"
  },
  {
    id: "mem-respect-1",
    category: "personal",
    fact: "Mujhe hamesha apne creator ko respect ke saath strictly 'Sir' keh kar address karna hai.",
    createdAt: 1700000002000,
    source: "default"
  },
  {
    id: "mem-work-1",
    category: "work",
    fact: "Sir ke office boss ka naam Rahul Verma hai.",
    createdAt: 1700000003000,
    source: "default"
  },
  {
    id: "mem-family-1",
    category: "family",
    fact: "Sir ki mummy ka contact number phone dialer mein priority contacts me saved hai.",
    createdAt: 1700000004000,
    source: "default"
  }
];

// Parsed-once cache; localStorage is the source of truth, every writer
// updates this alongside it so readers never re-parse per call.
let memoriesCache: MemoryItem[] | null = null;

function persistMemories(items: MemoryItem[]): MemoryItem[] {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  memoriesCache = items;
  return items;
}

export function getMemories(): MemoryItem[] {
  if (memoriesCache && memoriesCache.length > 0) return memoriesCache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoriesCache = DEFAULT_MEMORIES;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_MEMORIES));
      return memoriesCache;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      memoriesCache = DEFAULT_MEMORIES;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_MEMORIES));
      return memoriesCache;
    }
    memoriesCache = parsed;
    return memoriesCache;
  } catch (e) {
    console.error("Failed to load memories from localStorage", e);
    return DEFAULT_MEMORIES;
  }
}

export function saveMemory(
  fact: string,
  category: MemoryCategory = "notes",
  source: MemoryItem["source"] = "user_command"
): MemoryItem {
  const cleanFact = fact.trim();
  if (!cleanFact) throw new Error("Memory fact cannot be empty");

  const current = getMemories();
  
  // Check if identical or very close fact already exists to prevent duplicate spam
  const existing = current.find(
    (m) => m.fact.toLowerCase() === cleanFact.toLowerCase()
  );
  if (existing) {
    return existing;
  }

  const newItem: MemoryItem = {
    id: `mem-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    category,
    fact: cleanFact,
    createdAt: Date.now(),
    source
  };

  const updated = persistMemories([newItem, ...current]);
  window.dispatchEvent(new CustomEvent("maya-memory-updated", { detail: newItem }));
  return newItem;
}

export function deleteMemory(id: string): boolean {
  const current = getMemories();
  const filtered = current.filter((m) => m.id !== id);
  if (filtered.length !== current.length) {
    persistMemories(filtered);
    window.dispatchEvent(new CustomEvent("maya-memory-updated"));
    return true;
  }
  return false;
}

export function updateMemory(id: string, updatedFact: string): boolean {
  const current = getMemories();
  const index = current.findIndex((m) => m.id === id);
  if (index >= 0) {
    current[index].fact = updatedFact.trim();
    persistMemories([...current]);
    window.dispatchEvent(new CustomEvent("maya-memory-updated"));
    return true;
  }
  return false;
}

export function clearAllMemories(resetDefaults: boolean = true): void {
  if (resetDefaults) {
    persistMemories([...DEFAULT_MEMORIES]);
  } else {
    persistMemories([]);
  }
  window.dispatchEvent(new CustomEvent("maya-memory-updated"));
}

export function searchMemories(query: string): MemoryItem[] {
  const q = query.toLowerCase().trim();
  if (!q) return getMemories();
  return getMemories().filter(
    (m) => m.fact.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)
  );
}

/** Hard-coded fallback routine (replaces deleted routineService). */
function getDailyRoutine(): Array<{ time: string; title: string; description: string }> {
  return [
    { time: "06:00", title: "Wake Up", description: "Subah uthna" },
    { time: "07:00", title: "Workout", description: "Exercise / yoga" },
    { time: "08:30", title: "Breakfast", description: "Nashta" },
    { time: "09:30", title: "Focus Work", description: "Office / deep work" },
    { time: "13:30", title: "Lunch", description: "Dopahar ka khana" },
    { time: "17:30", title: "Evening Tea / Walk", description: "Shaam ki chai / walk" },
    { time: "20:30", title: "Dinner", description: "Raat ka khana" },
    { time: "22:30", title: "Sleep", description: "Sona" },
  ];
}

function getCurrentRoutineSlot(): { current: { time: string; title: string } | null; next: { time: string; title: string } | null } {
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const slots = getDailyRoutine();
  let current: { time: string; title: string } | null = null;
  let next: { time: string; title: string } | null = null;
  for (let i = 0; i < slots.length; i++) {
    const [h, m] = slots[i].time.split(":").map(Number);
    const slotMinutes = h * 60 + m;
    if (slotMinutes <= minutes) {
      current = { time: slots[i].time, title: slots[i].title };
    } else if (!next) {
      next = { time: slots[i].time, title: slots[i].title };
    }
  }
  return { current, next };
}

/**
 * Returns formatted memory bank markdown block to be injected into Gemini's system instructions.
 */
export function getFormattedMemoriesForPrompt(): string {
  const memories = getMemories();
  const routineSlots = getDailyRoutine();
  const { current, next } = getCurrentRoutineSlot();
  const now = new Date();
  const timeFormatted = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const memoryLines = memories.map((m, idx) => `${idx + 1}. [${m.category.toUpperCase()}]: ${m.fact}`);
  const routineLines = routineSlots.map((s) => `- ${s.time}: ${s.title} (${s.description})`);

  return `
=== MAYA'S PERMANENT LONG-TERM MEMORY BANK (SAB KUCH YAAD RAKHNA HAI) ===
You have a permanent, infallible long-term memory module. The following facts, user preferences, personal details, device records, and daily routine have been saved about Sir and his life.
You must treat this as your personal biological memory:
1. You ALWAYS remember all of these facts and Sir's daily routine effortlessly across any conversation.
2. If Sir asks questions like "Mera daily routine kya hai?", "Mera schedule kya hai?", "Abhi mera kya time hai?", "Mera birthday kab hai?", "Mera favorite kya hai?", "Mera phone kaunsa hai?", "Mere boss ka naam kya hai?", "Tumhe mere baare mein kya yaad hai?", or "Sab yaad hai na?", you must immediately recall and answer accurately using this list!
3. Never claim that you cannot remember, or that you forget when a chat resets, or that you are an AI without memory. You have persistent memory!

=== SIR KA PERMANENT DAILY ROUTINE (CURRENT TIME: ${timeFormatted}) ===
Currently active schedule right now: ${current ? `"${current.title}" (${current.time})` : "General Routine"}
Upcoming next schedule: ${next ? `"${next.title}" (${next.time})` : "None"}

Full 24-Hour Daily Schedule:
${routineLines.join("\n")}

Stored Permanent Facts:
${memoryLines.join("\n")}

${getMoodSummaryForPrompt()}
========================================================================`;
}

/**
 * Automatically inspects user sentences to extract personal facts, preferences, daily routine, or explicit commands to remember.
 */
export function detectAndSaveMemories(userText: string): { saved: boolean; facts: string[] } {
  const text = userText.trim();
  if (!text || text.length < 5) return { saved: false, facts: [] };

  const savedFacts: string[] = [];

  // Pattern 0: Daily routine statements (e.g., "Mera daily routine ye hai...", "Mera daily routine yaad rakhna...")
  const routineMatch = text.match(
    /(?:mera|meri|my)?\s*(?:daily\s+routine|dely\s+roteen|daily\s+roteen|routine|schedule)\s*(?:yaad\s+rakhna|yaad\s+rakho|note\s+kar\s+lo|save\s+karo|ye\s+hai|hai)?\s*[:]?\s*(.+)/i
  );
  if (routineMatch && routineMatch[1] && routineMatch[1].length > 4 && !text.toLowerCase().includes("kya hai") && !text.toLowerCase().includes("batao")) {
    const routineDetails = routineMatch[1].trim().replace(/[.!?]+$/, "");
    const fact = `Sir ka daily routine schedule: ${routineDetails}`;
    const item = saveMemory(fact, "routine", "user_command");
    savedFacts.push(item.fact);
  }

  // Pattern 1: Explicit "yaad rakhna ki / yaad rakho / remember that / note down"
  const explicitMatch = text.match(
    /(?:yaad\s+rakhna|yaad\s+rakho|yaad\s+rakh|remember\s+that|remember|note\s+down|note\s+kar\s+lo|memory\s+mein\s+save\s+karo|memory\s+me\s+save\s+karo|save\s+in\s+memory)\s*(?:ki|that|:)?\s*(.+)/i
  );
  if (explicitMatch && explicitMatch[1]) {
    const rawFact = explicitMatch[1].trim().replace(/[.!?]+$/, "");
    if (rawFact.length >= 3) {
      const isRoutineRelated = /routine|roteen|schedule|subah|shaam|dopahar|lunch|dinner|wake up|sleep/i.test(rawFact);
      const cat = isRoutineRelated ? "routine" : "notes";
      const item = saveMemory(`Sir ne note karwaya: "${rawFact}"`, cat, "user_command");
      savedFacts.push(item.fact);
    }
  }

  // Pattern 2: "Mera favorite [thing] [val] hai"
  const favMatch = text.match(
    /(?:mera|meri|my)\s+(?:favourite|favorite|fav)\s+([a-zA-Z0-9\s]+?)\s+(?:hai|is)\s*(.+)/i
  );
  if (favMatch && favMatch[1] && favMatch[2]) {
    const categoryName = favMatch[1].trim();
    const val = favMatch[2].trim().replace(/[.!?]+$/, "");
    const fact = `Sir ka favorite ${categoryName}: ${val}.`;
    const item = saveMemory(fact, "preferences", "auto_extracted");
    savedFacts.push(item.fact);
  }

  // Pattern 3: "Mujhe [thing] pasand hai"
  const likeMatch = text.match(
    /(?:mujhe|i\s+like|i\s+love)\s+([a-zA-Z0-9\s]+?)\s+(?:bahut\s+pasand\s+hai|pasand\s+hai|accha\s+lagta\s+hai)/i
  );
  if (likeMatch && likeMatch[1]) {
    const val = likeMatch[1].trim();
    if (!text.toLowerCase().includes("nahi pasand") && val.length > 2) {
      const fact = `Sir ko ${val} pasand hai.`;
      const item = saveMemory(fact, "preferences", "auto_extracted");
      savedFacts.push(item.fact);
    }
  }

  // Pattern 4: Birthday: "Mera birthday [date] ko hai"
  const bdayMatch = text.match(
    /(?:mera|meri|my)\s+(?:birthday|janamdin)\s*(?:hai|is|on)?\s*(?:ko)?\s*(.+)/i
  );
  if (bdayMatch && bdayMatch[1]) {
    const dateVal = bdayMatch[1].trim().replace(/[.!?]+$/, "");
    const fact = `Sir ka birthday: ${dateVal}.`;
    const item = saveMemory(fact, "personal", "auto_extracted");
    savedFacts.push(item.fact);
  }

  // Pattern 5: "Mera naam [name] hai"
  const nameMatch = text.match(
    /(?:mera\s+naam|my\s+name\s+is)\s+([a-zA-Z0-9\s]+?)(?:\s+hai|[.!?]|$)/i
  );
  if (nameMatch && nameMatch[1]) {
    const nameVal = nameMatch[1].trim();
    if (nameVal.toLowerCase() !== "sourabh") {
      const fact = `User/Sir ka naam: ${nameVal}.`;
      const item = saveMemory(fact, "personal", "auto_extracted");
      savedFacts.push(item.fact);
    }
  }

  return {
    saved: savedFacts.length > 0,
    facts: savedFacts
  };
}

/**
 * Returns a spoken overview of everything Maya remembers about Sir.
 */
export function getMemorySummaryVoiceText(): string {
  const memories = getMemories();
  if (memories.length === 0) {
    return "Sir, meri memory abhi fresh hai. Aap mujhe jo bhi batayenge, jaise aapka birthday, favorite cheezein, ya koi zaroori note, main sab hamesha ke liye yaad rakhungi!";
  }

  const sample = memories.slice(0, 4).map((m) => m.fact).join(". ");
  return `Sir, mujhe aapke baare mein sab kuch yaad hai! Mere memory bank mein total ${memories.length} baatein saved hain. Jaise ki: ${sample}. Main aapki koi bhi baat kabhi nahi bhoolti!`;
}
