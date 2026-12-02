import React, { useCallback, useState } from "react";
import {
  Home,
  ArrowLeft,
  Menu,
  Bell,
  ArrowUp,
  ArrowDown,
  ArrowLeft as ArrowLeftIcon,
  ArrowRight,
  Eye,
  ClipboardList,
  Play,
  StopCircle,
  Plus,
  X,
} from "lucide-react";
import {
  pressHome,
  pressBack,
  openRecents,
  openNotifications,
  scrollScreen,
  dumpScreenHierarchy,
  artemisSnapshot,
  artemisTap,
  artemisSwipe,
  artemisType,
  artemisGlobal,
  isNativeAndroid,
} from "../services/nativeBridge";

type ScreenControlAction =
  | "home"
  | "back"
  | "recents"
  | "notifications"
  | "scrollUp"
  | "scrollDown"
  | "scrollLeft"
  | "scrollRight"
  | "readScreen"
  | "snapshot"
  | "tapCenter"
  | "swipeUp"
  | "swipeDown"
  | "typeHello"
  | "globalBack";

interface ScreenControlButton {
  id: ScreenControlAction;
  label: string;
  icon: React.ElementType;
  color: string;
  hint?: string;
}

const CONTROL_BUTTONS: ScreenControlButton[] = [
  { id: "home", label: "Home", icon: Home, color: "bg-cyan-500", hint: "Home screen par jayein" },
  { id: "back", label: "Back", icon: ArrowLeft, color: "bg-blue-500", hint: "Peeche jayein" },
  { id: "recents", label: "Recents", icon: Menu, color: "bg-indigo-500", hint: "Haaliya apps" },
  { id: "notifications", label: "Notifications", icon: Bell, color: "bg-rose-500", hint: "Notifications kholein" },
  { id: "scrollUp", label: "Scroll Up", icon: ArrowUp, color: "bg-emerald-500", hint: "Screen upar scroll karein" },
  { id: "scrollDown", label: "Scroll Down", icon: ArrowDown, color: "bg-emerald-600", hint: "Screen neeche scroll karein" },
  { id: "scrollLeft", label: "Scroll Left", icon: ArrowLeftIcon, color: "bg-emerald-400", hint: "Screen baayein scroll karein" },
  { id: "scrollRight", label: "Scroll Right", icon: ArrowRight, color: "bg-emerald-300", hint: "Screen daayein scroll karein" },
  { id: "readScreen", label: "Read Screen", icon: Eye, color: "bg-violet-500", hint: "Screen ka UI hierarchy padhein" },
  { id: "snapshot", label: "Snapshot", icon: Play, color: "bg-amber-500", hint: "Screenshot lein" },
  { id: "tapCenter", label: "Tap Center", icon: Play, color: "bg-rose-600", hint: "Screen ke beech mein tap karein" },
  { id: "swipeUp", label: "Swipe Up", icon: ArrowUp, color: "bg-cyan-600", hint: "Screen par upar swipe karein" },
  { id: "swipeDown", label: "Swipe Down", icon: ArrowDown, color: "bg-cyan-700", hint: "Screen par neeche swipe karein" },
  { id: "typeHello", label: "Type Hello", icon: ClipboardList, color: "bg-indigo-600", hint: "Focused element mein type karein" },
  { id: "globalBack", label: "Global Back", icon: X, color: "bg-red-500", hint: "System back action" },
];

export function ScreenControlPanel({
  onClose,
  onActionComplete,
}: {
  onClose: () => void;
  onActionComplete?: (action: string, success: boolean) => void;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);

  const runAction = useCallback(async (action: ScreenControlAction) => {
    if (!isNativeAndroid()) {
      setStatus("Screen control sirf Android par available hai.");
      setTimeout(() => setStatus(null), 2500);
      onActionComplete?.(action, false);
      return;
    }

    setIsExecuting(true);
    setStatus(null);

    try {
      let success = false;
      let message = "";

      switch (action) {
        case "home":
          await pressHome();
          success = true;
          message = "Home screen par gaye hain.";
          break;
        case "back":
          await pressBack();
          success = true;
          message = "Peeche gaye hain.";
          break;
        case "recents":
          await openRecents();
          success = true;
          message = "Recents khole hain.";
          break;
        case "notifications":
          await openNotifications();
          success = true;
          message = "Notifications khole hain.";
          break;
        case "scrollUp":
          await scrollScreen("up");
          success = true;
          message = "Screen upar scroll ki hai.";
          break;
        case "scrollDown":
          await scrollScreen("down");
          success = true;
          message = "Screen neeche scroll ki hai.";
          break;
        case "scrollLeft":
          await scrollScreen("left");
          success = true;
          message = "Screen baayein scroll ki hai.";
          break;
        case "scrollRight":
          await scrollScreen("right");
          success = true;
          message = "Screen daayein scroll ki hai.";
          break;
        case "readScreen": {
          const elements = await dumpScreenHierarchy();
          success = elements.length > 0;
          message = `Screen read hui: ${elements.length} elements mile.`;
          break;
        }
        case "snapshot": {
          const result = await artemisSnapshot();
          success = result.success;
          message = result.success ? "Screenshot li gayi hai." : "Screenshot nahi li ja saki.";
          break;
        }
        case "tapCenter": {
          const result = await artemisTap(500, 500);
          success = result.success;
          message = result.success ? "Screen ke beech tap kiya hai." : "Tap nahi ho saka.";
          break;
        }
        case "swipeUp": {
          const result = await artemisSwipe(500, 700, 500, 300);
          success = result.success;
          message = result.success ? "Screen par upar swipe kiya hai." : "Swipe nahi ho saka.";
          break;
        }
        case "swipeDown": {
          const result = await artemisSwipe(500, 300, 500, 700);
          success = result.success;
          message = result.success ? "Screen par neeche swipe kiya hai." : "Swipe nahi ho saka.";
          break;
        }
        case "typeHello": {
          const result = await artemisType("Hello", false);
          success = result.success;
          message = result.success ? "Type kar diya hai." : "Type nahi ho saka.";
          break;
        }
        case "globalBack": {
          const result = await artemisGlobal("BACK");
          success = result.success;
          message = result.success ? "Global back kiya hai." : "Back nahi ho saka.";
          break;
        }
      }

      setStatus(message);
      onActionComplete?.(action, success);

      if (status) {
        setTimeout(() => setStatus(null), 2500);
      }
    } catch (error: any) {
      setStatus("Error: " + (error?.message || String(error)));
      onActionComplete?.(action, false);
      setTimeout(() => setStatus(null), 3000);
    } finally {
      setIsExecuting(false);
    }
  }, [onActionComplete]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-[#070b16] border border-white/20 rounded-3xl p-6 shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-bold text-white">Screen Control</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white text-2xl"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <p className="text-sm text-slate-400 mb-6">
          Poori screen control ke liye koi bhi action chunein. Yeh sirf Android device par kaam karega.
        </p>

        {status && (
          <div
            className={`mb-4 px-3 py-2 rounded-lg text-sm ${
              status.startsWith("Error")
                ? "bg-red-900/30 border border-red-500/30 text-red-300"
                : "bg-emerald-900/30 border border-emerald-500/30 text-emerald-300"
            }`}
          >
            {status}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          {CONTROL_BUTTONS.map((btn) => {
            const Icon = btn.icon;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => runAction(btn.id)}
                disabled={isExecuting}
                className={`flex flex-col items-center justify-center gap-1.5 p-2.5 rounded-xl border border-white/10 ${
                  btn.color
                } hover:${btn.color.replace("bg-", "hover:bg-")} transition-all active:scale-95 disabled:opacity-50 text-white`}
                title={btn.hint}
              >
                <Icon size={16} strokeWidth={2} />
                <span className="text-xs font-medium">{btn.label}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-6 pt-4 border-t border-white/10">
          <p className="text-xs text-slate-500 mb-3">
            Note: In permissions chahiye — Accessibility service aur SYSTEM_ALERT_WINDOW overlay.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-xl border border-white/20 text-sm text-slate-300 hover:bg-white/10 transition-all"
          >
            Band karein
          </button>
        </div>
      </div>
    </div>
  );
}
