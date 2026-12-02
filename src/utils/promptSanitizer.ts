export interface PromptContextPayload {
  contactName?: string;
  recentMessages?: string[];
}

export function sanitizePromptContext(raw: unknown): string {
  const obj =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

  const cleanStr = (val: unknown, maxLen: number): string => {
    if (typeof val !== "string") return "";
    return val
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  };

  const contactName = cleanStr(obj.contactName, 80);
  const recentMessages = Array.isArray(obj.recentMessages)
    ? obj.recentMessages
        .map((m) => cleanStr(m, 200))
        .filter(Boolean)
        .slice(-5)
    : [];

  const payload: PromptContextPayload = {
    ...(contactName ? { contactName } : {}),
    ...(recentMessages.length > 0 ? { recentMessages } : {}),
  };

  return JSON.stringify(payload);
}