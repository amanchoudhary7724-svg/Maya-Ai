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
export const LOCAL_LLAMA_URL_STORAGE = "maya_local_llama_url";
export const LOCAL_UNCENSORED_STORAGE = "maya_local_uncensored_mode";

// Broker API keys for trading
export const BROKER_TYPE_STORAGE = "maya_broker_type";        // "zerodha" | "upstox" | "alpaca" | "paper"
export const BROKER_API_KEY_STORAGE = "maya_broker_api_key";
export const BROKER_API_SECRET_STORAGE = "maya_broker_api_secret";
export const BROKER_ACCESS_TOKEN_STORAGE = "maya_broker_access_token";
export const BROKER_BASE_URL_STORAGE = "maya_broker_base_url";
export const BROKER_MODE_STORAGE = "maya_broker_mode";       // "paper" | "live"
