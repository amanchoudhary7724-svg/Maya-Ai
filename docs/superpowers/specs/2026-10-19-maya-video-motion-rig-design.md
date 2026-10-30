# Maya — Real Motion From The Reference Clip (design)

Date: 2026-10-19
Topic: drive the avatar's body from the motion actually measured in the reference
clip, instead of the current completely-still character.

## Intent

The app shows a still illustration with only the mouth moving. The reference clip
(`gemini_generated_video_3613fcbe.mp4`, 20.01 s, 1280x720, 24 fps) shows the same
character talking with real body motion: hands together in front, a wide arms-out
shrug, head sway, eyes closing. The user watched that clip and asked for the UI to
move like it — "same to same".

Shipping the clip's pixels is impossible, and that was measured, not assumed:

- Temporal-median background subtraction returns only the character's outline. Her
  torso sways, so `max over frames |frame - plate|` is large on every body pixel —
  the "this pixel showed the wall" test is useless.
- A hybrid matte (motion mask OR the existing cutout's alpha) leaves the character
  hollow: the sweater is gray 237 against a 233 wall. A threshold that keeps the
  sweater keeps the wall.
- The app's UI background is dark (`#0b031c`, `#0a0a0a`), so the clip's white room
  cannot ride along as a rectangle.

So the pixels stay the app's own `maya-character-cutout.png`. What comes from the
clip is **motion**, which is measurable: the hands separate by skin colour
(spike: a 105-160 px skin blob at 640x360, both hands located at frame 240, one hand
out at frame 420; gaps where the hands hide inside the sleeves).

## Goals

- Maya's head, torso and arms move while she speaks, driven by motion measured from
  the clip — never by a random number generator or a canned animation curve.
- Motion is a replay of a measured track, so the same reply moves identically twice.

## Non-goals

- No clip pixels in the UI. No new character art.
- No eye/eyelid animation (the clip closes its eyes at ~17 s; there is no lid
  artwork, and generating one is a separate art task).
- No change to lip-sync, the voice chain, or the mouth sprites.
- Nothing moves while Maya is idle or listening — the idle pose stays exactly the
  still cutout the app ships today.

## Constraints

- `maya-character-cutout.png` stays byte-identical. Motion is a render-time
  transform, never a re-export.
- The mouth overlay must keep working untouched: it is positioned by
  `MAYA_MOUTH_ANCHOR` against the character's box, so the character must keep
  occupying the same box.
- `prefers-reduced-motion: reduce` disables the rig (still cutout, as today).
- The custom-avatar path keeps rendering a plain `<img>`; the rig is for the
  built-in character only.
- Motion is hooked to the same start/end triggers as `visemeTrack`, so the
  `speechSynthesis` fallback (no real audio clock) leaves her still.
- Existing honest-docs rule: whatever ships, `character_layers/README.md` says what
  it does and does not do.

## Where the data actually is (verified 2026-10-19)

- `video_analysis/` (in-repo, gitignored) — `ref_headrel_x.npy`, `ref_headrel_y.npy`
  (head displacement **relative to torso**, phase correlation, 408 samples,
  t 3.000-19.958 s), `ref_tilt.npy`, `ref_mouth.npy`, `ref_facecy.npy`,
  `ref_time.npy`, plus `frame_<t>s.png` stills every 0.5 s and the analysis scripts.
- The **absolute** head track and the torso track were computed during earlier recon
  and printed but never saved.
- **No hand data and no hand-tracking script exists** in the repo or in Downloads.
  That spike lived in the OS temp dir and is not reproducible.
- The clip itself lives outside the repo, at
  `C:\Users\HP\Downloads\gemini_generated_video_3613fcbe.mp4`.

So the build step is a **from-scratch offline extractor**, not "convert what is
there". The `.npy` pair is useful only as a cross-check on the new head track.

## The parts

### 1. Motion track (build-time, offline)

`video_analysis/extract_motion.py` — takes the clip path as an argument (the clip is
deliberately NOT copied into the repo) and writes
`src/assets/motion/maya_motion.json`:

- `head`: per-frame `[dx, dy]` in cutout-canvas pixels — absolute head displacement
  (phase correlation against the first usable frame, plus the existing
  head-relative track as a sanity check).
- `sway`: per-frame whole-body `[dx, dy]` — the low-frequency part of the head
  track (moving average over ~0.5 s).
- `hands`: per-frame `{left:[x,y]|null, right:[x,y]|null}` in cutout-canvas pixels,
  from skin blobs below the face, gap-filled by linear interpolation over gaps under
  0.5 s; longer gaps stay `null` and the arm rests instead.
- **Stored as deltas from the track's first usable frame**, not absolute positions.
  The clip's rest pose (hands together in front) is not the cutout's rest pose (arms
  at her sides, one hand in a pocket), so an absolute anchor would drag sleeves
  across the torso.
- Resampled to a fixed 30 Hz timeline, rounded to 0.1 px.

**Track start = 3.0 s** (clip frame 72). The first ~2.5 s is a transition — the clip
opens on the character against black and settles into the white room. This matches
the existing measured `.npy` range. The script asserts the track has no jump larger
than 3 px between consecutive frames across the boundary; a failed assert means the
boundary moved and the number must be re-measured, not guessed.

### 2. Calibration: clip pixels to cutout-canvas pixels

Every measurement above starts in clip pixels; the rig needs cutout pixels. The only
stored relation is the mouth-sprite template match in
`src/assets/maya-mouth/meta.json` (scale 2.4, match score 0.93).

That relation is **approximate and must be re-measured**, not assumed: mapped
through it, the cutout's character bbox (x 485-1232, y 39-1748) lands at clip
x 490-802, y 14.6-727, while the observed figure in the clip runs roughly y 60-700 —
about 7% off, which at arms-out amplitude is the difference between a gesture and a
wobble.

The extractor therefore calibrates first: template-match a robust landmark (the
beanie/hair silhouette and the face box, both already isolated in
`src/assets/maya-mouth/meta.json`) between a still clip frame and the cutout, then
write the scale/origin into the same JSON. A rendered overlay check (cutout edges
over the clip frame) is part of the work, not an optional extra.

### 3. Rig (runtime)

`src/components/MayaRig.tsx` replaces the `<img>` with a `<canvas>` of the same box,
and draws the cutout through a coarse control mesh:

- Grid: start at 8 x 10 vertices over the cutout box; refine to 12 x 14 only if the
  sleeve visibly creases.
- Each vertex starts at its rest position and is displaced by a weighted sum of the
  three channels. Weights are static, authored once, in cutout coordinates:
  - head influence: 1.0 inside the head band, fading to 0 across the 69 px the head
    layer already overlaps the torso;
  - left/right arm influence: 1.0 inside a box around each sleeve, fading to 0
    before the torso centre line;
  - sway influence: 1.0 everywhere, small amplitude.
- Hand deltas carry a max-displacement clamp so a tracking outlier cannot tear the
  mesh.
- Triangles are drawn with the standard canvas technique: per-triangle `clip()` and
  an affine `setTransform` mapping the rest triangle onto the warped one.

### 4. Driver

`src/services/motionService.ts` owns the clock and exposes `sampleInto(anim)` so
`avatarAnimationController` can publish `motion` alongside `mouthOpen` and
`mouthShape`. The track plays from its start, once, at the audio clock — the same
clock the visemes use — so motion and mouth stay in step.

**End of track: no loop.** When the usable track runs out mid-reply, motion eases
back to rest over ~0.4 s and stays still. Looping would repeat the same shrug every
17 s, which reads as an animation glitch; freezing mid-pose reads as a broken
render. Easing to rest is the only ending that looks intentional and invents no
motion. (Flagged as a call, not a requirement — say the word if a long reply should
keep moving instead.)

## What changes in existing code

- `AvatarAnimValues` gains `motion`. The regression test that asserts it carries
  *exactly* `mouthOpen` and `mouthShape` must be updated — that assertion encoded the
  old "never moves" requirement, which this change replaces.
- `MayaCharacter.tsx` renders `<MayaRig>` instead of the `<img>`; `<MayaMouth>`
  stays on top, unchanged.
- `avatarAnimationController.ts` samples the motion track while speaking and honours
  `prefers-reduced-motion`.
- `character_layers/README.md` is updated: motion is now by request, from measured
  data, with its limitations named.

## Risks, named

- **Sleeve stretch.** At its widest the clip moves the hand ~147 px at 640 width
  (~23% of frame width, before calibration). A mesh warp of a white sleeve will
  stretch it; the elbow does not articulate. This is the main quality risk and the
  reason the mesh starts coarse — a coarse mesh spreads the stretch instead of
  tearing it.
- **Hand tracking gaps.** The hands vanish inside the sleeves for stretches of the
  clip. Interpolating across a long gap invents motion; gaps over ~0.5 s fall back
  to arm influence 0 (the arm simply rests) rather than guessing.
- **Calibration error compounds.** A wrong scale multiplies every amplitude. Hence
  the overlay check before any rig code is tuned.
- **Cost.** An 8x10 mesh is 128 clipped draws per frame; 12x14 is 264. Acceptable on
  desktop, unmeasured on low-end mobile; before/after measurement is part of the
  work.

## Left to the builder

- Exact influence-box coordinates (they follow from the cutout's measured
  landmarks, already in `character_layers/README.md`).
- Whether 8x10 is visually sufficient; the preference is coarse first.
- Whether the existing `ref_headrel_*` tracks can serve as the head channel with a
  torso track added back, or whether the extractor re-measures the absolute head
  track directly. Either is fine as long as the check against the saved pair passes.

## Order of work

The voice half of "video jaisi" is independent, much smaller, and already measured:
the free Gemini prebuilt voices sit at 168-195 Hz (Kore 168, Callirrhoe 169,
Zephyr 171, Aoede 174, Autonoe 183, Leda 195) against the clip's measured median F0
of 258 Hz, and the app's `AudioBufferSourceNode.playbackRate` resamples (pitch moves
with rate — verified in `audioUtils.ts` / `liveTtsService.ts`). So **Leda at ~1.32x**
lands at ~257 Hz, matching both the clip's brightness and its faster delivery. That
is deliberately NOT in this document; it ships as its own small change so a rig
problem cannot hold the voice hostage.

## As built (2026-10-19)

Shipped as `video_analysis/extract_motion.py` -> `src/assets/motion/maya_motion.json`
(408 samples, 24 fps, from 3.0 s) -> `src/services/motionService.ts` ->
`src/components/MayaRig.tsx`. Deviations from the plan above, each for a measured
reason:

- **24 fps, not 30 Hz.** The clip is 24 fps, so the track keeps its own rate and
  the sampler interpolates on the audio clock. Resampling to 30 Hz would have
  added no information.
- **The head channel was re-measured, not taken from `ref_headrel_*`.** Two
  patches are tracked: a loose head+shoulders patch (whole-body sway, low-passed
  0.5 s) and a tight beanie/forehead patch (the head's own motion); the head
  channel is their difference. Cross-checks against the earlier session's
  independent measurements passed: the calibration scale came out 2.4156 against
  the mouth sprite's 2.4, and the measured rest hand pose (523, 596) / (753, 592)
  at clip scale matches the hand spike's (532, 588) / (758, 588).
- **Hand reach is capped at 130 cutout px (`HAND_LIMIT`).** This is the one place
  "same to same" was not achievable: the clip's hands travel up to ~420 px because
  the reference arms bend at the elbow, and a mesh warp cannot bend an elbow — by
  ~130 px the sleeve is dragging the sweater's body along and folding it into a
  wedge (measured on an arm-level filmstrip before and after). Direction of every
  gesture is still the measured one; only the reach is capped. Lifting this cap
  needs segmented arms, which is manual work.
- **Cells overlap by 2.5 px.** Exact cell edges composited to ~75% alpha on shared
  edges and drew visible cracks across the sweater under load. The overlap removes
  them and costs a slight darkening of the antialiased silhouette (1.3% of
  subpixels off by >8/255 against a plain draw, mean 0.27%). 1 px was the worst of
  both worlds; the cracks were judged worse than the edge tint.
- **Voice shipped in the same pass:** `voiceForMode` -> Leda and the default
  speech rate -> 1.32x, with the Settings slider (0.5-2.0) still overriding —
  and now going through the same `playbackRate`, so it is the pitch control too.
- **Verified in the browser:** at rest the rig reproduces the artwork (mean diff
  0.27% of subpixels); while speaking, the canvas changes every sampled instant
  and the debug panel reports the measured channels. Headless verification needed
  a `requestAnimationFrame` shim because the automation tab reports
  `document.hidden` and never ticks rAF — that is a harness limitation, not app
  behaviour.

## As built, part 2 (2026-10-19): the life layer, and ending the session properly

Same pass, same character. Nothing about the layout, the art or the existing
voice pipeline was replaced; this adds what was missing and makes the lifecycle
reach the audio.

**Blinking and breathing** (`src/services/lifeService.ts`,
`src/components/MayaEyes.tsx`):

- The lid sprites are **real frames cut from the reference clip**, extracted by
  `video_analysis/extract_eyes.py`: `closed.png` is frame 66 (t=2.75 s,
  sclera-openness 0.0000, lid rows 19 of 34) and `half.png` is frame 70
  (t=2.92 s, 0.0029, 14 rows). Open frames measure 0.005-0.014 with 34 rows.
  The extractor gates every candidate on the sclera mask, so a yawing frame
  cannot slip in as a blink.
- Their **timing is generated on purpose** and is labelled as such: the clip's
  own blink schedule was not replayed, because she must also blink while
  silent and asleep. `LifeLayer` uses irregular gap tables (faster while
  speaking), a 150 ms down-hold-up blink, and a wake-up blink on request.
- `open` renders **nothing at all**, so at rest the artwork is untouched.
- **Breathing** is one slow sine on the chest band of the rig (4200 ms awake,
  7000 ms asleep, 7 cutout px ≈ 2 px on screen). Generated, and labelled.
- **Eye movement / gaze is NOT shipped, with evidence.** The clip's apparent
  look-aside is head *yaw*, not iris motion: measured iris offsets go in
  opposite directions (left ≈ -15 px, right ≈ +3 px). Replaying that as
  "gaze" would be dressing head rotation up as eye movement. A real gaze layer
  needs an iris layer over an inpainted sclera — a different job, not attempted.

**Sleep and session end now stop the audio** (`src/utils/audioUtils.ts`,
`src/App.tsx`): `stopSpokenAudio()` shuts the reply buffer, the browser
`speechSynthesis` fallback, the mouth and the viseme clock, and it resolves the
reply promise so the speaking chain cannot hang. It is called from the session
end and from all four Sleep paths. Sleep itself is part of the life layer: eyes
closed, breathing slowed, still visibly alive.

**Lip-sync re-anchoring** (`src/services/avatarAnimationController.ts`,
`visemeService.hold`): the viseme cursor walks on wall time, so an audible pause
inside a reply would run the words ahead of the voice. The controller measures
the quiet gap (amplitude < 0.02 for >= 250 ms, both from the real analyser) and
hands it back to the cursor, so the next word lands on the audio.

**Verified in the browser** (dev server, no API key — the live-API paths are
untestable without one): three natural blinks in 10 s at 897 / 4976 / 7855 ms,
matching the gap tables; the eye overlay mounted exactly during `half`/`closed`
and never while `open`; the closed-eye sprite composited over the artwork shows
no seam at 4x; the canvas hash changes as the breath moves; Sleep -> eyes closed,
overlay up, canvas still redrawing (breathing); Wake Up -> eyes open, overlay
gone, blinks resume. Console clean apart from the pre-existing favicon 404 and
the expected no-key Gemini error from the sleep voice feedback.

**Tests:** 125 passing (was 108): `lifeService.test.ts` (7),
`MayaEyes.test.tsx` (5), `visemeService.test.ts` +3 for the hold,
`stopAudio.test.ts` (2), and the controller's field-shape assertion updated.


## As built - belly, hands and lip-sync (round 2)

Every number below was measured in the running app (dev server, Playwright) or in
the reference clip itself, not estimated.

### Belly inflation - root cause and fix

The complaint was "the belly inflates while she talks". Measurements:

* Idle vs speaking, same belly crop: idle **0** pixel motion, speaking **7.15**
  - so nothing about the artwork was wrong, the motion was.
* Isolation test (two frames with the **same sway**, different hands) isolated the
  arm's contribution: the belly row moved **49.3** (left edge) / **53.3** (centre).
* The arm curve was near-singular: the rest arm is bent only 31 px, so a small
  hand move threw the elbow **163-487 px in a single 41.7 ms frame**, flipping
  side 9-11 times per clip. The sleeve mask was a *circle* of radius 110 around
  the arm axis, and the mesh column inside the sleeve carried weight 0.59 - so
  the torso edge was dragged by 0.47 x the arm delta (peak delta 238 px).

Fixes in src/components/MayaRig.tsx:

* rmBone: bend clamped to 60 px, and the elbow now always points away from the
  body (decided from the rest pose) - no more side flips.
* rmRig: new **inboard guard** (ARM_INBOARD 40 / ARM_INBOARD_SOFT 30). The
  arm's pull dies out before the sweater's body, so the sleeve moves and the
  torso does not.
* BREATH band fixed: the fade lives *inside* the band, so the old
  {500,700,200} peaked at weight **0.25** (breathing was effectively dead
  code, and raising its amplitude would have moved the belly first). Now
  {300,800,200} with BREATH_PX 4: the chest breathes, the abdomen does not.
* SWAY_GAIN 0.35 in motionService.ts - a sliding symmetric outline reads as a
  width change.

Measured after (same isolation test): belly left edge **49.3 -> 0.78** (63x),
centre **53.3 -> 6.91** (7.7x), hips **54.9 -> 1.67**. FPS 59, no streaks.

### Hands - "robotic" came from three separate bugs

* The hand disc (HAND_RADIUS 85) caught **no mesh vertex at all** (weight
  0.000, nearest vertex 97 px away), so the drawn hand travelled 34 px instead
  of the 130 px cap. Now HAND_RADIUS 130 / HAND_SOFT 70, and the cuff band runs
  to 	 = 1 instead of fading out at 0.98.
* The track is played back with linear interpolation, so every frame boundary was
  a direction change. motionService now pre-smooths sway/head/hands with one
  3-tap binomial pass - on the DELTAS, which are then re-integrated, because
  smoothing the positions also halves the speed and the clip's brisk gestures
  came out sluggish. Measured: jumps > 10 px per frame are now **6%** of
  frames, against **14-19%** in the reference clip.
* The body used the viseme clock, which is re-anchored on every pause - so the
  gestures replayed backwards before playing forward. The controller now keeps
  its own monotonic clock for the body.

### Reference clip vs the app's track

The stored maya_motion.json is a faithful measurement of the clip
(max |delta| **0.07 cutout px**; the clip maps to the cutout by
x = 2.4156*vid_x - 679.9, y = 2.4156*vid_y + 41.2). Everything that looks
different at runtime comes from HAND_LIMIT: the clip's reach is up to
**558-588 cutout px**, the cap is 130, and 49% of the frames are clipped. The
clip is at rest 55-61% of the time, the capped app 81-83%.

The cap cannot simply be raised: a flat cutout tears (holes appear in the
sweater) beyond roughly 400 px. Reproducing the clip's full amplitude needs the
sleeve to be a separate layer with an inpainted body behind it.

### Lip-sync - the viseme path ignored loudness

isemeIndex returned the viseme's own ladder position for any mouthOpen above
0.06, so a quiet syllable still showed the widest frame of the reference clip.
It is now capped by the amplitude ladder itself (Math.min(index,
plainIndex(mouthOpen))), and MOUTH_GAIN is 0.7.

Measured on **real Gemini TTS audio** through the app's own path (109 samples,
8.7 s): closed 69, slight 20, teeth 11, medium 4, round 4, **wide 1**; max
openness 0.656, average 0.132; the mouth reaches 0.475 within ~400 ms of the
audio starting, and is exactly 0 for the whole tail after the audio ends.

### Still open

* Finger and wrist articulation - impossible on a flat cutout; needs the sleeve
  as a separate layer with an inpainted body behind it.
* The clip's large arm sweeps (485-584 px) are capped at 400 px until that
  layer exists; 400 is 68-83% of the clip's reach and already matches the
  clip's gesture statistics (moving 60/67% vs 61/55%, path 71/95%,
  p90 speed 23/34 vs 33/35 px/frame).
* The reference clip's arm motion was captured at 24 fps; the app plays it at
  the same rate with a 3-tap smoother.

**Tests:** 136 passing (15 files).


## Sleeve layers (staged, not wired)

src/assets/maya-sleeve/ holds the sleeve split promised by the reference
clip: sleeve-left.png, sleeve-right.png (alpha, cut on the drawn armhole
stroke), ody-under-left/right.png (the torso fill behind each sleeve),
ody-minus-sleeve.png and manifest.json. The source artwork was not
touched (SHA256 F42C59AA..., mtime unchanged).

Verified: recomposing body + body-under + sleeve reproduces the original -
mean absolute difference 1.40 over the whole canvas, **0.0006 over the
original's opaque pixels**, 0 pixels lost opacity, sleeve RGB byte-identical.
Rotating each sleeve about its shoulder vacates 90,217 (left) / 71,826 (right)
pixels, of which 42,470 / 28,816 lie inside the body-under band, and **none
remain transparent** - so the split itself does not open holes.

Why they are not in the rig yet:

1. There is no drawn sleeve/torso seam to cut along - the armhole is a partly
   transparent shadow band, so the hidden torso had to be inferred from the
   clip.
2. The clip never exposes clean body behind either sleeve (the arms are bent
   in front of the body, never abducted; the hands never rise above chest
   height), so both body-under patches are partial fills with the clip's fold
   shading, which does not line up with this artwork's folds.
3. Hair crossing an arm stays on the body layer, so hair does not travel with
   the arm, and the right sleeve has a notch where a strand crossed it.
4. Each sleeve is one rigid piece with no elbow, so it can rotate and
   translate but not bend - which is exactly what the mesh rig already does,
   now that the elbow bend is clamped to 60 px.
5. The right hand is in the pocket in the artwork (only a skin sliver exists),
   so the right hand has no artwork to move.

Wiring them in now would trade an artifact-free render for shading seams at
the armhole without buying any amplitude the current rig does not already
reach (400 px, verified hole-free). The next real step is to split each sleeve
into an upper-arm and a forearm piece, re-derive the body fill from this
artwork rather than from the clip, and only then raise the cap to the clip's
full 558 px.
