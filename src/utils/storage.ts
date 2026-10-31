/**
 * localStorage can throw (private mode, blocked storage); never crash a render.
 */
export function readStored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function writeStored(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Storage unavailable — the value still applies to this tab's state.
  }
}

export const GEMINI_KEY_STORAGE = "maya_gemini_api_key";
export const VOICE_API_KEY_STORAGE = "maya_voice_api_key";
export const NVIDIA_KEY_STORAGE = "maya_nvidia_api_key";
export const VOICE_STORAGE = "maya_selected_voice";
export const DELAY_TASKS_STORAGE = "maya_delay_tasks";
