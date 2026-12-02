# MAYA + ARTEMIS INTEGRATION — PHASE 1 COMPATIBILITY REPORT

## 1. EXISTING MAYA ANDROID PROJECT AUDIT

### 1.1 Project Structure
- **Package**: `com.maya.assistant`
- **Framework**: Capacitor (WebView-based) + Android native plugins
- **Main Activity**: `MainActivity.java` extends `BridgeActivity`
- **Accessibility Service**: `MayaAccessibilityService.java` — foreground tracking, app launch, tap, click, type, scroll
- **Capacitor Plugin**: `MayaAutomation.java` — bridges JS to Java via `executeAction()`
- **TypeScript Layer**: `nativeBridge.ts`, `androidBridge.ts`, `appResolver.ts`
- **AI Models**: Gemini (primary), NVIDIA NIM (fallback), Qwen (offline)
- **Build**: AGP 8.13.0, compileSdk via variables.gradle

### 1.2 Existing Maya Automation Capabilities (Java Side)
| Capability | Implementation | Status |
|------------|---------------|--------|
| App launch by label | `launchAppWithResult()` in MayaAccessibilityService | ✅ Working (verified on device) |
| App launch verification | AccessibilityService foreground polling | ✅ Working |
| Return to Maya | `returnToMaya()` — launches Maya's own package | ✅ Implemented |
| Close named app | `closeNamedApp()` — sends HOME | ✅ Implemented |
| Close current app | `closeCurrentApp()` — sends HOME | ✅ Implemented |
| Go home | `goHome()` — HOME global action | ✅ Implemented |
| Tap by coordinates | `tap(x, y)` via `dispatchGesture` | ✅ Working |
| Click by text/ID | `clickNodeByText()`, `clickNodeById()` | ✅ Working |
| Type text | `typeText()` via ACTION_SET_TEXT | ✅ Working |
| Scroll/swipe | `scroll()` via GestureDescription | ✅ Working |
| Foreground tracking | `onAccessibilityEvent()` TYPE_WINDOW_STATE_CHANGED | ✅ Working |
| Screen dump | `dumpScreen()` — JSON hierarchy | ✅ Working |

### 1.3 TypeScript Action Pipeline
- `executeAndroidAction()` in `androidBridge.ts` — routes AssistantAction to native
- `parseAssistantResponse()` — parses model JSON output into actions
- `executeActionQueue()` — sequential foreground + parallel background actions
- Intent types: LAUNCH_APP, CLOSE_NAMED_APP, CLOSE_CURRENT_APP, RETURN_TO_MAYA, GO_HOME, etc.
- App name resolution via `appResolver.ts` (catalog-based, ambiguity detection)

---

## 2. ARTEMIS REPOSITORY AUDIT

### 2.1 Repository Structure
```
/tools/artemis/
├── artemis/                 # Python host runtime
│   ├── controllers/         # Device controllers (unified, device)
│   ├── drivers/             # Platform drivers (android, cloud, mock)
│   │   └── android/
│   │       ├── adb_driver.py      # ADB + UIAutomator2 driver
│   │       ├── hierarchy.py       # UI hierarchy parsing
│   │       ├── input_ime.py       # IME text input
│   │       └── recorder.py        # scrcpy recording
│   ├── mcp/                 # MCP server integration
│   ├── sdk/                 # Python SDK
│   ├── services/            # Backend services
│   └── toolchain/           # ffmpeg, scrcpy detection
├── mcp_server/              # MCP server (mobile_get_device_state, mobile_run_task, etc.)
├── packages/
│   └── artemis-accessibility-helper/  # ANDROID HELPER APK
│       ├── ArtemisAccessibilityHelper.apk   (pre-built, v6)
│       ├── src/main/java/com/artemis/helper/
│       │   ├── ArtemisAccessibilityService.java  # AccessibilityService + CommandServer
│       │   ├── CommandServer.java              # HTTP + JSON-RPC on 127.0.0.1:18888
│       │   ├── GestureController.java          # tap, swipe, type, global actions
│       │   ├── HierarchyDumper.java            # UI hierarchy dumping
│       │   ├── TokenReceiver.java              # Session token via broadcast
│       │   └── TokenStore.java
│       └── AndroidManifest.xml
├── scripts/                 # Build, test, install scripts
├── pyproject.toml           # Python dependencies
└── Dockerfile
```

### 2.2 Artemis Accessibility Helper APK (com.artemis.helper)
| Property | Value |
|----------|-------|
| Package | `com.artemis.helper` |
| Version code | 6 |
| Version name | 1.2.0 |
| Min SDK | 24 |
| Target SDK | 35 |
| Command port | 127.0.0.1:18888 (loopback only) |
| Protocol | HTTP + JSON-RPC, token-authenticated |
| Auth token | Pushed via `com.artemis.helper.SET_TOKEN` broadcast (requires WRITE_SECURE_SETTINGS — adb only) |
| Accessibility Service | Non-exclusive (runs alongside other services) |
| Foreground service | YES (keeps service alive) |

### 2.3 Artemis Command Protocol (HTTP/JSON-RPC)
| Command | Parameters | Description |
|---------|-----------|-------------|
| `ping` | — | Health check |
| `dump` / `dump_ui` | — | Dump UI hierarchy as JSON |
| `snapshot` | — | Atomic screenshot + hierarchy |
| `dump_xml` | — | Dump UI hierarchy as XML |
| `tap` | x, y, timeout | Tap at coordinates |
| `double_tap` | x, y, timeout | Double tap |
| `long_press` | x, y, duration, timeout | Long press |
| `swipe` | x1, y1, x2, y2, duration | Swipe gesture |
| `type` | text, append | Set text in focused field |
| `clear` | — | Clear focused field |
| `clipboard` | text | Set system clipboard |
| `global` | action | Global action (back, home, recents, notifications, etc.) |

### 2.4 Artemis Host-Side Dependencies
| Dependency | Purpose | Required for Maya integration? |
|------------|---------|-------------------------------|
| Python 3.9+ | Host runtime | ❌ No (Maya is Kotlin/Java/Android) |
| adbutils | ADB client library | ❌ No |
| scrcpy | Screen recording | ❌ No (Maya doesn't need host-side recording) |
| ffmpeg | Video remuxing | ❌ No |
| pydantic | Data validation | ❌ No |
| Android SDK (build-tools) | APK build | ❌ No (APK is pre-built) |
| ADB (adb.exe) | Device communication | ⚠️ Only for initial APK install + token push |
| ArtemisAccessibilityHelper.apk | On-device automation | ✅ YES — core integration target |

---

## 3. COMPATIBILITY ANALYSIS

### 3.1 What Artemis Offers That Maya Doesn't
| Capability | Artemis | Maya (existing) | Integration Value |
|------------|---------|-----------------|-------------------|
| UI hierarchy dump via HTTP | ✅ | ✅ (in-process) | Low — Maya already has this |
| Element-specific tap by coordinate | ✅ | ✅ (in-process) | Low — Maya already has this |
| Loopback command server (port 18888) | ✅ | ❌ | Medium — enables host-side control |
| Token-authenticated remote automation | ✅ | ❌ | Medium — secure cross-process control |
| scrcpy video recording | ✅ | ❌ | Low — not needed for Maya's use case |
| OCR + XML fusion | ✅ | ❌ | Low — Maya uses accessibility tree directly |
| Non-exclusive AccessibilityService | ✅ | ✅ | Neutral — both can coexist |

### 3.2 What Maya Offers That Artemis Doesn't
| Capability | Maya | Artemis |
|------------|------|---------|
| In-process Capacitor plugin | ✅ | ❌ (separate APK) |
| Gemini/NVIDIA/Qwen AI integration | ✅ | ❌ |
| Voice recognition + TTS | ✅ | ❌ |
| Hindi/Hinglish support | ✅ | ❌ |
| App name resolution (catalog-based) | ✅ | ❌ |
| App launch with verification | ✅ | ❌ (Artemis uses monkey/AM only) |
| Unified action router | ✅ | ❌ |

### 3.3 Key Architectural Differences
1. **Process model**: Maya = in-process plugin; Artemis = separate APK + host Python
2. **Communication**: Maya = Capacitor bridge (JS↔Java); Artemis = HTTP/JSON-RPC over loopback
3. **App launch**: Maya = PackageManager.getLaunchIntentForPackage() + verification; Artemis = monkey -p (no verification)
4. **Auth**: Maya = none needed (in-process); Artemis = token via adb broadcast

### 3.4 Integration Feasibility
| Concern | Assessment |
|---------|------------|
| Two AccessibilityServices coexist | ✅ Artemis service is designed to be non-exclusive |
| Maya app + helper APK on same device | ✅ No package conflicts |
| Loopback HTTP from Maya to helper | ✅ Maya can make HTTP requests to 127.0.0.1:18888 |
| Token push to helper | ⚠️ Requires adb shell (one-time setup) |
| APK installation | ✅ Pre-built APK available |

---

## 4. INTEGRATION DECISION

### 4.1 Reusable Artemis Components for Maya
1. **ArtemisAccessibilityHelper.apk** — Install on device, enable AccessibilityService
2. **Command protocol** — Adopt the same command set (tap, swipe, type, dump, global) for complex UI ops
3. **Port 18888 loopback** — Maya talks to helper via HTTP for cross-process UI automation
4. **GestureController patterns** — dispatchGesture + ACTION_SET_TEXT (already mirrored in Maya)

### 4.2 What NOT to Integrate
- Python host runtime (Maya is Android/Java)
- adbutils, scrcpy, ffmpeg (host-side only)
- OCR + XML fusion (Maya uses accessibility tree directly)
- MCP server (host-side)

### 4.3 Integration Architecture
```
Maya App (com.maya.assistant)
├── MayaAccessibilityService (in-process)  → simple actions: launch, home, back, tap, type
├── MayaAutomation Capacitor Plugin        → JS↔Java bridge
├── ArtemisHttpClient (NEW)                → HTTP client to 127.0.0.1:18888
├── UnifiedActionRouter (NEW)              → selects native vs Artemis per action
└── WebView (Capacitor)                    → UI + AI model integration

ArtemisHelper App (com.artemis.helper)
├── ArtemisAccessibilityService           → complex UI: element tap, scroll, dump
└── CommandServer (port 18888)             → HTTP/JSON-RPC endpoint
```

### 4.4 Execution Path Selection
| Action Type | Engine | Reason |
|-------------|--------|--------|
| Launch app by name | Native (PackageManager) | Faster, no helper needed |
| Return to Maya / Home / Back | Native (GLOBAL_ACTION) | Faster, in-process |
| Tap by coordinates | Native (dispatchGesture) | Faster, in-process |
| Click by text/ID | Native (AccessibilityNodeInfo) | Faster, in-process |
| Type text | Native (ACTION_SET_TEXT) | Faster, in-process |
| Dump UI hierarchy | Native (dumpScreen) | Faster, in-process |
| Complex multi-app workflow | Artemis (HTTP to helper) | When native insufficient |
| Verify foreground | Native (AccessibilityService) | Already tracking |

---

## 5. HOST-SIDE DEPENDENCIES (for initial setup)

| Dependency | Version | Purpose |
|------------|---------|---------|
| ADB (adb.exe) | Platform Tools | Install helper APK, push session token |
| Android SDK | API 34+ | Build tools (already available) |
| ArtemisAccessibilityHelper.apk | v6 (1.2.0) | Pre-built, at `packages/artemis-accessibility-helper/` |

### 5.4 Execution Limitations
1. **Token setup requires adb** — One-time: `adb shell am broadcast -a com.artemis.helper.SET_TOKEN --es token <random>`
2. **User must enable AccessibilityService** — Settings → Accessibility → Artemis Helper
3. **Loopback only** — Helper accepts connections from 127.0.0.1 only (Maya on same device = OK)
4. **No force-stop** — Android restriction, Maya correctly does not claim this
5. **Protected screens** — Some apps block accessibility (banking, password fields)

---

## 6. COMPATIBILITY VERDICT

**INTEGRATION FEASIBLE** — The Artemis helper APK can be installed alongside Maya. Maya can communicate with it via HTTP to localhost:18888 for complex UI automation, while retaining its own in-process AccessibilityService for simple actions. No existing Maya features need to be removed or replaced.
