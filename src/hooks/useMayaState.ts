import { useCallback, useRef, useState } from "react";

export type MayaPhase = "idle" | "listening" | "processing" | "speaking";

export interface MayaController {
  phase: MayaPhase;
  isListening: boolean;
  isSpeaking: boolean;
  isProcessing: boolean;
  setPhase: (next: MayaPhase) => void;
  setListening: (listening: boolean) => void;
  setSpeaking: (speaking: boolean) => void;
  speakStart: () => void;
  speakEnd: () => void;
  listenStart: () => void;
  listenEnd: () => void;
}

/**
 * Minimal controller for Maya's avatar + audio states.
 *
 * - isListening  -> mic glow wave (pill mic pulses)
 * - isSpeaking   -> talking loop (gestures + lip-sync video) + head motion
 * - When speech finishes -> back to calm idle breathing loop
 */
export function useMayaState(): MayaController {
  const [phase, setPhaseState] = useState<MayaPhase>("idle");
  const phaseRef = useRef<MayaPhase>("idle");

  const setPhase = useCallback((next: MayaPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const setListening = useCallback((listening: boolean) => {
    setPhase(listening ? "listening" : "idle");
  }, []);

  const setSpeaking = useCallback((speaking: boolean) => {
    setPhase(speaking ? "speaking" : "idle");
  }, []);

  const speakStart = useCallback(() => setPhase("speaking"), []);
  const speakEnd = useCallback(() => setPhase("idle"), []);
  const listenStart = useCallback(() => setPhase("listening"), []);
  const listenEnd = useCallback(() => setPhase("idle"), []);

  return {
    phase,
    isListening: phase === "listening",
    isSpeaking: phase === "speaking",
    isProcessing: phase === "processing",
    setPhase,
    setListening,
    setSpeaking,
    speakStart,
    speakEnd,
    listenStart,
    listenEnd,
  };
}
