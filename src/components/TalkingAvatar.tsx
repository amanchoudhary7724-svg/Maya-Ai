import React, { useEffect, useRef, useState } from "react";
import type { Mood } from "../services/moodService";
import idleVideoSrc from "../assets/maya_idle.mp4";
import normalVideoSrc from "../assets/maya_talking_normal.mp4";
import characterPosterSrc from "../assets/character_talk.png";

export type CharacterSize = "compact" | "medium" | "large";
export type CharacterPhase = "idle" | "listening" | "processing" | "speaking";

export interface TalkingAvatarProps {
  isSpeaking?: boolean;
  isListening?: boolean;
  phase?: CharacterPhase;
  size?: CharacterSize;
  animationEnabled?: boolean;
  /** Drives the behind-light colour and atmosphere. */
  mood?: Mood;
  mouthAmplitude?: number;
  /** Latest AI response text for sentiment/praise analysis. */
  currentText?: string;
}

const PRAISE_KEYWORDS = [
  "wah",
  "bahut badhiya",
  "shabash",
  "shaabaash",
  "great",
  "amazing",
  "proud",
  "fantastic",
  "awesome",
  "excellent",
  "bohot badhiya",
  "mast",
  "shandaar",
  "badhai",
  "congrats",
  "congratulations",
  "superb",
  "kamaal",
  "bravo",
];

function detectPraiseSentiment(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  return PRAISE_KEYWORDS.some((keyword) => lower.includes(keyword));
}

export const TalkingAvatar: React.FC<TalkingAvatarProps> = ({
  isSpeaking = false,
  isListening = false,
  phase = "idle",
  size = "large",
  animationEnabled = true,
  mood = "NEUTRAL",
  mouthAmplitude = 0,
  currentText = "",
}) => {
  const idleVideoRef = useRef<HTMLVideoElement>(null);
  const normalVideoRef = useRef<HTMLVideoElement>(null);
  const praiseVideoRef = useRef<HTMLVideoElement>(null);

  const [activeVideo, setActiveVideo] = useState<"idle" | "normal" | "praise">("idle");
  const isPraise = detectPraiseSentiment(currentText);
  const speakingState = Boolean(isSpeaking || phase === "speaking");

  // Manage play/pause and looping across all preloaded videos
  useEffect(() => {
    const idleEl = idleVideoRef.current;
    const normalEl = normalVideoRef.current;
    const praiseEl = praiseVideoRef.current;

    if (!idleEl || !normalEl || !praiseEl) return;

    idleEl.muted = true;
    normalEl.muted = true;
    praiseEl.muted = true;

    if (!speakingState) {
      // Maya is silent / idle: pause all videos and reset to currentTime = 0
      idleEl.pause();
      idleEl.currentTime = 0;
      normalEl.pause();
      normalEl.currentTime = 0;
      praiseEl.pause();
      praiseEl.currentTime = 0;
      setActiveVideo("idle");
      return;
    }

    // Maya is speaking: play appropriate video
    if (isPraise) {
      setActiveVideo("praise");
      praiseEl.currentTime = 0;
      praiseEl.play().catch(() => {});
      idleEl.pause();
      normalEl.pause();
    } else {
      setActiveVideo("normal");
      normalEl.currentTime = 0;
      normalEl.play().catch(() => {});
      idleEl.pause();
      praiseEl.pause();
    }
  }, [speakingState, isPraise]);

  return (
    <div
      className="absolute inset-0 w-full h-full overflow-hidden bg-[#041326] flex items-center justify-center"
      data-testid="maya-character"
      data-phase={phase}
    >
      {/* Maya character image for screen readers and test accessibility */}
      <img
        src={characterPosterSrc}
        alt="Maya"
        aria-label="Maya"
        className="absolute inset-0 w-full h-full object-cover opacity-0 pointer-events-none"
      />

      {/* 1. maya_idle.mp4 */}
      <video
        ref={idleVideoRef}
        src={idleVideoSrc}
        loop
        muted
        playsInline
        preload="metadata"
        className={`absolute inset-0 w-full h-full object-cover landscape:object-contain object-center transition-opacity duration-300 ${
          activeVideo === "idle" ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"
        }`}
      />

      {/* 2. maya_talking_normal.mp4 */}
      <video
        ref={normalVideoRef}
        src={normalVideoSrc}
        loop
        muted
        playsInline
        preload="none"
        className={`absolute inset-0 w-full h-full object-cover landscape:object-contain object-center transition-opacity duration-300 ${
          activeVideo === "normal" ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"
        }`}
      />

      {/* 3. maya_talking_praise.mp4 */}
      <video
        ref={praiseVideoRef}
        src={normalVideoSrc}
        loop
        muted
        playsInline
        preload="none"
        className={`absolute inset-0 w-full h-full object-cover landscape:object-contain object-center transition-opacity duration-300 ${
          activeVideo === "praise" ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"
        }`}
      />

      {/* Subtle bottom gradient overlay */}
      <div className="absolute inset-0 pointer-events-none bg-gradient-to-t from-[#041326]/60 via-transparent to-transparent z-20" />
    </div>
  );
};