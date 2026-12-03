import {
  getScreenElements,
  isNativeAndroid,
  sendToNativeAutomation,
  tapRelative,
  clickNodeByText,
  clickNodeById,
  launchApp,
} from "./nativeBridge";
import { getMayaResponseStream } from "./geminiService";

export interface AgentStep {
  action: "CLICK_TEXT" | "CLICK_ID" | "TYPE" | "TAP_RELATIVE" | "OPEN_APP" | "SCROLL" | "BACK" | "HOME" | "FINISH";
  target?: string;
  text?: string;
  xPercent?: number;
  yPercent?: number;
  direction?: "up" | "down" | "left" | "right";
  description?: string;
}

export interface AgentLoopResult {
  success: boolean;
  message: string;
  stepsExecuted: number;
}

// Timeout safeguards: max 5 steps, 12s per model call, 40s total loop budget
const MAX_STEPS = 5;
const STEP_TIMEOUT_MS = 12_000;
const TOTAL_TIMEOUT_MS = 40_000;

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Filters and compacts the raw accessibility node hierarchy into a lightweight,
 * high-signal JSON structure for Gemini prompt context.
 */
function compactScreenElements(rawElements: any[]): any[] {
  if (!Array.isArray(rawElements)) return [];
  const compact: any[] = [];

  for (const el of rawElements) {
    if (!el || typeof el !== "object") continue;
    const text = (el.text || "").toString().trim();
    const desc = (el.contentDescription || "").toString().trim();
    const id = (el.viewIdResourceName || el.id || "").toString().trim();
    const isClickable = el.isClickable === true || el.clickable === true;
    const isEditable = el.isEditable === true || el.editable === true;

    if (text || desc || id || isClickable || isEditable) {
      compact.push({
        id: id || undefined,
        text: text || undefined,
        desc: desc || undefined,
        clickable: isClickable || undefined,
        editable: isEditable || undefined,
        bounds: el.bounds || undefined,
      });
    }

    if (compact.length >= 35) break;
  }

  return compact;
}

export interface AgentCallOptions {
  onProgress?: (stepDesc: string) => void;
  onConfirm?: (actionDesc: string) => Promise<boolean>;
}

/**
 * Resilient, non-blocking TypeScript agent loop that takes a user goal,
 * inspects screen state, plans, and executes multi-step automation actions
 * with strict safety, consecutive failure detection, and screen state verification.
 */
export async function runAgentLoop(
  goal: string,
  options?: AgentCallOptions | ((stepDesc: string) => void)
): Promise<boolean> {
  const onProgress = typeof options === "function" ? options : options?.onProgress;
  const onConfirm = typeof options === "object" ? options?.onConfirm : undefined;

  const result = await executeDeviceTask(goal, { onProgress, onConfirm });
  return result.success;
}

/**
 * Full execution function returning detailed status, message, and step counts.
 */
export async function executeDeviceTask(
  goal: string,
  options?: AgentCallOptions
): Promise<AgentLoopResult> {
  const onProgress = options?.onProgress;
  const onConfirm = options?.onConfirm;

  if (!isNativeAndroid()) {
    console.warn("[MayaAgent] Agent loop requires Android native runtime.");
    return {
      success: false,
      message: "Agent loop requires Android device runtime.",
      stepsExecuted: 0,
    };
  }

  const deadline = Date.now() + TOTAL_TIMEOUT_MS;
  let stepCount = 0;
  const stepHistory: Array<{ step: number; action: string; target?: string; success: boolean }> = [];
  let consecutiveFailures = 0;
  let lastActionKey = "";

  console.log(`[MayaAgent] Starting autonomous agent loop for goal: "${goal}"`);
  onProgress?.(`Starting: "${goal}"`);

  while (stepCount < MAX_STEPS && Date.now() < deadline) {
    stepCount++;
    onProgress?.(`Step ${stepCount}/${MAX_STEPS}: Inspecting screen...`);

    try {
      // 1. Inspect current screen hierarchy via native bridge
      const rawElements = await getScreenElements();
      const compactElements = compactScreenElements(rawElements);

      // 2. Ask Gemini to decide next single action
      const prompt = `You are Maya's Autonomous Android UI Automation Agent.
User Goal: "${goal}"
Current Step: ${stepCount} of ${MAX_STEPS}

Previous Steps History:
${JSON.stringify(stepHistory, null, 2)}

Current Visible Screen Elements (JSON):
${JSON.stringify(compactElements, null, 2)}

Determine the next single concrete action to achieve the goal.
Respond ONLY with a valid JSON object (no markdown fences, no extra text):
{
  "action": "OPEN_APP" | "CLICK_TEXT" | "CLICK_ID" | "TYPE" | "TAP_RELATIVE" | "SCROLL" | "BACK" | "HOME" | "FINISH",
  "target": "app name, exact text, or view ID",
  "text": "text string to type if typing",
  "xPercent": 50,
  "yPercent": 50,
  "direction": "down",
  "description": "Short explanation of this action"
}
If the goal is achieved or no more actions are needed, return action "FINISH".`;

      let fullText = "";
      try {
        fullText = await withTimeout(
          getMayaResponseStream(prompt),
          STEP_TIMEOUT_MS,
          "Agent planning"
        );
      } catch (timeoutErr) {
        console.warn(`[MayaAgent] Planning step ${stepCount} timed out:`, timeoutErr);
        stepHistory.push({ step: stepCount, action: "TIMEOUT", success: false });
        continue;
      }

      const jsonMatch = fullText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        console.warn("[MayaAgent] Failed to parse JSON agent response:", fullText);
        stepHistory.push({ step: stepCount, action: "PARSE_ERROR", success: false });
        continue;
      }

      let step: AgentStep;
      try {
        step = JSON.parse(jsonMatch[0]);
      } catch {
        console.warn("[MayaAgent] Malformed JSON in step:", jsonMatch[0]);
        continue;
      }

      onProgress?.(step.description || `Executing ${step.action}...`);
      console.log(`[MayaAgent] Step ${stepCount}:`, step);

      if (step.action === "FINISH") {
        // FINISH is accepted only after the immediately preceding action succeeded.
        // An older successful action cannot validate a later failed action.
        const lastStep = stepHistory[stepHistory.length - 1];
        if (!lastStep?.success) {
          console.warn("[MayaAgent] Model returned FINISH without a verified successful last action.");
          stepHistory.push({ step: stepCount, action: "FINISH_UNVERIFIED", success: false });
          continue;
        }

        console.log(`[MayaAgent] Goal "${goal}" reported complete after a successful action in ${stepCount} steps.`);
        onProgress?.("Task complete!");
        return {
          success: true,
          message: step.description || "Goal completed successfully.",
          stepsExecuted: stepCount,
        };
      }

      // Consequential action confirmation check
      const isConsequential = ["TYPE", "OPEN_APP"].includes(step.action) ||
        (step.target && /send|call|upload|delete|pay/i.test(step.target));
      if (isConsequential && onConfirm) {
        const confirmed = await onConfirm(step.description || `Execute ${step.action} on ${step.target || "screen"}?`);
        if (!confirmed) {
          return {
            success: false,
            message: "Task cancelled by user confirmation check.",
            stepsExecuted: stepCount,
          };
        }
      }

      // 3. Dispatch action safely
      let actionSuccess = false;
      try {
        switch (step.action) {
          case "OPEN_APP":
            if (step.target) {
              actionSuccess = await launchApp(step.target);
            }
            break;

          case "CLICK_TEXT":
            if (step.target) {
              actionSuccess = await clickNodeByText(step.target);
            }
            break;

          case "CLICK_ID":
            if (step.target) {
              actionSuccess = await clickNodeById(step.target);
            }
            break;

          case "TYPE": {
            const textToType = step.text || step.target || "";
            const res = (await sendToNativeAutomation({
              type: "TYPE",
              payload: textToType,
            })) as any;
            actionSuccess = res !== false && res?.success !== false;
            break;
          }

          case "TAP_RELATIVE": {
            const x = step.xPercent ?? 50;
            const y = step.yPercent ?? 50;
            actionSuccess = await tapRelative(x, y);
            break;
          }

          case "SCROLL": {
            const dir = step.direction || "down";
            const res = (await sendToNativeAutomation({
              type: "SCROLL",
              direction: dir,
            })) as any;
            actionSuccess = res !== false && res?.success !== false;
            break;
          }

          case "BACK":
          case "HOME": {
            const res = (await sendToNativeAutomation({
              type: "GLOBAL_ACTION",
              action: step.action,
            })) as any;
            actionSuccess = res !== false && res?.success !== false;
            break;
          }

          default:
            console.warn("[MayaAgent] Unrecognized action:", (step as any).action);
        }
      } catch (err) {
        console.warn(`[MayaAgent] Action execution error at step ${stepCount}:`, err);
      }

      // 4. Verify screen state after action
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const postElements = await getScreenElements();
      const postCompact = compactScreenElements(postElements);
      const screenChanged = JSON.stringify(postCompact) !== JSON.stringify(compactElements);

      // Screen changes can be incidental (animations, loading, keyboard); they
      // provide context for replanning but do not prove the requested action worked.
      const effectiveSuccess = actionSuccess;

      stepHistory.push({
        step: stepCount,
        action: step.action,
        target: step.target,
        success: effectiveSuccess,
      });

      // Consecutive failure detection
      const currentActionKey = `${step.action}:${step.target || ""}`;
      if (currentActionKey === lastActionKey && !effectiveSuccess) {
        consecutiveFailures++;
        if (consecutiveFailures >= 2) {
          console.warn(`[MayaAgent] Aborting: action "${currentActionKey}" failed 2 consecutive times.`);
          return {
            success: false,
            message: `Stopped: repeated failure on action ${step.action} (${step.target || ""}).`,
            stepsExecuted: stepCount,
          };
        }
      } else {
        consecutiveFailures = 0;
        lastActionKey = currentActionKey;
      }
    } catch (stepErr) {
      console.error(`[MayaAgent] Fatal error during step ${stepCount}:`, stepErr);
      stepHistory.push({ step: stepCount, action: "STEP_ERROR", success: false });
    }
  }

  const finishedDueToTimeout = Date.now() >= deadline;
  const finishMsg = finishedDueToTimeout
    ? `Task time budget exhausted after ${stepCount} steps.`
    : `Reached maximum limit of ${MAX_STEPS} steps.`;

  console.warn(`[MayaAgent] ${finishMsg}`);
  onProgress?.(finishMsg);

  return {
    success: false,
    message: finishMsg,
    stepsExecuted: stepCount,
  };
}
