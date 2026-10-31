import { readStored, writeStored, DELAY_TASKS_STORAGE } from "../../utils/storage";

/**
 * Reminder skill: saves a delay task ("remind me to X at 19:00") so the
 * Memory Bank / Delay Task UI fires it later. No AI needed.
 */
const TIME_RE = /(?:at|pe|baje)\s*(\d{1,2})(:(\d{2}))?\s*(am|pm)?/i;

export const reminderSkill = {
  id: "reminder",
  name: "Reminder",
  match(text: string): number | null {
    if (
      /(remind|yaad\s+rakhna|yaad\s+rakho|reminder|alarm|lada\s+do)/i.test(text)
    ) {
      return 0.8;
    }
    return null;
  },
  async run(text: string): Promise<string> {
    const m = text.match(TIME_RE);
    const time = m ? `${m[1].padStart(2, "0")}:${(m[3] || "00").padStart(2, "0")}` : "";
    let taskText = text
      .replace(/(remind|yaad\s+rakhna|yaad\s+rakho|reminder|alarm|lada\s+do)/gi, "")
      .replace(TIME_RE, "")
      .replace(/at|pe|baje/gi, "")
      .trim();

    if (!taskText) taskText = "reminder";

    const raw = readStored(DELAY_TASKS_STORAGE) || "[]";
    let tasks: Array<{ id: string; text: string; time: string }> = [];
    try {
      tasks = JSON.parse(raw);
      if (!Array.isArray(tasks)) tasks = [];
    } catch {
      tasks = [];
    }

    tasks.push({
      id: Date.now().toString(),
      text: taskText,
      time,
    });
    writeStored(DELAY_TASKS_STORAGE, JSON.stringify(tasks));

    return time
      ? `Thaak diya: "${taskText}" pe ${time}.`
      : `Yaad rakh liya: "${taskText}". Kab yaad karwana hai, batao (udaharan: 19:00).`;
  },
};
