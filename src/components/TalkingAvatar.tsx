import React, { useEffect, useRef, useState } from "react";
import idleImage from "../assets/character_full.png";
import talkingImage from "../assets/character_talk.png";
import idleVideo from "../assets/talking_Cut.mp4";
import talkingVideo from "../assets/talking.mp4";

export type CharacterSize = "compact" | "medium" | "large";
export type CharacterPhase = "idle" | "listening" | "processing" | "speaking";

export interface TalkingAvatarProps {
  isSpeaking?: boolean;
  isListening?: boolean;
  phase?: CharacterPhase;
  size?: CharacterSize;
  animationEnabled?: boolean;
}

const SIZE_HEIGHT: Record<CharacterSize, string> = {
  compact: "60vh",
  medium: "90vh",
  large: "100vh",
};

/* Video background matches page bg (#020b12) so edges blend in. */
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
}) => {
  const [videoFailed, setVideoFailed] = useState(false);
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const showVideo = animationEnabled && !videoFailed && !reducedMotion;

  const idleRef = useRef<HTMLVideoElement>(null);
  const talkingRef = useRef<HTMLVideoElement>(null);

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
        className={`pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[68%] max-w-[460px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[70px] transition-all duration-700 ${
          isSpeaking
            ? "scale-110 bg-cyan-400/25"
            : isListening
              ? "scale-105 bg-emerald-400/20"
              : "scale-100 bg-cyan-500/10"
        }`}
      />

      {/* Floor pool */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[18%] left-1/2 h-16 w-[60%] max-w-[380px] -translate-x-1/2 rounded-[100%] bg-cyan-400/10 blur-2xl"
      />

      <div
        className={`relative flex h-full w-full items-center justify-center ${
          animationEnabled && !isSpeaking ? "maya-float" : ""
        }`}
      >
        {!showVideo ? (
          <div
            className="flex aspect-[3/4] w-[52%] max-w-[280px] items-center justify-center rounded-[2rem] border border-cyan-300/20 bg-[#0a1222]/80 text-sm font-mono tracking-[0.3em] text-cyan-200/70 backdrop-blur-md"
            aria-label="Maya character unavailable"
          >
            MAYA
          </div>
        ) : (
          <div
            className={`maya-character relative flex items-end justify-center ${
              isSpeaking
                ? "maya-speaking-glow"
                : isListening
                  ? "maya-listening-glow"
                  : ""
            }`}
          >
            {/* PNG fallback — fades out when speaking so the talking video shows through */}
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

            {/* Idle breathing loop */}
            {showVideo && (
              <video
                ref={idleRef}
                src={idleVideo}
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
                src={talkingVideo}
                autoPlay
                muted
                loop
                playsInline
                preload="auto"
                aria-hidden="true"
                tabIndex={-1}
                onError={() => setVideoFailed(true)}
                style={{ maxHeight: SIZE_HEIGHT[size], ...VIDEO_STYLE }}
                className={`absolute bottom-0 left-1/2 -translate-x-1/2 h-auto w-auto max-w-[94vw] select-none object-contain transition-opacity duration-400 ${
                  isSpeaking ? "z-10 opacity-100" : "z-0 opacity-0"
                }`}
                {...legacyPlaysInline}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
};
