/**
 * Dual-state video avatar: a breathing idle loop and a talking loop stacked in
 * the same box. Speech toggles a cross-fade instead of swapping components, so
 * there is never a blank frame between states.
 */

import { useEffect, useRef } from "react";
import idleVideoSrc from "../assets/maya-idle.mp4";
import talkingVideoSrc from "../assets/maya-speaking.mp4";

export interface AvatarProps {
  isSpeaking: boolean;
  idleVideo?: string;
  talkingVideo?: string;
}

// object-contain keeps the full 3:4 frame (cap included) visible on tall
// phones; m-auto centers the max-height box instead of pinning it to the top.
// screen blend makes the video's near-black frame melt into the page colour;
// it lives on the video so the wrapper can carry the solid background.
const layer =
  "pointer-events-none absolute inset-0 m-auto block h-full w-full max-h-[88dvh] object-contain object-center mix-blend-screen transition-opacity duration-300";
const legacyPlaysInline = { "webkit-playsinline": "true" };

export default function Avatar({
  isSpeaking,
  idleVideo = idleVideoSrc,
  talkingVideo = talkingVideoSrc,
}: AvatarProps) {
  const idleRef = useRef<HTMLVideoElement>(null);
  const talkingRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const idle = idleRef.current;
    const talking = talkingRef.current;

    if (isSpeaking) {
      if (talking) {
        try {
          // Every reply starts from the neutral first pose.
          talking.currentTime = 0;
        } catch {
          // Metadata not ready; play() still starts at frame 0.
        }
        void talking.play()?.catch(() => {});
      }
      idle?.pause();
      return;
    }

    if (talking) {
      talking.pause();
      try {
        talking.currentTime = 0;
      } catch {
        // Metadata not ready.
      }
    }
    void idle?.play()?.catch(() => {});
  }, [isSpeaking]);

  return (
    <div
      className="pointer-events-none relative flex h-full w-full items-center justify-center overflow-hidden bg-[#08090c]"
      role="img"
      aria-label="Maya"
    >
      <video
        ref={idleRef}
        data-role="idle"
        src={idleVideo}
        className={`${layer} ${isSpeaking ? "z-0 opacity-0" : "z-10 opacity-100"}`}
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        {...legacyPlaysInline}
      />
      <video
        ref={talkingRef}
        data-role="talking"
        src={talkingVideo}
        className={`${layer} ${isSpeaking ? "z-10 opacity-100" : "z-0 opacity-0"}`}
        loop
        muted
        playsInline
        preload="auto"
        {...legacyPlaysInline}
      />
    </div>
  );
}
