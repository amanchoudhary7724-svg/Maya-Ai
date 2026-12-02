import { StrictMode, Component, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { voiceTelemetry } from "./services/voiceTelemetry";

// Expose for debugging
(window as any).voiceTelemetry = voiceTelemetry;

// Prevent benign ResizeObserver loop notifications from bubbling as uncaught window errors
window.addEventListener("error", (event) => {
  if (
    event.message?.includes("ResizeObserver loop") ||
    event.message?.includes("ResizeObserver loop completed with undelivered notifications") ||
    event.message?.includes("ResizeObserver loop limit exceeded")
  ) {
    event.stopImmediatePropagation();
    event.preventDefault();
  }
});

// Last line of defence: a render error in one panel should never leave the
// user staring at a blank page.
class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  // React's own types are not a dependency here, so declare the field the
  // runtime class already inherits.
  declare props: Readonly<{ children: ReactNode }>;
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: unknown) {
    console.error("Maya UI crashed:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-black text-white p-8 text-center">
          <h1 className="text-lg font-semibold">Maya hit a snag</h1>
          <p className="text-sm text-white/60 max-w-md break-words">{this.state.error.message}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-xl bg-white/10 border border-white/15 text-sm hover:bg-white/15"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
