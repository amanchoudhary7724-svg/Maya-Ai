# Skill: UI/UX Pro Max

Use this for every screen, component, layout, style or interaction. Apply it
before writing markup — not as a review afterwards.

## Non-negotiables

- Design for the user's job. If a screen has two primary actions, it has none.
- Every state exists: empty, loading, partial, error, success, offline, long text,
  no permission. Build them, don't imagine them.
- Text contrast >= 4.5:1, UI borders/icons >= 3:1, focus ring >= 3:1 against both
  the control and the page.
- Touch targets >= 44x44 px. Keyboard reaches everything, in visual order.
- `prefers-reduced-motion` disables non-essential motion.
- Never convey meaning by color alone (add icon, label or pattern).

## Workflow (in this order)

1. **Job** — one sentence: who is here and what must they finish?
2. **Skeleton** — boxes and hierarchy before styling. Mobile first, then widen.
3. **Tokens** — pick spacing, type, color, radius, shadow, motion from the scales
   below. No one-off pixel values.
4. **States** — write the empty/loading/error copy before the happy path.
5. **Polish** — alignment, rhythm, hover/focus/active/pressed, transitions.
6. **Audit** — run the checklist at the bottom, in a browser, at 360/768/1440 px.

## Spacing & layout

- 4 px base grid; use 4, 8, 12, 16, 24, 32, 48, 64. Nothing between.
- Spacing encodes grouping: tight inside a group, generous between groups.
  If two blocks are equally spaced, they read as one block.
- Content max-width: 65-75ch for prose, 1200-1440 px for app shells.
- Breakpoints: 640 / 768 / 1024 / 1280. Fluid type with
  `clamp(min, preferred, max)` instead of per-breakpoint font sizes.
- Alignment beats decoration: one left edge for all text in a column.
- Prefer a single column on mobile. Horizontal scroll is a last resort, never
  for primary content.

## Typography

- UI family: one sans (system stack or the project's existing font). Max two
  families total, one weight range each.
- Scale (rem): 0.75 / 0.875 / 1 / 1.125 / 1.25 / 1.5 / 1.875 / 2.25.
- Body 16 px minimum; line-height 1.5 for body, 1.2 for headings, 1.4 for UI.
- Weights: 400 body, 500 emphasis, 600 headings/buttons. 700+ only for display.
- Numbers in tables/metrics use `font-variant-numeric: tabular-nums`.
- Sentence case for labels. Uppercase only for tiny badges, with letter-spacing.
- Truncate deliberately: `text-overflow: ellipsis` + `min-width: 0` on the flex
  child, or clamp to N lines. Never let text push a layout.

## Color

- Build semantic tokens first: `--bg`, `--surface`, `--border`, `--text`,
  `--text-muted`, `--accent`, `--danger`, `--success`, `--warning`.
  Components use tokens, never raw hex.
- 60-30-10: neutral background, surface, one accent. A second accent is a
  warning sign that the hierarchy is unclear.
- Off-black and off-white: `#0B0B0F`-ish and `#FAFAFA`-ish. Pure #000/#FFF is
  harsh and hides elevation.
- Elevation = border + subtle shadow, not a heavy drop shadow.
  `0 1px 2px rgb(0 0 0/.06), 0 8px 24px rgb(0 0 0/.12)`.
- Dark mode: raise surfaces with lightness, don't just invert. Test both.
- Accent used for the primary action and the active state only. Hover is a
  lightness step of the same hue, not a new color.

## Components

- Buttons: one primary per view; secondary = outline/ghost; destructive = danger
  color + confirmation. Label = verb ("Save key"), not "OK".
- Inputs: visible label (not placeholder-as-label), helper text, inline error
  below the field, `aria-invalid` + `aria-describedby`. Keep entered values on
  error.
- Loading: skeletons that match the final layout for content; a spinner only for
  actions under ~1 s. Never a blank screen.
- Empty state: what this is, why it's empty, one action to fix it.
- Errors: what happened, what to do next, in the user's language. No stack traces.
- Lists/tables: sticky header if scrollable, zebra or dividers, right-align
  numbers, one line per row at rest.
- Modals: only for a decision or a focused task. Escape closes, focus is trapped
  and restored, background scroll locked. Never stack modals.
- Icons: 1.5-2 px stroke, 16/20/24 px sizes, `aria-hidden` when decorative,
  `aria-label` or tooltip when icon-only.
- Toasts: non-blocking, auto-dismiss 4-6 s, never the only report of a failure.

## Motion

- 120-200 ms for micro (hover, press), 200-320 ms for enters/expands, 320-500 ms
  for full-screen or shared-element transitions.
- Ease out on enter, ease in on exit: `cubic-bezier(0.2, 0, 0, 1)`.
- Animate `transform` and `opacity` only. Never animate width/height/top/left.
- Motion explains a change (where did this come from, what did it become).
  Decorative idle animation must be slow and out of the reading path.
- Stagger list items by 20-40 ms, cap the total under 400 ms.

## Accessibility (ship-blocking)

- One `<h1>` per page, headings in order, landmarks (`header/nav/main/footer`).
- Every control has an accessible name. Icon buttons need `aria-label`.
- Focus visible on every interactive element; never `outline: none` without a
  replacement. `:focus-visible` for rings.
- Live regions (`aria-live="polite"`) for async status; `assertive` only for errors.
- Forms: `<label for>`, correct `type`/`inputmode`/`autocomplete`, Enter submits.
- Respect zoom to 200% without loss of content. No fixed heights on text blocks.
- Images: meaningful `alt`, or `alt=""` when decorative.

## Anti-patterns (do not ship)

- Centered everything, equal visual weight for unequal actions.
- Gray-on-gray body text, 12 px body copy, low-contrast placeholders.
- Placeholder used as the only label.
- Three accent colors, rainbow gradients behind content, glassmorphism on text.
- Spinner-only screens, layout shift when data arrives.
- Hover-only affordances; controls that appear only on hover on touch devices.
- Modal chains, blocking alerts, confirmations for reversible actions.
- Emoji as UI icons in production chrome.
- Copy that blames the user ("Invalid input") instead of explaining the fix.

## Stack defaults for this project

- React 19 function components; Tailwind v4 utilities; tokens as CSS variables in
  `src/index.css`; `lucide-react` icons; `motion/react` for animation.
- Utility class order: layout -> box model -> typography -> color -> state.
- Prefer composition over props soup; keep a component's markup readable in one
  screen.
- New visual value -> add a token, then use the token. No magic numbers.

## Final audit

Run in a browser at 360, 768 and 1440 px, in light and dark:

1. Can a new user finish the main job without instructions?
2. Tab through: is focus visible and in order? Can you escape every overlay?
3. Every interactive element >= 44 px and reachable?
4. Empty, loading, error and long-text states present and readable?
5. Contrast checked, not guessed?
6. Does anything move without `prefers-reduced-motion` respect?
7. Would this survive a screenshot review next to a best-in-class product?
