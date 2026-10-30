import React, { useEffect, useRef, useState } from "react";
import { Mic, Send } from "lucide-react";

interface ControlDockProps {
  onSendMessage: (text: string) => void;
  onMicClick: () => void;
  statusText?: string;
  isListening?: boolean;
  isSpeaking?: boolean;
  /** True whenever the microphone is open (including while Maya speaks). */
  micActive?: boolean;
  /** Live speech-recognition text; mirrored into the composer while it arrives. */
  draftTranscript?: string;
}

/**
 * Floating composer: mic on the left corner, text input + send on the right corner.
 * Character above is untouched.
 */
export const ControlDock: React.FC<ControlDockProps> = ({
  onSendMessage,
  onMicClick,
  statusText = "Tap the mic or type below",
  isListening = false,
  isSpeaking = false,
  micActive = isListening,
  draftTranscript = "",
}) => {
  const [inputText, setInputText] = useState("");
  const lastDraft = useRef("");
  const inputRef = useRef(inputText);
  inputRef.current = inputText;

  useEffect(() => {
    if (draftTranscript) {
      if (draftTranscript !== lastDraft.current) setInputText(draftTranscript);
    } else if (lastDraft.current && inputRef.current === lastDraft.current) {
      setInputText("");
    }
    lastDraft.current = draftTranscript;
  }, [draftTranscript]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const text = inputText.trim();
    if (!text) return;
    onSendMessage(text);
    setInputText("");
  };

  const active = isListening || isSpeaking;

  return (
    <div className="fixed inset-x-0 bottom-0 z-20 w-full px-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-1">
      {/* Row: mic left, input+send right */}
      <div className="flex w-full items-end justify-between gap-3 max-w-4xl mx-auto">
        {/* Left: Mic button only */}
        <div className="flex items-end">
          <button
            type="button"
            onClick={onMicClick}
            aria-label={micActive ? "Stop listening" : "Talk to Maya"}
            aria-pressed={micActive}
            className={`maya-mic relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition-all active:scale-95 ${
              micActive ? "maya-mic-active" : ""
            }`}
          >
            {isListening && (
              <span
                aria-hidden="true"
                className="absolute inset-0 animate-ping rounded-full bg-cyan-300/25"
              />
            )}
            <Mic size={19} strokeWidth={2.2} className="relative" />
          </button>
        </div>

        {/* Right: Text input + send */}
        <div className="flex items-center gap-2 rounded-full bg-[#070b16]/80 border border-white/10 px-2 py-1 backdrop-blur-md min-w-[240px]">
          <form
            onSubmit={handleSubmit}
            className="flex w-full items-center gap-1"
          >
            <input
              type="text"
              value={inputText}
              onChange={(event) => setInputText(event.target.value)}
              placeholder="Talk to MAYA..."
              aria-label="Message Maya"
              data-testid="message-input"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="send"
              className="flex-1 bg-transparent px-2 py-1.5 text-sm text-slate-100 caret-cyan-300 placeholder:text-[#6b8299] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!inputText.trim()}
              aria-label="Send message"
              data-testid="send-button"
              className="maya-send flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition-all active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Send size={15} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
