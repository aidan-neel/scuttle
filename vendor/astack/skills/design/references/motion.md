# Motion

Motion is part of the product, not decoration. The default style's captions show it matters ("idea → design → animation", "micro-interactions throughout") but publish no curve values. Every number here is [expert]: Motion docs, Apple's fluid-interface talks, and Emil Kowalski, whose [skills](https://github.com/emilkowalski/skills) (MIT) are adapted here for the tool ladder, gestures, physics, and performance. When the [style spec](style-spec.md) sets a motion character (static, calm, snappy, or playful) or the project has its own motion language, match it except where a rule below prevents a real defect: keyboard actions, ease-in on enter, interruptibility, reduced motion, and performance hold in every style.

Several elements moving on one event (a stagger, a hero reveal, a view swap, a multi-step flow) follow [choreography.md](choreography.md).

## Should it animate?

Answer these in order before you write any animation.

1. **How often will people see it?**

   | Frequency | Decision |
   |---|---|
   | 100+ times a day (keyboard shortcuts, palette toggle) | No animation. |
   | Tens of times a day (hover, list navigation) | Remove it, or keep it under 150ms of opacity or color. |
   | Occasional (modals, drawers, toasts) | Standard animation. |
   | Rare (onboarding, celebrations) | Room for delight. |

   Never animate keyboard-initiated actions. They repeat hundreds of times and animation makes them feel slow.

2. **What is it for?** Spatial consistency (a toast leaves the way it came), state indication, explanation, feedback (a press scales down), or preventing a jarring change. "It looks cool" on something seen often is not a purpose. Data the user is reading or acting on doesn't move for style.

3. **Which easing?** Entering or reacting: ease-out. Moving or morphing on screen: ease-in-out. Hover and color: ease. Constant motion (progress, marquee): linear. Never ease-in on UI, because it delays the first movement, the moment the eye watches most. Built-in CSS curves are too weak. Use the tokens.

4. **How fast?** Under 300ms for UI. Modals, drawers, sheets, and toasts are the exceptions, up to 500ms. Exits about 60–75% of the enter.

5. **Which tool?** The cheapest one that expresses it, in this order:

   | Tool | Use it for |
   |---|---|
   | CSS transition | State changes, hover, press, anything that must retarget mid-flight |
   | `@starting-style` | Entry without JS. Fallback: a `data-mounted` attribute set after mount |
   | CSS animation | One-shot sequences: a loader, a first entrance |
   | WAAPI (`element.animate()`) | Programmatic control at CSS cost, with no library |
   | Motion | Real springs, layout and shared-element animation, exit animation on unmount, gestures |

   A hover or a fade never needs a library. For a toast, drawer, or command menu, reach for the library in [components.md](components.md#libraries) before hand-rolling one.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | Default for enter, hover, press, popovers |
| `--ease-in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` | Elements moving or morphing on screen |
| `--ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` | Sheets and drawers (iOS-like) |
| `ease` | `cubic-bezier(0.25, 0.1, 0.25, 1)` | Slower, elegant toasts |

| Duration | ms | Examples |
|---|---|---|
| instant | 100 | Color and background hover, checkbox tick |
| fast | 150 | Press, tooltip, focus ring, exits |
| base | 200 | Popover and dropdown enter, tab switch, toggle |
| moderate | 250–300 | Modal enter, accordion, layout shifts |
| slow | 350–500 | Sheets, toasts, page transitions, hero reveals |
| showcase | 600–1200 | Marketing choreography, illustration loops |

## Springs

Use springs for anything gesture-driven or interruptible. They carry velocity and retarget smoothly. Motion supports duration springs (`visualDuration` + `bounce`) and physics springs (`stiffness`, `damping`, `mass`, which override bounce).

```ts
export const spring = {
  snappy: { type: "spring", visualDuration: 0.2, bounce: 0 },    // press, toggles, popovers
  smooth: { type: "spring", visualDuration: 0.3, bounce: 0 },    // modals, layout, tabs, indicators
  gentle: { type: "spring", visualDuration: 0.45, bounce: 0 },   // entering cards and panels
  fling:  { type: "spring", visualDuration: 0.4, bounce: 0.2 },  // release after a drag or flick, seeded with velocity
  bouncy: { type: "spring", visualDuration: 0.4, bounce: 0.3 },  // rare celebrations, only when the style spec opts in
  sheet:  { type: "spring", stiffness: 400, damping: 40 },       // drag-release sheets
  layout: { type: "spring", stiffness: 500, damping: 45 },       // layoutId pills and indicators
} as const;
```

**Bounce is 0 by default.** A spring gets bounce up to 0.2 only when a gesture carried momentum into it, such as a flick or a drag release. A rare one-off celebration goes up to 0.3, only when the style spec opts in. The same sheet closed by a button gets bounce 0, because no force was applied. Within those limits, smaller elements need slightly more bounce to read the same. Apple's equivalent is a damping ratio of 1.0 by default and about 0.8 after momentum: move 1.0 with a 0.4s response, rotate 0.8 at 0.4s, a sheet 0.8 at 0.3s. A spring that feels wrong usually needs more damping. Without JS, Motion can emit a spring as a CSS `linear()` easing.

## Enter and exit

| Element | Enter | Exit |
|---|---|---|
| Page section | `opacity 0→1, y 12→0`, optional blur 4px→0, 400ms ease-out | none |
| List item | `opacity 0, y 6` → rest, smooth spring | `opacity 0, scale .98`, 150ms |
| Popover, menu | `opacity 0, scale .96, y -4` → rest, 200ms, from the trigger | `opacity 0, scale .98`, 120ms |
| Modal | overlay fade 200ms, panel `scale .96, y 8` → rest, smooth spring, from center | 150ms |
| Toast | `opacity 0, y 100%` → rest, 400ms `ease` as a transition with `@starting-style` | the same 400ms `ease`, back out its entry edge |
| Tooltip | 400–600ms delay the first time, then instant for neighbors; `opacity, scale .97`, 125ms | 80ms |
| Sheet | `y 100%→0`, 500ms `--ease-drawer` | 300ms, same curve |
| Small floating drawer | `transform` and backdrop `opacity`, 200ms `cubic-bezier(0.165, 0.84, 0.44, 1)` | same |

- **Never scale from 0.** Start at 0.95 or more, with opacity. Nothing real appears from nothing.
- **Origin-aware popovers.** `transform-origin` at the trigger (`var(--radix-popover-content-transform-origin)`, `var(--transform-origin)` in Base UI). Modals stay centered.
- **Exits are softer.** A small fixed `translateY` (about 8–12px), not the full height. Shorter than the enter. A toast is the exception: it leaves the way it came.
- **The 500ms sheet curve fits a full-width sheet attached to the screen edge.** A drawer that floats free of the edge takes the 200ms row.
- **Neighbor tooltips skip the delay and the animation.** Once one is open, set `data-instant` on the next (Base UI does) and zero its transition:

  ```css
  .tooltip { transition: transform 125ms var(--ease-out), opacity 125ms var(--ease-out); transform-origin: var(--transform-origin); }
  .tooltip[data-starting-style], .tooltip[data-ending-style] { opacity: 0; transform: scale(0.97); }
  .tooltip[data-instant] { transition-duration: 0ms; }
  ```

- **Text swaps** (button labels, states): `AnimatePresence mode="popLayout"`, in from `opacity 0, y 6, blur 2px`, out to `y -6`, about 200ms.
- **Contextual icon swaps** (copy → check, play → pause): crossfade with opacity, scale 0.25→1, and blur 4px→0 on a 0.3s spring with no bounce. Without Motion, keep both icons in the DOM, one absolutely positioned, and crossfade with CSS transitions.
- **Skip the first-render animation** on stateful toggles with `AnimatePresence initial={false}`. Keep it on intentional page entrances.
- **Blur masks a rough crossfade.** A 2px blur during the swap blends two states into one. Keep animated blur under 20px, as it costs a lot in Safari.
- **Translate in percentages.** `translateY(100%)` moves an element by its own height at any size, which is how toasts and drawers position themselves. Prefer it to hardcoded pixels.

## clip-path

`clip-path: inset(top right bottom left)` eats into the element from each side, animates cheaply, and needs no extra layout.

- **Reveal:** `inset(0 0 100% 0)` to `inset(0 0 0 0)` when an image enters the viewport, once (`useInView` with `{ once: true, margin: "-100px" }`).
- **Hold to confirm:** a colored overlay at `inset(0 100% 0 0)` goes to `inset(0 0 0 0)` over 2s `linear` while held and snaps back in 200ms `--ease-out` on release, with `scale(0.97)` on the button.
- **Tabs with a clean color change:** duplicate the tab list, style the copy as active, and clip the copy so only the active tab shows. Animate the clip on change. Timing separate color transitions never matches it.
- **Comparison slider:** stack two images and clip the top one with `inset(0 50% 0 0)`, moving the right inset with the drag.

## Layout animation

- Motion's `layout` on elements whose size or position changes, `layoutId` for shared elements (active pills, tab underlines, card-to-detail morphs). `layout="position"` on text to avoid squash.
- Height to auto: Motion `height: "auto"`, CSS `interpolate-size: allow-keywords`, or a grid going `grid-template-rows: 0fr → 1fr`.
- When the main thread will be busy (a route change), prefer a CSS transition. JS layout animation drops frames under load.

## Gestures

- Gate hover effects behind `@media (hover: hover) and (pointer: fine)`. Touch fires hover on tap. The rest of the touch platform layer is in [mobile-web.md](mobile-web.md).
- Press feedback starts on pointer-down: `scale(0.97)` for buttons (0.95–0.98, never smaller), 0.98 for large cards. Spring back.
- For a sheet or drawer, use a library: Base UI's Drawer, or keep Vaul when the project already has it. It handles momentum, overlay progress, velocity dismissal, focus trapping, and Esc. Build the gesture yourself only when no library covers it, such as custom swipe cards.

### Track, then release

Every gesture has two phases. Mixing them is the most common reason a gesture feels wrong.

- **Track, while the pointer is down.** Position maps 1:1 to the pointer, with no easing, duration, or spring. Drive it from a motion value or a direct `transform` write, never React state. Keep the offset from where the user grabbed, capture the pointer, and ignore extra touch points once the drag starts. Wait for about 10px of movement before committing to a direction, and detect competing gestures in parallel until intent is clear. Past a boundary, resist instead of stopping (Motion `dragElastic` about 0.2, or the rubber-band formula below).
- **Release, once it lifts.** A spring seeded with the release velocity finishes the motion, or a CSS transition when the component is CSS-only. Never a keyframe on anything a gesture can touch, because keyframes restart from zero and can't be caught. Dismiss on distance (40–50% of travel) or velocity: a flick above about 0.11 px/ms, or Motion `velocity.y > 500`, dismisses at any distance. A snap-back below the threshold is fast. Bounce belongs here, and otherwise only on a celebration the spec opted into.
- **Linked values derive from the drag.** `useTransform(y, [0, drawerHeight], [1, 0])` for the overlay keeps it exactly as faded as the drawer is dismissed, mid-gesture and on reversal. Two separate animations drift apart.
- **No transition while the finger is down.** `.DrawerPopup[data-swiping] { transition: none; }`, or the drawer trails the finger.
- **Interactive children don't start a drag.** Mark them `data-base-ui-swipe-ignore`, set to `x` on a row that scrolls horizontally so vertical drags still move the drawer. In Vaul the attribute is `data-vaul-no-drag`.
- **Dismiss along the entry axis.** A toast that rose from the bottom swipes down.
- **Hold is asymmetric.** `linear` while held, since it shows time passing (hold-to-delete takes 2s). The cancel snaps back in 200ms `--ease-out`.
- **Interrupt from the current value.** A sheet caught mid-close follows the finger. Start every new animation from the on-screen value, carry velocity through a reversal, and run separate X and Y springs for 2D motion.

```tsx
const y = useMotionValue(0);
<motion.div drag="y" style={{ y }} dragConstraints={{ top: 0 }} dragElastic={0.2} dragMomentum={false}
  onDragEnd={(e, info) => {
    if (info.offset.y > threshold || info.velocity.y > 500) dismiss();
    else animate(y, 0, { type: "spring", duration: 0.5, bounce: 0.2, velocity: info.velocity.y });
  }} />
```

`dragMomentum` is on by default, which suits a flung card. Turn it off when the release hands off to its own spring, as here.

### Physics

From Apple's *Designing Fluid Interfaces*:

- **Momentum projection.** Snap to the point nearest where the flick is going, not where it let go: `projected = current + (v / 1000) * d / (1 - d)`, with `v` in px/s and `d = 0.998` (0.99 for snappier). Pick the snap point nearest `projected`, then hand off the velocity.
- **Rubber band.** Past a bound, the element follows less the further it goes: `(o * dim * c) / (dim + c * |o|)`, with overshoot `o`, the dimension `dim`, and `c = 0.55`.
- **Velocity handoff.** An API that wants relative velocity takes `v / (target - current)`. Motion's `velocity` option takes raw px/s.

### Reduced motion on gestures

Tracking stays, because the user makes that motion. Flings, bounce, and decoration around the gesture go. On release, settle with a short opacity or position change.

## Interruptibility

Use CSS transitions or Motion for state changes. They retarget mid-flight. Keyframes restart from zero, so keep them for one-shot sequences (a loader, a first entrance). Rapidly toggling anything must never jump or queue.

## Stagger and scroll

- Groups follow [choreography.md](choreography.md): one entrance per container, 30–80ms between items ordered by importance and not uniform, the total at or under 300ms, simultaneous simpler exits, and no stagger on frequent or keyboard-opened UI. Stagger only the first reveal, never a data refresh, and never block input while it plays.
- Reveal on scroll once (`viewport={{ once: true, amount: 0.3 }}`), for hero-level content only.
- Parallax at most ±40px, never on body text.
- A sticky header goes from transparent to `bg/80` plus `backdrop-blur(12px)` and a hairline after 8px of scroll.
- Looping illustrations (Rive, Lottie) pause offscreen and under reduced motion.

## Reduced motion

Reduced motion means fewer and gentler animations, not none. Keep opacity and color fades that aid comprehension. Remove movement, scale, parallax, and autoplay.

```tsx
<MotionConfig reducedMotion="user">{children}</MotionConfig>
```

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important;
    transition-duration: .01ms !important; scroll-behavior: auto !important; }
  .fade-ok { transition: opacity 150ms linear !important; }
}
```

Or make movement opt-in with `@media (prefers-reduced-motion: no-preference)`. For custom logic, `useReducedMotion()` and swap `x: "-100%"` for `x: 0`. Motion is never the only signal of a state change.

Two more preferences ship with any translucent or low-contrast surface:

```css
@media (prefers-reduced-transparency: reduce) { .toolbar { background: var(--bg); backdrop-filter: none; } }
@media (prefers-contrast: more) { .toolbar { background: var(--bg); box-shadow: 0 0 0 1px var(--border-strong); } }
```

Avoid full-viewport moving backgrounds, slow loops near one cycle per 5s, and abrupt brightness jumps on a theme change.

## Performance

At 60Hz the browser has 16.7ms per frame. At 120Hz, now most phones and many laptops, it has 8ms. Design against 8ms.

| Tier | Properties | Cost |
|---|---|---|
| Composite only | `transform`, `opacity` | Cheapest. Promoted to their own layer |
| Paint and composite | `box-shadow`, `border-radius`, `color` | A redraw every frame |
| Layout, paint, and composite | `width`, `height`, `padding`, `margin`, `top`, `left`, `border-width` | One growing element can move everything around it |

- Animate `transform` and `opacity`. `clip-path`, a light `filter: blur`, and accordion height are the accepted exceptions. Grow with `scale()`, move with `translate()`, hide with `opacity` then `visibility: hidden`. A sidebar animating `margin-left` re-lays out the page beside it every frame, and `translateX` doesn't.
- To animate a shadow, fade a pseudo-element's opacity, or animate `filter: drop-shadow()`, which Chrome composites. Measure it in other engines.
- Never `transition: all`, including Tailwind's bare `transition`. Name the properties.
- Motion 14.2 and later run the `x`, `y`, `scale`, and `rotate` shorthands on HTML elements as one hardware-accelerated `transform` through WAAPI, and hand off `opacity`, `transform`, `clip-path`, and `filter` the same way. `layout`, `layoutId`, `onUpdate`, `transformTemplate`, inertia, and values driven every frame by a motion value (drag, `useTransform`) stay on the main thread in every version. Before 14.2, the shorthands run on the main thread, so upgrade or animate the full `transform` string.
- Motion that plays while the page is busy (a route change, a fetch, hydration) belongs in CSS or WAAPI. A shared-layout tab indicator that animates during navigation drops frames, and a CSS animation doesn't.
- Never `setState` per frame in a hand-rolled animation. Write `ref.current.style.transform`, or set a motion value. Look for state updates inside `requestAnimationFrame`, pointer, scroll, and drag handlers.
- Don't update an inherited CSS variable on a container every frame. Every descendant recalculates, so a drag slows as content grows. Set `transform` on the element itself.
- `backdrop-filter` and large blurs are expensive. Keep them small and few.
- `will-change` comes last: only on transform, opacity, or filter, only on the element that animates, and only once you see a 1px shift or measured dropped frames.
- Confirm with a recording: the Performance panel for dropped frames and long tasks. Profile on a real mid-range phone over remote debugging. Desktop CPU throttling models a slow CPU, not a weak GPU or a small memory budget, so a 4× throttle pass is a first check, not proof. No layout shift from animation.

## Debugging

Play animations at 10% speed or frame by frame in the browser's animations panel. Look for two states visibly overlapping in a crossfade, abrupt starts or stops, the wrong transform origin, and properties out of sync. Test gestures on a real device, where a 120Hz screen shows roughness a 60Hz monitor hides. Review motion again with fresh eyes before you ship.
