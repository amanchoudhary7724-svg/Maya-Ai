/** Stage CSS: black background, starfield, character glow, dock styling. */
export const STAGE_CSS = `
/* Solid single color for video background and UI background — both match. */
.maya-bg {
  background: #000000;
}

/* Two dust layers drifting at different speeds, each twinkling on its own cycle. */
.maya-stars,
.maya-stars::before {
  position: absolute;
  inset: -18%;
  pointer-events: none;
  background-repeat: repeat;
  will-change: transform, opacity;
}
.maya-stars {
  background-image:
    radial-gradient(1.4px 1.4px at 26px 34px, rgba(224, 242, 254, 0.9), transparent),
    radial-gradient(1px 1px at 138px 92px, rgba(165, 243, 252, 0.7), transparent),
    radial-gradient(1.2px 1.2px at 244px 158px, rgba(255, 255, 255, 0.55), transparent),
    radial-gradient(1px 1px at 312px 46px, rgba(186, 230, 253, 0.55), transparent),
    radial-gradient(1px 1px at 72px 214px, rgba(103, 232, 249, 0.5), transparent);
  background-size: 360px 260px;
  opacity: 0.55;
  animation:
    maya-twinkle 7s ease-in-out infinite alternate,
    maya-drift 80s ease-in-out infinite alternate;
}
.maya-stars::before {
  content: "";
  background-image:
    radial-gradient(1px 1px at 60px 70px, rgba(255, 255, 255, 0.5), transparent),
    radial-gradient(1px 1px at 170px 30px, rgba(186, 230, 253, 0.4), transparent),
    radial-gradient(1.5px 1.5px at 100px 150px, rgba(103, 232, 249, 0.35), transparent),
    radial-gradient(1px 1px at 210px 190px, rgba(255, 255, 255, 0.3), transparent);
  background-size: 240px 200px;
  opacity: 0.4;
  animation:
    maya-twinkle 11s ease-in-out infinite alternate-reverse,
    maya-drift-slow 120s ease-in-out infinite alternate;
}
@keyframes maya-twinkle {
  0%, 100% { opacity: 0.32; }
  50% { opacity: 0.62; }
}
@keyframes maya-drift {
  from { transform: translate3d(-2%, -1%, 0); }
  to { transform: translate3d(2%, 1.5%, 0); }
}
@keyframes maya-drift-slow {
  from { transform: translate3d(1.5%, 1%, 0); }
  to { transform: translate3d(-1.5%, -1%, 0); }
}

/* Gentle breathing: vertical float plus a barely-there chest expansion. */
@keyframes maya-breathe {
  0%, 100% { transform: translateY(0) scale(1); }
  50% { transform: translateY(-4px) scale(1.006); }
}
.maya-float { animation: maya-breathe 3.5s ease-in-out infinite; }

.maya-character {
  filter:
    drop-shadow(0 0 12px rgba(34, 211, 238, 0.28))
    drop-shadow(0 16px 28px rgba(0, 0, 0, 0.55));
  -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 96%, transparent 100%);
  mask-image: linear-gradient(to bottom, #000 0%, #000 96%, transparent 100%);
}

/* Speaking: glow pulse on the behind-light (handled by .maya-speaking-glow on wrapper). */
@keyframes maya-speak-glow {
  0%, 100% {
    filter:
      drop-shadow(0 0 10px rgba(34, 211, 238, 0.3))
      drop-shadow(0 16px 28px rgba(0, 0, 0, 0.55));
  }
  50% {
    filter:
      drop-shadow(0 0 26px rgba(34, 211, 238, 0.62))
      drop-shadow(0 16px 28px rgba(0, 0, 0, 0.55));
  }
}
.maya-speaking-glow {
  animation: maya-speak-glow 1.8s ease-in-out infinite;
}

.maya-listening-glow {
  filter:
    drop-shadow(0 0 18px rgba(52, 211, 153, 0.45))
    drop-shadow(0 16px 28px rgba(0, 0, 0, 0.55));
}

/* Floating composer: dark glass, neon accent rim, soft outer bloom. */
.maya-dock {
  border: 1px solid rgba(0, 220, 255, 0.32);
  background: rgba(10, 25, 38, 0.85);
  box-shadow:
    0 0 15px rgba(0, 220, 255, 0.25),
    0 18px 45px -12px rgba(0, 0, 0, 0.85),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
}
.maya-mic,
.maya-send {
  background: linear-gradient(
    145deg,
    color-mix(in srgb, var(--accent-color, #22d3ee) 92%, #fff 8%),
    color-mix(in srgb, var(--accent-color, #22d3ee) 76%, #000 24%)
  );
  box-shadow:
    0 0 18px -2px color-mix(in srgb, var(--accent-color, #22d3ee) 60%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.4);
}
.maya-send:disabled {
  box-shadow: none;
}
@keyframes maya-mic-pulse {
  0%, 100% {
    box-shadow:
      0 0 0 0 rgba(34, 211, 238, 0.4),
      0 0 18px -2px rgba(34, 211, 238, 0.6),
      inset 0 1px 0 rgba(255, 255, 255, 0.4);
  }
  50% {
    box-shadow:
      0 0 0 9px rgba(34, 211, 238, 0),
      0 0 28px 2px rgba(34, 211, 238, 0.45),
      inset 0 1px 0 rgba(255, 255, 255, 0.4);
  }
}
.maya-mic-active { animation: maya-mic-pulse 1.8s ease-in-out infinite; }

@keyframes maya-wave {
  0%, 100% { transform: scaleY(0.35); }
  50% { transform: scaleY(1); }
}
.maya-wave span {
  display: block;
  width: 3px;
  height: 14px;
  border-radius: 999px;
  background: var(--accent-color, #22d3ee);
  transform-origin: bottom;
  animation: maya-wave 1s ease-in-out infinite;
}
.maya-wave span:nth-child(1) { animation-delay: 0s; }
.maya-wave span:nth-child(2) { animation-delay: 0.15s; }
.maya-wave span:nth-child(3) { animation-delay: 0.3s; }
.maya-wave span:nth-child(4) { animation-delay: 0.45s; }

/* Mood on screen: a colour wash toward the edges of the stage (clear in the
   middle so the character stays untouched), the floor pool hue, and how fast
   the speaking glow pulses. Driven by .maya-mood-* on the app root. */
.maya-mood-excited::after,
.maya-mood-flirty::after,
.maya-mood-caring::after,
.maya-mood-emotional::after,
.maya-mood-happy::after,
.maya-mood-sad::after,
.maya-mood-angry::after,
.maya-mood-playful::after,
.maya-mood-confused::after,
.maya-mood-stressed::after,
.maya-mood-tired::after,
.maya-mood-calm::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 40;
  pointer-events: none;
}
.maya-mood-excited::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(251, 191, 36, 0.16) 100%);
}
.maya-mood-flirty::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(236, 72, 153, 0.18) 100%);
}
.maya-mood-caring::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(244, 114, 182, 0.16) 100%);
}
.maya-mood-emotional::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(168, 85, 247, 0.16) 100%);
}
.maya-mood-happy::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(16, 185, 129, 0.16) 100%);
}
.maya-mood-sad::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(139, 92, 246, 0.16) 100%);
}
.maya-mood-angry::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(239, 68, 68, 0.18) 100%);
}
.maya-mood-playful::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(236, 72, 153, 0.16) 100%);
}
.maya-mood-confused::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(245, 158, 11, 0.16) 100%);
}
.maya-mood-stressed::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(244, 63, 94, 0.16) 100%);
}
.maya-mood-tired::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(99, 102, 241, 0.18) 100%);
}
.maya-mood-calm::after {
  background: radial-gradient(90% 75% at 50% 40%, transparent 42%, rgba(52, 211, 153, 0.12) 100%);
}

.maya-mood-excited .maya-floor-pool { background-color: rgba(251, 191, 36, 0.18); }
.maya-mood-flirty .maya-floor-pool { background-color: rgba(236, 72, 153, 0.16); }
.maya-mood-caring .maya-floor-pool { background-color: rgba(244, 114, 182, 0.14); }
.maya-mood-emotional .maya-floor-pool { background-color: rgba(168, 85, 247, 0.14); }
.maya-mood-happy .maya-floor-pool { background-color: rgba(16, 185, 129, 0.16); }
.maya-mood-sad .maya-floor-pool { background-color: rgba(139, 92, 246, 0.14); }
.maya-mood-angry .maya-floor-pool { background-color: rgba(239, 68, 68, 0.18); }
.maya-mood-playful .maya-floor-pool { background-color: rgba(236, 72, 153, 0.14); }
.maya-mood-confused .maya-floor-pool { background-color: rgba(245, 158, 11, 0.14); }
.maya-mood-stressed .maya-floor-pool { background-color: rgba(244, 63, 94, 0.16); }
.maya-mood-tired .maya-floor-pool { background-color: rgba(99, 102, 241, 0.18); }
.maya-mood-calm .maya-floor-pool { background-color: rgba(52, 211, 153, 0.14); }

.maya-mood-excited .maya-speaking-glow { animation-duration: 1.1s; }
.maya-mood-flirty .maya-speaking-glow { animation-duration: 1.3s; }
.maya-mood-caring .maya-speaking-glow { animation-duration: 3.0s; }
.maya-mood-emotional .maya-speaking-glow { animation-duration: 3.4s; }
.maya-mood-happy .maya-speaking-glow { animation-duration: 1.4s; }
.maya-mood-sad .maya-speaking-glow { animation-duration: 3.2s; }
.maya-mood-angry .maya-speaking-glow { animation-duration: 1.0s; }
.maya-mood-playful .maya-speaking-glow { animation-duration: 1.2s; }
.maya-mood-confused .maya-speaking-glow { animation-duration: 2.8s; }
.maya-mood-stressed .maya-speaking-glow { animation-duration: 1.3s; }
.maya-mood-tired .maya-speaking-glow { animation-duration: 3.4s; }
.maya-mood-calm .maya-speaking-glow { animation-duration: 2.6s; }

@media (prefers-reduced-motion: reduce) {
  .maya-wave span,
  .maya-mic-active { animation: none; }
  .maya-float,
  .maya-speaking-glow,
  .maya-stars,
  .maya-stars::before { animation: none; }
}
`;
