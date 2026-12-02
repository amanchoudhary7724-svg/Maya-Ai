# Maya — AI Voice Assistant

Maya is a full-duplex voice-first AI companion for Android (Capacitor) and web. She speaks Hinglish/Hindi/English, controls the phone via Accessibility Service, runs skills without AI round-trips, and can self-modify her own code at runtime.

## Tech Stack

- **React 19 + TypeScript + Vite** (port 3000, host 0.0.0.0)
- **Tailwind CSS v4** (`@tailwindcss/vite`)
- **Gemini Live** (full-duplex voice socket) + **Gemini HTTP** (chat + TTS fallback)
- **Capacitor** Android bridge (`@capacitor/android` ^8.5.3)
- **Vitest** + jsdom for tests
- Path alias: `@/*` → project root (`tsconfig.json`, `vite.config.ts`)

## Commands

| Command | Purpose |
|---------|---------|
| `npm run dev` | Start dev server on :3000 |
| `npm run build` | Production build via Vite |
| `npm run preview` | Preview production build |
| `npm run clean` | Remove `dist/` |
| `npm run lint` | `tsc --noEmit` type check |
| `npm test` | `vitest run` (jsdom, `src/**/*.test.{ts,tsx}`) |

## Environment

Copy `.env.example` to `.env` and set `GEMINI_API_KEY`. The key is also stored in `localStorage` under `maya_gemini_api_key` via the Settings UI. `VITE_GOOGLE_MAPS_API_KEY` is optional.

## Architecture

### Entry & App Shell

- `src/main.tsx` — React root, wraps `App` in `AppErrorBoundary` (catches render errors, shows "Maya hit a snag" with Reload button), silences benign ResizeObserver loop errors, exposes `window.voiceTelemetry`.
- `src/App.tsx` — Main component (~2200 lines). Owns: mood state, mic/duplex voice, Live socket warm-up, turn pipeline (`runTurn` → `startTurn`), action execution, camera/vision, wake word, overlay bubble, settings, delay tasks, WhatsApp inbound handling.
- `src/index.css` — Tailwind import, custom theme (Inter + JetBrains Mono), scrollbars, keyframes (fade-in, shimmer, pulse-ring, toast-in), `.gsi-material-button`, safe-area insets.

### Voice Pipeline (Full-Duplex)

1. **Live socket** (`src/services/liveConversationService.ts`): Persistent Gemini Live WebSocket (`gemini-3.8-live` etc.). Text turns use `sendClientContent`; voice turns stream 16 kHz PCM mic frames via `sendRealtimeInput`. Model audio goes straight into `audioStreamPlayer` (24 kHz scheduler) — no TTS request, no per-turn connection setup.
   - `liveConversation.prepare(voiceName)` — opens/warms the socket, dedupes concurrent connects, 10s backoff on failure (`RETRY_AFTER_MS`).
   - `liveConversation.ready` — true when a session exists.
   - `liveCanHandle(text)` — returns false for action-shaped text (call, whatsapp, open, launch, torch, volume, etc.), routing those to the HTTP path.
   - Tools exposed to the Live model: `run_phone_action`, `execute_device_task`, `advanced_self_modify`.
   - Barge-in: mic VAD triggers `liveConversation.interrupt()` which stops audio and abandons the pending turn.

2. **HTTP fallback** (`src/services/geminiService.ts`): `getMayaResponseStream` → `legacyChatWithFailover` (aiRouter). Streams text, then TTS via `streamMayaAudio` (ordered PCM chunks, falls back to one-shot `getMayaAudio`). TTS models tried in order: `gemini-3.1-flash-ts-preview`, `gemini-3.8-flash-tts`, `gemini-2.5-flash-preview-tts`; last healthy model remembered in localStorage.

3. **Turn flow** in `App.tsx`:
   - Skill first (`runSkill`) — local deterministic match, no AI.
   - Local intent classification (`classifyLocalIntent`) — app open/close, etc.
   - Follow-up command handler (`handleFollowUpCommand`) — 8-second hot window.
   - `startTurn` → `runTurn`: Live fast path if socket warm and `liveCanHandle`; otherwise HTTP stream + TTS sentence batching (180-char buffer, first chunk at 4+ words / 8-word ceiling).
   - Actions parsed from JSON reply via `parseAssistantResponse`; background actions (torch/volume) run in parallel, foreground (WhatsApp/calls/apps) sequentially via `executeActionQueue`.

### AI Provider Failover (`src/services/aiRouter.ts`)

Order: **Local Uncensored Llama** (http://127.0.0.1:8080/v1) → **NVIDIA NIM** (dynamic model pool) → **Gemini**. `QuotaExhaustedError` thrown on 429, never retried. Gemini falls back to `gemini-flash-latest` / `gemini-flash-lite-latest` on retryable errors. `isGeminiQuotaError`, `isPermanentError`, `isRetryableError` helpers.

### Phone Action Bridge

- `src/services/androidBridge.ts` — `AssistantIntentType` union (CALL, WHATSAPP, LAUNCH_APP, TORCH, VOLUME, ARTEMIS_*, DEV_AGENT_BUILD_WEBSITE, etc.), `AssistantAction` interface, `parseAssistantResponse` (extracts JSON from model output), `executeAndroidAction` (single action), `executeActionQueue` (parallel background + sequential foreground), `executeActionBatch`, `extractSpeakText` (pulls speakText from streaming JSON), `actionUrlFor` (tel:/whatsapp:/https:// URLs).
- `src/services/nativeBridge.ts` — Capacitor plugin `MayaAutomationPlugin` with ~60 methods (launchApp, getInstalledApps, dumpScreenHierarchy, WhatsApp calls/messages/media, contacts, location, Artemis artemisTap/Swipe/Type/Global, etc.). Degrades to no-op on web.
- `src/services/appResolver.ts` — `resolveAppName(target, catalog)` resolves ambiguous app names against the installed-app catalog; returns AMBIGUOUS / NOT_FOUND / NOT_INSTALLED / resolved entry.

### Skills (Local, No AI)

Registry in `src/services/skills/registry.ts`: `Skill` interface `{ id, name, match(text): number\|null, run(text): Promise<string> }`. `register`, `getSkills`, `matchSkill` (best confidence > 0), `runSkill`.

Built-in skills:
- `time` (`src/services/skills/time.ts`) — "kya time hai" → current time (hi-IN).
- `reminder` (`src/services/skills/reminder.ts`) — "remind me to X at 19:00" → stores in `maya_delay_tasks` localStorage.
- `trading` (`src/services/skills/trading/tradingSkill.ts`) — market quotes (Yahoo Finance), broker adapters (Zerodha, Upstox, Alpaca, Paper), order placement with user confirmation. Paper mode default. Auto-registered in `src/services/skills/index.ts`.

Trading sub-modules: `broker.ts` (abstract `BrokerAdapter`, `PaperBroker`, `ZerodhaBroker`), `marketData.ts` (Yahoo Finance via CapacitorHttp on native, fetch on web), `types.ts` (BrokerConfig, MarketQuote, TradeSignal, OrderResult, Portfolio).

### Self-Modification

Maya can mutate her own behavior at runtime via Gemini function calls:
- `self_modify` — THEME, PERSONALITY, PROMPT, ADD_MACRO, RESET (`src/services/selfModificationService.ts`).
- `advanced_self_modify` — CODE_MODIFY, CREATE_SKILL, APPLY_SKILL, REMOVE_SKILL, ROLLBACK, SELF_HEAL (`src/services/advancedSelfModificationService.ts`).
- Execution: `executeSelfModifyCall` / `executeAdvancedMutationCall` in `geminiService.ts`. Both exposed as tools on the Live socket and HTTP path.

### Modes, Personas, Mood, Memory

- `src/services/relationshipService.ts` — `RelationshipMode` = assistant \| girlfriend \| daughter \| teacher. `MODES` config with system prompts (each addresses user as "Sir"/"Papa"/"babe", name strictly "Maya"). `PERSONAS` (Companion, Developer, Friendly, Funny, GF_Mode, Hungry, Nautanki, Normal, Professional, Teacher) — tone/style only, wrapped by `PERSONA_WRAPPER`. `getSystemPrompt(mode)` assembles identity + language policy + reply style + persona + emotional style + self-mod patch + memories. `ReplyLanguage` = auto \| hinglish \| hindi \| english.
- `src/services/moodService.ts` — mood detection, `getMoodCue()`, `getTtsStylePrefix()`, mood-adaptive TTS.
- `src/services/memoryService.ts` — `detectAndSaveMemories`, `getFormattedMemoriesForPrompt`.

### Camera / Vision

- `src/services/cameraCaptureService.ts` — start/stop camera, `captureFrame()`.
- `src/services/visionService.ts` — `analyzeFrame(frame, { mood, intensity, facing, userPrompt, recentContext })`, `startWatching` (continuous 8s interval), `stopWatching`.
- Used in `App.tsx` via `toggleCamera` / `handleCameraTurn` / `toggleWatchMode`.

### Storage

`src/utils/storage.ts` — `readStored` / `writeStored` (localStorage with try/catch, never throws). Keys: `GEMINI_KEY_STORAGE`, `VOICE_STORAGE`, `DELAY_TASKS_STORAGE`, `BROKER_*_STORAGE`, etc.

### Audio

- `src/services/geminiAudioPlayer.ts` — `geminiPlayer` singleton: `prepareContext`, `initContext`, `playChunk(pcm, onStart)`, `waitForDrain`, `stop`. Shared 24 kHz scheduler.
- `src/services/audioService.ts` — `audioStreamPlayer` for Live socket audio.
- `src/utils/audioUtils.ts` — `decodePcmAudio`, `arrayBufferToBase64`, `calculatePcmAmplitude`, `stopSpokenAudio`, `unlockAudioPlayback`.
- `src/utils/pcmUtils.ts` — `calculatePcmAmplitude`.

### Testing

`vitest.config.ts`: jsdom environment, includes `src/**/*.test.{ts,tsx}`. `src/App.test.tsx` mocks `geminiService`, `geminiAudioPlayer`, `liveConversationService`, `micStreamService`, `androidBridge`. Tests cover Live socket warm-up, duplex mic, barge-in, reconnect, action timing.

## Conventions & Patterns

- **Hinglish-first**: UI strings, error messages, and confirmations use Hinglish (e.g., "Gemini API key galat ya missing hai. Settings (⚙️) me sahi key daalo.").
- **No system voice fallback**: If TTS fails, Maya stays silent and shows text only (`getTtsFailure()` / `describeTtsFailure`).
- **Mood rides with every turn**: `getMoodCue()` prepended to Live text turns; `speakInMood()` wraps HTTP TTS text.
- **JSON action schema**: Model replies with `{"speakText","type","target","payload",...}`. Only first object in an array has non-empty `speakText`.
- **localStorage for settings**: API keys, mode, persona, voice, reply language, broker config all persisted via `readStored`/`writeStored`.
- **Never crash on storage**: `readStored`/`writeStored` swallow errors (private mode).
- **Component phases**: `idle` \| `listening` \| `processing` \| `speaking` — drives avatar CSS (`maya-mood-${mood}`) and overlay bubble state.
- **Hot follow-up window**: 8s window after Maya speaks; mic re-arms via `scheduleHotListen(200)`.
- **Wake word**: Native Android only, via `initWakeWordAndVADEngine` / `startWakeWordService` / `onWakeWord`.

## Key Files Reference

| File | Purpose |
|------|---------|
| `src/App.tsx` | Main app, turn pipeline, voice, actions, camera |
| `src/main.tsx` | Entry, error boundary, telemetry |
| `src/services/liveConversationService.ts` | Gemini Live socket, full-duplex, phone action tools |
| `src/services/geminiService.ts` | Gemini HTTP, TTS (stream + one-shot), self-modify execution |
| `src/services/aiRouter.ts` | Provider failover: Local Llama → NVIDIA → Gemini |
| `src/services/androidBridge.ts` | Action parsing, execution, URL generation |
| `src/services/nativeBridge.ts` | Capacitor plugin bridge to Android |
| `src/services/relationshipService.ts` | Modes, personas, system prompts, reply language |
| `src/services/skills/registry.ts` | Skill registry (register/match/run) |
| `src/services/skills/trading/` | Trading skill, brokers, market data |
| `src/utils/storage.ts` | localStorage wrapper |
| `src/utils/audioUtils.ts` | PCM decode, amplitude, audio unlock |
| `src/App.test.tsx` | Vitest tests (mocks heavy services) |
| `vite.config.ts` | Vite + React + Tailwind, `@` alias |
| `vitest.config.ts` | Vitest jsdom config |
| `capacitor.config.ts` | Capacitor app config (com.maya.assistant) |
| `tsconfig.json` | TS config, `@/*` path alias |
| `.env.example` | Env var template (GEMINI_API_KEY, etc.) |

## Adding a New Skill

1. Create `src/services/skills/<name>.ts` exporting an object matching the `Skill` interface (`id`, `name`, `match(text): number\|null`, `run(text): Promise<string>`).
2. Add the export to `src/services/skills/index.ts`.
3. If it should auto-register, add `register(yourSkill)` in `index.ts` (like `tradingSkill`).
4. See `src/services/skills/registry.test.ts` for the test pattern.

## Debugging

- `window.voiceTelemetry` exposed on `main.tsx` mount.
- Console logs prefixed with `[App]`, `[AppResolver]`, `[Router]`, `[NVIDIA NIM]`, `[MAYA AI]`, `[VoicePipeline]`.
- Quota exhaustion opens Settings automatically (`setShowSettings(true)`).
- TTS failure shows a notice via `setNotice(getTtsFailure())`.
- Auth errors (401/403) detected by `isGeminiAuthError` and route to Settings.
