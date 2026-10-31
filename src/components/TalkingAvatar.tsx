import React, { useEffect, useRef, useState } from "react";
import type { Mood } from "../services/moodService";
import idleImage from "../assets/character_full.png";
import talkingImage from "../assets/character_talk.png";

export type CharacterSize = "compact" | "medium" | "large";
export type CharacterPhase = "idle" | "listening" | "processing" | "speaking";

export interface TalkingAvatarProps {
  isSpeaking?: boolean;
  isListening?: boolean;
  phase?: CharacterPhase;
  size?: CharacterSize;
  animationEnabled?: boolean;
  /** Drives the behind-light colour and the breathing tempo. */
  mood?: Mood;
}

const SIZE_HEIGHT: Record<CharacterSize, string> = {
  compact: "60vh",
  medium: "90vh",
  large: "100vh",
};

/** Behind-light hue per mood, so the stage reads Maya's tone at a glance. */
const MOOD_GLOW: Record<Mood, string> = {
  EXCITED: "bg-amber-400/30",
  STRESSED: "bg-rose-400/25",
  TIRED: "bg-indigo-400/25",
  CALM: "bg-emerald-400/25",
  NEUTRAL: "bg-cyan-500/15",
};

/** Breathing tempo per mood: a tired Maya visibly slows down. */
const MOOD_BREATH: Record<Mood, string> = {
  EXCITED: "2.2s",
  STRESSED: "2.6s",
  TIRED: "6.5s",
  CALM: "4.8s",
  NEUTRAL: "3.5s",
};

/* Video background matches page bg (#000000) so edges blend in. */
const VIDEO_STYLE: React.CSSProperties = {
  backgroundColor: "#000000",
};

const legacyPlaysInline = { webkitPlaysInline: "true" };

export const TalkingAvatar: React.FC<TalkingAvatarProps> = ({
  isSpeaking = false,
  isListening = false,
  phase = "idle",
  size = "medium",
  animationEnabled = true,
  mood = "NEUTRAL",
}) => {
  const [videoFailed, setVideoFailed] = useState(false);
  // Videos are large (~2.3 MB each); lazy-load them after mount so the app
  // opens instantly with the PNG instead of waiting on video downloads.
  const [idleVideoSrc, setIdleVideoSrc] = useState<string | null>(null);
  const [talkingVideoSrc, setTalkingVideoSrc] = useState<string | null>(null);
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const showVideo =
    animationEnabled && !videoFailed && !reducedMotion && !!idleVideoSrc && !!talkingVideoSrc;

  const idleRef = useRef<HTMLVideoElement>(null);
  const talkingRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!idleVideoSrc || !talkingVideoSrc) {
      const loadVideos = async () => {
        try {
          const [idleMod, talkingMod] = await Promise.all([
            import("../assets/talking_Cut.mp4"),
            import("../assets/talking.mp4"),
          ]);
          setIdleVideoSrc(String(idleMod.default));
          setTalkingVideoSrc(String(talkingMod.default));
        } catch {
          setVideoFailed(true);
        }
      };
      void loadVideos();
    }
  }, [idleVideoSrc, talkingVideoSrc]);

  useEffect(() => {
    if (!showVideo) {
      idleRef.current?.pause();
      talkingRef.current?.pause();
      return;
    }
    const idle = idleRef.current;
    const talking = talkingRef.current;

    if (isSpeaking) {
      if (talking) {
        try {
          talking.currentTime = 0;
        } catch {
          // ignore
        }
        void talking.play()?.catch(() => {});
      }
      idle?.pause();
    } else {
      talking?.pause();
      try {
        talking.currentTime = 0;
      } catch {
        // ignore
      }
      void idle?.play()?.catch(() => {});
    }
  }, [isSpeaking, showVideo]);

  return (
    <div
      className="relative flex h-full w-full items-center justify-center"
      data-testid="maya-character"
      data-phase={phase}
      role="img"
      aria-label="Maya"
    >
      {/* Soft light behind the character. */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[68%] max-w-[460px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[70px] transition-all duration-700 ${MOOD_GLOW[mood]} ${
          isSpeaking
            ? "scale-110"
            : isListening
              ? "scale-105"
              : "scale-100"
        }`}
      />

      {/* Floor pool */}
      <div
        aria-hidden="true"
        className="maya-floor-pool pointer-events-none absolute bottom-[18%] left-1/2 h-16 w-[60%] max-w-[380px] -translate-x-1/2 rounded-[100%] bg-cyan-400/10 blur-2xl"
      />

      <div
        className={`relative flex h-full w-full items-center justify-center ${
          animationEnabled && !isSpeaking ? "maya-float" : ""
        }`}
        style={{ animationDuration: MOOD_BREATH[mood] }}
      >
        {/* PNG is always shown immediately (172 KB); video overlays on top when ready. */}
        <img
          src={isSpeaking ? talkingImage : idleImage}
          alt=""
          draggable={false}
          decoding="async"
          style={{ maxHeight: SIZE_HEIGHT[size] }}
          className={`block h-auto w-auto max-w-none select-none object-contain transition-opacity duration-500 ${
            isSpeaking ? "opacity-0" : "opacity-100"
          }`}
        />

        <div
          className={`maya-character relative flex items-end justify-center ${
            isSpeaking
              ? "maya-speaking-glow"
              : isListening
                ? "maya-listening-glow"
                : ""
          }`}
        >
          {/* Idle breathing loop */}
          {showVideo && (
            <video
              ref={idleRef}
              src={idleVideoSrc}
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              aria-hidden="true"
              tabIndex={-1}
              onError={() => setVideoFailed(true)}
              style={{ maxHeight: SIZE_HEIGHT[size], ...VIDEO_STYLE }}
              className={`absolute bottom-0 left-1/2 -translate-x-1/2 h-auto w-auto max-w-none select-none object-contain transition-opacity duration-400 ${
                isSpeaking ? "z-0 opacity-0" : "z-10 opacity-100"
              }`}
              {...legacyPlaysInline}
            />
          )}

          {/* Talking loop — lip-sync + gestures from talking.mp4 */}
          {showVideo && (
            <video
              ref={talkingRef}
              src={talkingVideoSrc}
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              aria-hidden="true"
              tabIndex={-1}
              onError={() => setVideoFailed(true)}
              style={{ maxHeight: SIZE_HEIGHT[size], ...VIDEO_STYLE }}
              className={`absolute bottom-0 left-1/2 -translate-x-1/2 h-auto w-auto max-w-none select-none object-contain transition-opacity duration-400 ${
                isSpeaking ? "z-10 opacity-100" : "z-0 opacity-100"
              }`}
              {...legacyPlaysInline}
            />
          )}
        </div>
      </div>
    </div>
  );
};
