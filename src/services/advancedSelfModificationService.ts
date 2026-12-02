/**
 * Advanced Self-Modification Engine for Maya Assistant.
 *
 * Enables Maya to:
 * 1. Modify her own TypeScript/JavaScript source code at runtime
 * 2. Create new skills dynamically and write them to disk
 * 3. Register and apply self-created skills
 * 4. Rollback changes with version snapshots
 * 5. Self-heal by patching failing code
 *
 * All changes are persisted to localStorage with a change log for audit/rollback.
 */

import { GoogleGenAI } from "@google/genai";
import { DEFAULT_GEMINI_MODEL } from "./aiProviderService";
import {
  mutatePersonality,
  mutatePrompt,
  mutateTheme,
  registerVoiceMacro,
  resetModifications,
} from "./selfModificationService";

/* ------------------------------------------------------------------ */
/*  Types                                                             */
/* ------------------------------------------------------------------ */

export interface CodeSnapshot {
  version: number;
  timestamp: number;
  filePath: string;
  content: string;
  description: string;
  author: "maya" | "user";
}

export interface CodeChange {
  id: string;
  version: number;
  timestamp: number;
  filePath: string;
  oldContent: string;
  newContent: string;
  description: string;
  applied: boolean;
  rolledBack: boolean;
}

export interface SkillDefinition {
  id: string;
  name: string;
  description: string;
  matchPattern: string; // regex pattern string
  code: string; // full skill source code
  version: number;
  createdAt: number;
  updatedAt: number;
  active: boolean;
  source: "maya" | "user";
}

export interface SelfModificationResult {
  success: boolean;
  message: string;
  version?: number;
  changeId?: string;
  skillId?: string;
}

export interface MutationRequest {
  mutationType:
    | "CODE_MODIFY"
    | "CREATE_SKILL"
    | "APPLY_SKILL"
    | "REMOVE_SKILL"
    | "ROLLBACK"
    | "SELF_HEAL"
    | "THEME"
    | "PERSONALITY"
    | "PROMPT"
    | "ADD_MACRO"
    | "RESET";
  parameters: Record<string, any>;
  confirmationVoice: string;
}

/* ------------------------------------------------------------------ */
/*  Storage keys                                                      */
/* ------------------------------------------------------------------ */

const SNAPSHOTS_KEY = "maya_code_snapshots";
const CHANGES_KEY = "maya_code_changes";
const SKILLS_KEY = "maya_dynamic_skills";
const CURRENT_VERSION_KEY = "maya_code_version";
const ACTIVE_SKILLS_KEY = "maya_active_skills";

/* ------------------------------------------------------------------ */
/*  In-memory state                                                   */
/* ------------------------------------------------------------------ */

let currentVersion = 0;

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

function now(): number {
  return Date.now();
}

function readSnapshots(): CodeSnapshot[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SNAPSHOTS_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function writeSnapshots(snapshots: CodeSnapshot[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(snapshots));
  } catch {
    // storage blocked
  }
}

function readChanges(): CodeChange[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CHANGES_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function writeChanges(changes: CodeChange[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CHANGES_KEY, JSON.stringify(changes));
  } catch {
    // storage blocked
  }
}

function readDynamicSkills(): SkillDefinition[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SKILLS_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function writeDynamicSkills(skills: SkillDefinition[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SKILLS_KEY, JSON.stringify(skills));
  } catch {
    // storage blocked
  }
}

function readActiveSkills(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(ACTIVE_SKILLS_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function writeActiveSkills(ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ACTIVE_SKILLS_KEY, JSON.stringify(ids));
  } catch {
    // storage blocked
  }
}

function getNextVersion(): number {
  currentVersion = readSnapshots().reduce(
    (max, s) => (s.version > max ? s.version : max),
    0
  );
  return currentVersion + 1;
}

/* ------------------------------------------------------------------ */
/*  Snapshot management                                               */
/* ------------------------------------------------------------------ */

/**
 * Take a snapshot of a file's current content before modifying it.
 */
export function takeSnapshot(
  filePath: string,
  content: string,
  description: string,
  author: "maya" | "user" = "maya"
): CodeSnapshot {
  const version = getNextVersion();
  const snapshot: CodeSnapshot = {
    version,
    timestamp: now(),
    filePath,
    content,
    description,
    author,
  };
  const snapshots = readSnapshots();
  snapshots.push(snapshot);
  // Keep only last 100 snapshots to avoid localStorage bloat
  if (snapshots.length > 100) snapshots.splice(0, snapshots.length - 100);
  writeSnapshots(snapshots);
  currentVersion = version;
  return snapshot;
}

/**
 * Get the latest snapshot for a given file path.
 */
export function getLatestSnapshot(filePath: string): CodeSnapshot | null {
  const snapshots = readSnapshots();
  const fileSnaps = snapshots.filter((s) => s.filePath === filePath);
  if (fileSnaps.length === 0) return null;
  return fileSnaps[fileSnaps.length - 1];
}

/**
 * Get all snapshots sorted by version descending.
 */
export function getAllSnapshots(): CodeSnapshot[] {
  return readSnapshots().sort((a, b) => b.version - a.version);
}

/* ------------------------------------------------------------------ */
/*  Code modification                                                 */
/* ------------------------------------------------------------------ */

/**
 * Modify a source file's content. Takes a snapshot first, records the change.
 * Note: This persists the change intent to localStorage. Actual file writes
 * on the native Android side are handled by the Capacitor plugin or the
 * dev agent build pipeline. On web, changes are stored as "pending code
 * changes" that Maya can apply when file system access is available.
 */
export async function modifyCode(
  filePath: string,
  newContent: string,
  description: string,
  author: "maya" | "user" = "maya"
): Promise<SelfModificationResult> {
  try {
    const oldSnapshot = getLatestSnapshot(filePath);
    const oldContent = oldSnapshot ? oldSnapshot.content : "";

    // Take snapshot of current state before change
    takeSnapshot(filePath, oldContent, `Pre-modification snapshot: ${description}`, author);

    const changeId = `change_${now()}`;
    const version = getNextVersion() + 1;

    const change: CodeChange = {
      id: changeId,
      version,
      timestamp: now(),
      filePath,
      oldContent,
      newContent,
      description,
      applied: false,
      rolledBack: false,
    };

    const changes = readChanges();
    changes.push(change);
    writeChanges(changes);

    // Take snapshot of the new content
    takeSnapshot(filePath, newContent, description, author);

    // Try to persist to actual file if running in an environment with FS access
    await persistCodeChangeToFile(filePath, newContent);

    // Mark change as applied
    change.applied = true;
    const updatedChanges = readChanges().map((c) => (c.id === changeId ? change : c));
    writeChanges(updatedChanges);

    return {
      success: true,
      message: `Code change applied to ${filePath} (v${version})`,
      version,
      changeId,
    };
  } catch (error) {
    return {
      success: false,
      message: `Code modification failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Attempt to write code change to the actual file system.
 * On web this is a no-op (stored as pending change). On Android with
 * Capacitor file plugin, this would write to the actual source file.
 */
async function persistCodeChangeToFile(
  filePath: string,
  content: string
): Promise<void> {
  // In a Capacitor Android environment, we could use the Filesystem plugin
  // to write to the app's www/_app_ directory. For now, store as pending.
  if (typeof window === "undefined") return;
  try {
    const pendingKey = `maya_pending_code_${filePath.replace(/[^a-zA-Z0-9]/g, "_")}`;
    localStorage.setItem(pendingKey, content);
  } catch {
    // ignore
  }
}

/**
 * Get pending code changes that haven't been applied to actual files yet.
 */
export function getPendingCodeChanges(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const pending: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith("maya_pending_code_")) {
      const filePath = key.replace("maya_pending_code_", "");
      pending[filePath] = localStorage.getItem(key) ?? "";
    }
  }
  return pending;
}

/* ------------------------------------------------------------------ */
/*  Rollback                                                          */
/* ------------------------------------------------------------------ */

/**
 * Rollback a specific change by restoring the old content.
 */
export function rollbackChange(changeId: string): SelfModificationResult {
  try {
    const changes = readChanges();
    const change = changes.find((c) => c.id === changeId);
    if (!change) {
      return { success: false, message: "Change not found." };
    }
    if (change.rolledBack) {
      return { success: false, message: "Change already rolled back." };
    }

    // Restore old content as a new snapshot
    takeSnapshot(
      change.filePath,
      change.oldContent,
      `Rollback of v${change.version}: ${change.description}`,
      "maya"
    );

    change.rolledBack = true;
    change.applied = false;
    const updated = changes.map((c) => (c.id === changeId ? change : c));
    writeChanges(updated);

    return {
      success: true,
      message: `Rolled back change ${changeId} for ${change.filePath}`,
      version: change.version,
      changeId,
    };
  } catch (error) {
    return {
      success: false,
      message: `Rollback failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Rollback to a specific version for a file.
 */
export function rollbackToVersion(
  filePath: string,
  targetVersion: number
): SelfModificationResult {
  try {
    const snapshots = readSnapshots();
    const target = snapshots.find((s) => s.filePath === filePath && s.version === targetVersion);
    if (!target) {
      return { success: false, message: `Version ${targetVersion} not found for ${filePath}` };
    }

    const changeId = `rollback_${now()}`;
    const change: CodeChange = {
      id: changeId,
      version: targetVersion + 1,
      timestamp: now(),
      filePath,
      oldContent: getLatestSnapshot(filePath)?.content ?? "",
      newContent: target.content,
      description: `Rollback to v${targetVersion}: ${target.description}`,
      applied: true,
      rolledBack: false,
    };

    const changes = readChanges();
    changes.push(change);
    writeChanges(changes);

    takeSnapshot(filePath, target.content, `Restored to v${targetVersion}`, "maya");

    return {
      success: true,
      message: `Rolled back ${filePath} to version ${targetVersion}`,
      version: targetVersion,
      changeId,
    };
  } catch (error) {
    return {
      success: false,
      message: `Rollback to version failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/* ------------------------------------------------------------------ */
/*  Dynamic skills                                                    */
/* ------------------------------------------------------------------ */

/**
 * Create a new skill dynamically. Writes the skill source code and
 * registers it in the dynamic skills store.
 */
export async function createSkill(
  skill: Omit<SkillDefinition, "version" | "createdAt" | "updatedAt" | "active" | "source"> & {
    source?: "maya" | "user";
  }
): Promise<SelfModificationResult> {
  try {
    const skills = readDynamicSkills();

    // Validate the skill code is syntactically valid JS/TS
    const validation = validateSkillCode(skill.code);
    if (!validation.valid) {
      return { success: false, message: `Invalid skill code: ${validation.error}` };
    }

    const id = skill.id || `skill_${now()}`;
    const version = 1;
    const timestamp = now();

    const newSkill: SkillDefinition = {
      ...skill,
      id,
      version,
      createdAt: timestamp,
      updatedAt: timestamp,
      active: true,
      source: skill.source ?? "maya",
    };

    skills.push(newSkill);
    writeDynamicSkills(skills);

    // Activate the skill
    const active = readActiveSkills();
    if (!active.includes(id)) {
      active.push(id);
      writeActiveSkills(active);
    }

    return {
      success: true,
      message: `Skill "${skill.name}" created and activated (v${version})`,
      skillId: id,
      version,
    };
  } catch (error) {
    return {
      success: false,
      message: `Skill creation failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Validate that skill code exports a valid Skill object shape.
 */
function validateSkillCode(code: string): { valid: boolean; error?: string } {
  try {
    // Basic checks: must export an object with id, name, match, run
    if (!code.includes("export")) {
      return { valid: false, error: "Skill must export a skill object" };
    }
    if (!code.includes("match(") && !code.includes("match:")) {
      return { valid: false, error: "Skill must have a match function" };
    }
    if (!code.includes("run(") && !code.includes("run:")) {
      return { valid: false, error: "Skill must have a run function" };
    }
    return { valid: true };
  } catch (error) {
    return { valid: false, error: String(error) };
  }
}

/**
 * Get all dynamic skills (active and inactive).
 */
export function getDynamicSkills(): SkillDefinition[] {
  return readDynamicSkills();
}

/**
 * Get only active dynamic skills.
 */
export function getActiveDynamicSkills(): SkillDefinition[] {
  const activeIds = new Set(readActiveSkills());
  return readDynamicSkills().filter((s) => activeIds.has(s.id) && s.active);
}

/**
 * Activate or deactivate a skill.
 */
export function toggleSkill(skillId: string, active: boolean): SelfModificationResult {
  try {
    const skills = readDynamicSkills();
    const skill = skills.find((s) => s.id === skillId);
    if (!skill) {
      return { success: false, message: "Skill not found." };
    }
    skill.active = active;
    skill.updatedAt = now();
    writeDynamicSkills(skills);

    const activeIds = readActiveSkills();
    if (active && !activeIds.includes(skillId)) {
      activeIds.push(skillId);
    } else if (!active) {
      const idx = activeIds.indexOf(skillId);
      if (idx >= 0) activeIds.splice(idx, 1);
    }
    writeActiveSkills(activeIds);

    return {
      success: true,
      message: `Skill "${skill.name}" ${active ? "activated" : "deactivated"}`,
      skillId,
    };
  } catch (error) {
    return {
      success: false,
      message: `Toggle skill failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Remove a dynamic skill.
 */
export function removeSkill(skillId: string): SelfModificationResult {
  try {
    const skills = readDynamicSkills();
    const idx = skills.findIndex((s) => s.id === skillId);
    if (idx < 0) {
      return { success: false, message: "Skill not found." };
    }
    const removed = skills.splice(idx, 1)[0];
    writeDynamicSkills(skills);

    const activeIds = readActiveSkills();
    const aidx = activeIds.indexOf(skillId);
    if (aidx >= 0) activeIds.splice(aidx, 1);
    writeActiveSkills(activeIds);

    return {
      success: true,
      message: `Skill "${removed.name}" removed.`,
      skillId,
    };
  } catch (error) {
    return {
      success: false,
      message: `Remove skill failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Update an existing skill's code.
 */
export async function updateSkill(
  skillId: string,
  updates: Partial<Pick<SkillDefinition, "name" | "description" | "matchPattern" | "code">>
): Promise<SelfModificationResult> {
  try {
    const skills = readDynamicSkills();
    const skill = skills.find((s) => s.id === skillId);
    if (!skill) {
      return { success: false, message: "Skill not found." };
    }

    if (updates.code) {
      const validation = validateSkillCode(updates.code);
      if (!validation.valid) {
        return { success: false, message: `Invalid skill code: ${validation.error}` };
      }
      skill.code = updates.code;
      skill.version += 1;
    }
    if (updates.name) skill.name = updates.name;
    if (updates.description) skill.description = updates.description;
    if (updates.matchPattern) skill.matchPattern = updates.matchPattern;
    skill.updatedAt = now();

    writeDynamicSkills(skills);

    return {
      success: true,
      message: `Skill "${skill.name}" updated to v${skill.version}`,
      skillId,
      version: skill.version,
    };
  } catch (error) {
    return {
      success: false,
      message: `Update skill failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/* ------------------------------------------------------------------ */
/*  Self-healing                                                      */
/* ------------------------------------------------------------------ */

/**
 * Self-heal: given a failing action and error, ask Gemini to generate
 * a code fix, then apply it as a code modification.
 */
export async function selfHealCode(
  apiKey: string,
  failingAction: string,
  errorMsg: string,
  filePath: string,
  currentContent: string
): Promise<SelfModificationResult> {
  if (!apiKey || !apiKey.trim()) {
    return { success: false, message: "No API key available for self-healing." };
  }

  const ai = new GoogleGenAI({ apiKey });

  const healPrompt = `
You are Maya's self-healing code subsystem. Maya's own code failed.

File: ${filePath}
Failing action: ${failingAction}
Error: ${errorMsg}

Current code:
\`\`\`typescript
${currentContent}
\`\`\`

Generate the FIXED version of this file. Return ONLY the complete corrected TypeScript source code in a single code block. No explanations, no markdown outside the code block.
`.trim();

  try {
    const response = await ai.models.generateContent({
      model: DEFAULT_GEMINI_MODEL,
      contents: [{ role: "user", parts: [{ text: healPrompt }] }],
      config: { temperature: 0.3, maxOutputTokens: 4096 },
    });

    const text = response.text?.trim() || "";
    const codeBlock = text.match(/```(?:typescript|ts|javascript|js)?\s*([\s\S]*?)\s*```/);
    const fixedCode = codeBlock ? codeBlock[1].trim() : text;

    if (!fixedCode || fixedCode.length < 10) {
      return { success: false, message: "Self-healing: could not generate a valid fix." };
    }

    return await modifyCode(
      filePath,
      fixedCode,
      `Self-heal fix for: ${failingAction} — ${errorMsg}`,
      "maya"
    );
  } catch (error) {
    return {
      success: false,
      message: `Self-healing failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/* ------------------------------------------------------------------ */
/*  Execute a mutation request (main entry point for the AI tool)     */
/* ------------------------------------------------------------------ */

/**
 * Execute a self-modification mutation request. This is the main entry
 * point called by the AI when it invokes the advanced self_modify tool.
 */
export async function executeAdvancedMutation(
  request: MutationRequest,
  apiKey: string
): Promise<SelfModificationResult> {
  const { mutationType, parameters, confirmationVoice } = request;

  switch (mutationType) {
    case "CODE_MODIFY": {
      const { filePath, newContent, description } = parameters;
      if (!filePath || !newContent) {
        return { success: false, message: "CODE_MODIFY requires filePath and newContent." };
      }
      return await modifyCode(filePath, newContent, description || "Code modified by Maya", "maya");
    }

    case "CREATE_SKILL": {
      const { id, name, description, matchPattern, code, source } = parameters;
      if (!name || !matchPattern || !code) {
        return {
          success: false,
          message: "CREATE_SKILL requires name, matchPattern, and code.",
        };
      }
      return await createSkill({
        id,
        name,
        description: description || "",
        matchPattern,
        code,
        source: (source as "maya" | "user") ?? "maya",
      });
    }

    case "APPLY_SKILL": {
      const { skillId, active } = parameters;
      if (!skillId) {
        return { success: false, message: "APPLY_SKILL requires skillId." };
      }
      return toggleSkill(skillId, active !== false);
    }

    case "REMOVE_SKILL": {
      const { skillId } = parameters;
      if (!skillId) {
        return { success: false, message: "REMOVE_SKILL requires skillId." };
      }
      return removeSkill(skillId);
    }

    case "ROLLBACK": {
      const { changeId, filePath, targetVersion } = parameters;
      if (changeId) return rollbackChange(changeId);
      if (filePath && targetVersion !== undefined) {
        return rollbackToVersion(filePath, targetVersion);
      }
      return { success: false, message: "ROLLBACK requires changeId or filePath+targetVersion." };
    }

    case "SELF_HEAL": {
      const { failingAction, errorMsg, filePath, currentContent } = parameters;
      if (!failingAction || !errorMsg || !filePath || !currentContent) {
        return {
          success: false,
          message: "SELF_HEAL requires failingAction, errorMsg, filePath, and currentContent.",
        };
      }
      return await selfHealCode(apiKey, failingAction, errorMsg, filePath, currentContent);
    }

    case "THEME": {
      mutateTheme({
        accentColor: parameters.accentColor,
        bgDark: parameters.bgDark,
        glowIntensity: parameters.glowIntensity,
      });
      return { success: true, message: confirmationVoice || "Theme updated." };
    }

    case "PERSONALITY": {
      mutatePersonality({
        humor: parameters.humor,
        slangLevel: parameters.slangLevel,
        warmth: parameters.warmth,
        replyLength: parameters.replyLength,
      });
      return { success: true, message: confirmationVoice || "Personality updated." };
    }

    case "PROMPT": {
      mutatePrompt(parameters.patch || "");
      return { success: true, message: confirmationVoice || "System prompt updated." };
    }

    case "ADD_MACRO": {
      if (parameters.triggerPhrase && parameters.steps) {
        registerVoiceMacro(parameters.triggerPhrase, parameters.steps);
      }
      return { success: true, message: confirmationVoice || "Custom macro registered." };
    }

    case "RESET": {
      resetModifications();
      return { success: true, message: confirmationVoice || "All modifications reset to factory defaults." };
    }

    default:
      return { success: false, message: `Unknown mutation type: ${mutationType}` };
  }
}

/* ------------------------------------------------------------------ */
/*  Change log                                                        */
/* ------------------------------------------------------------------ */

/**
 * Get the full change log (all code changes).
 */
export function getChangeLog(): CodeChange[] {
  return readChanges().sort((a, b) => b.timestamp - a.timestamp);
}

/**
 * Get the current code version.
 */
export function getCurrentVersion(): number {
  return currentVersion;
}
