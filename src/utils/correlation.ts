/**
 * Diagnostic logging correlation ID tracker for Maya AI Assistant.
 */

export function generateCorrelationId(): string {
  return Math.random().toString(36).substring(2, 10);
}

export function logCorrelation(
  id: string,
  stage: string,
  details: Record<string, unknown>
): void {
  // Omit sensitive personal data (e.g. redact phone numbers or messages)
  const sanitized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (/phone|number|msg|message|text|contact/i.test(k) && typeof v === "string") {
      sanitized[k] = v.length > 4 ? v.slice(0, 2) + "***" + v.slice(-2) : "***";
    } else {
      sanitized[k] = v;
    }
  }
  console.log(`[MayaCorrelation ${id}] [${stage}]`, JSON.stringify(sanitized));
}
