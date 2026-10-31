/**
 * Skill registry: small, named capabilities Maya can handle herself without
 * an AI round-trip. A skill matches user text and returns a spoken reply.
 */
export interface Skill {
  id: string;
  name: string;
  /** Confidence 0-1, or null when this skill does not apply. */
  match(text: string): number | null;
  run(text: string): Promise<string>;
}

const skills = new Map<string, Skill>();

export function register(skill: Skill): void {
  skills.set(skill.id, skill);
}

export function getSkills(): Skill[] {
  return [...skills.values()];
}

/** Best matching skill, or null. */
export function matchSkill(text: string): Skill | null {
  let best: Skill | null = null;
  let bestConf = 0;
  for (const s of skills.values()) {
    const c = s.match(text);
    if (c != null && c > bestConf) {
      bestConf = c;
      best = s;
    }
  }
  return bestConf > 0 ? best : null;
}

/** Runs the best matching skill, or null when none matches. */
export async function runSkill(text: string): Promise<string | null> {
  const s = matchSkill(text);
  if (!s) return null;
  return s.run(text);
}
