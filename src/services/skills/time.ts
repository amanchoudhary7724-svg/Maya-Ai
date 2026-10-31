/**
 * Time skill: answers "kya time hai" / "what time is it" without AI.
 */
export const timeSkill = {
  id: "time",
  name: "Time",
  match(text: string): number | null {
    if (/(kya\s+(time|samay|waqt)|what\s+time|time\s+hai|samay\s+kya)/i.test(text)) {
      return 0.95;
    }
    return null;
  },
  async run(_text: string): Promise<string> {
    const now = new Date();
    return now.toLocaleTimeString("hi-IN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  },
};
