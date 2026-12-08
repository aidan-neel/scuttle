# Mobile web

The platform fixes that make a web app on a phone feel installed rather than embedded: viewport, touch, scroll, safe areas, the keyboard, and the browser chrome. Most are one declaration. They are adapted from Emil Kowalski's [skills](https://github.com/emilkowalski/skills) (MIT), the `mobile-native` skill. Motion lives in [motion.md](motion.md), and hit areas and zoom in [accessibility.md](accessibility.md).

None of these bugs reproduce in desktop device emulation. A screen that passes there can still ship every one of them.

## Rules

- **Apply each fix where its reason applies.** `user-select: none` on a button is right and on body text is a defect.
- **Media queries, not device sniffing.** `(hover: hover)`, `(pointer: fine)`, `env()`, and `dvh` say what the device can do. Never branch on the user agent or the screen width to guess at touch, and never write a `useIsTouchDevice()` hook for what a query does.
- **Touch and mouse coexist.** iPads with trackpads, laptops with touchscreens. Gate by capability, not by device.
- **Never disable zoom.** No `user-scalable=no`, no `maximum-scale=1`. Fix the input font size, which is what caused the zoom.
- **Real hardware before done.** Say which fixes you verified from code and which need a phone.

## The fixes

| Symptom | Fix |
|---|---|
| Hover stuck after a tap | Gate hover in `@media (hover: hover) and (pointer: fine)` |
| Grey or blue flash on tap | `-webkit-tap-highlight-color: transparent`, plus an `:active` state |
| Wrong height, a bottom button under the URL bar | `100dvh` for an app shell, `100svh` for a hero |
| The page zooms into an input | Inputs at 16px minimum, with the right keyboard attributes |
| Taps feel laggy | `touch-action: manipulation` and feedback on pointer-down |
| Pull-to-refresh hijacks an app's scroll | `overscroll-behavior: none` on the root of a full-viewport app, `contain` on inner scrollers |
| Content stops at the notch | `viewport-fit=cover` and `env(safe-area-inset-*)` padding |
| A long press selects button text | `user-select: none` on controls only |
| A carousel drags the page vertically | `touch-action: pan-y` on the track, or native scroll snap |
| The status bar color doesn't match | One `theme-color` per color scheme |
| The keyboard covers a bottom input | `interactive-widget=resizes-content` in the viewport meta |
| Right in Chrome, wrong on the phone | Test on real hardware |

### 1. Hover gating

On touch, the first tap applies `:hover` and leaves it there until the next tap elsewhere. Put every hover style inside `@media (hover: hover) and (pointer: fine)`. Both halves matter, because some Android devices claim hover with a coarse pointer. Tailwind v4's `hover:` compiles to `(hover: hover)` alone, so add the pointer half once in the global stylesheet: `@custom-variant hover { @media (hover: hover) and (pointer: fine) { &:hover { @slot; } } }`. In v3, `future.hoverOnlyWhenSupported` emits both halves. Touch users still get press feedback through `:active`.

### 2. Tap highlight

iOS Safari and Android Chrome paint a translucent box over any tapped element with a click handler. Set `html { -webkit-tap-highlight-color: transparent; }` once. Every tappable element then needs its own `:active` state, because you removed the only feedback the browser gave.

### 3. Viewport height

`100vh` on mobile is the height with the browser chrome collapsed, so on load it overflows by the URL bar. Use `height: 100dvh` for app shells, drawers, and anything that tracks the visible area. Use `min-height: 100svh` for heroes and first screens, because `dvh` resizes as the bar collapses and shifts marketing content mid-scroll. You almost never want `lvh`.

### 4. Inputs

iOS zooms the page when focus lands on an input under 16px and doesn't zoom back. Set `input, textarea, select { font-size: 16px; }`, or scope it with `@media (pointer: coarse)` when desktop wants smaller text. Set the keyboard too:

- `inputmode="numeric"` for codes, `inputmode="decimal"` for amounts, `type="email"` and `type="tel"` for their fields.
- `autocapitalize="none"` and `autocorrect="off"` on usernames and codes.
- `enterkeyhint="send"`, `"search"`, or `"done"`, so the return key says what it does.

### 5. Tap response

Two causes stack. Browsers can still wait about 300ms for a possible double-tap zoom, and `touch-action: manipulation` on `button, a, [role="button"]` removes the wait. A button that changes on `click` responds when the finger leaves, which reads as lag. Style `:active`, and in JavaScript listen to `pointerdown`, not `click`. Press feedback stays at 100–160ms ease-out on the project's tokens.

```css
.button { transition: transform 100ms var(--ease-out), background-color 100ms var(--ease-out); }
.button:active { transform: scale(0.97); }
```

### 6. Overscroll

In a full-viewport app with its own scroll containers, a drawer the user drags, or a canvas, the page bounce and pull-to-refresh interrupt the app's own scrolling and drags. Set `html, body { overscroll-behavior: none; }`, and `overscroll-behavior: contain` on each inner scroller (a sheet's content, a chat list) so it keeps its own bounce without moving the page. Never block it with a `touchmove` listener that calls `preventDefault()`, which stops scrolling and costs frames. A scrolling document where pull-to-refresh is welcome keeps the root default.

### 7. Safe areas

Add `viewport-fit=cover` to the viewport meta so the page paints under the notch and home indicator, then pad the content back out: `padding-top: env(safe-area-inset-top)` on a fixed header, `padding-bottom: env(safe-area-inset-bottom)` on a bottom bar, `calc(1rem + env(safe-area-inset-bottom, 0px))` on a sheet. Without the meta tag every `env()` value is `0`. Fixed headers, tab bars, toasts, and sheets are what need it.

### 8. Selection on controls

A long press selects a button's label or opens the link callout. Put `user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;` on buttons, tabs, chips, and drag handles. Never put it on `body`, because people copy addresses, error messages, and order numbers.

### 9. Carousels and drag surfaces

`touch-action` names what the browser may still do. `pan-y` on a horizontal carousel keeps vertical page scroll with the browser. `none` on a surface whose gesture owns every axis, such as a slider or a drag-to-dismiss sheet, and only there, or the user can't scroll past it. `pan-x` on a vertical sheet handle. A native-scroll carousel is better still: `scroll-snap-type: x mandatory` on the track and `scroll-snap-align: start` on each slide, with the browser's own physics.

### 10. Theme color

The status bar and browser chrome take `theme-color`. Give each scheme its own, matched to the color at the very top of the page (the header, not the brand color), and declare `color-scheme`. When the app switches theme with a class, update the tag from JavaScript on toggle. An installed PWA sets the manifest's `theme_color` and `background_color` to the same values.

### 11. The keyboard

`interactive-widget=resizes-content` makes the software keyboard shrink the layout viewport on Android Chrome, so `100dvh` and bottom-pinned inputs move above it. Test with the keyboard open on every screen with an input near the bottom.

## Baseline

Ship this before the first component of a mobile-facing app.

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff" />
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0a0a0a" />
<meta name="color-scheme" content="light dark" />
```

```css
html { -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%; }
input, textarea, select { font-size: 16px; }
button, a, [role="button"] { touch-action: manipulation; }
button, [role="button"] { user-select: none; -webkit-user-select: none; }
@media (hover: hover) and (pointer: fine) { /* every :hover rule lives here */ }
```

Only in a full-viewport app shell, never on a scrolling document, add:

```css
html, body { overscroll-behavior: none; }
```

Swap the theme colors for the spec's top-of-page values.

## Real devices

Desktop emulation misses sticky hover, the tap highlight, the URL bar's effect on height, input zoom, tap delay, overscroll, safe areas, and the keyboard.

- Run the dev server on `0.0.0.0` and open it by the machine's LAN IP on the phone.
- Inspect with Safari's Develop menu for iOS or `chrome://inspect` for Android.
- Use a phone a few years old, with the keyboard open, and once in landscape.
- Test as an installed PWA when that's a target. Standalone mode changes the viewport, safe areas, and status bar.

When no phone is reachable, list each fix above as verified from code or needs a device, and don't call the mobile pass done.

## Never ship

| Never | Instead |
|---|---|
| `user-scalable=no` or `maximum-scale=1` | 16px inputs |
| Ungated `:hover` | `@media (hover: hover) and (pointer: fine)` |
| `100vh` on an app shell or bottom-pinned UI | `100dvh` |
| `100dvh` on a marketing hero | `100svh` |
| Press feedback on `click` only | `:active` or `pointerdown` |
| `touchmove` with `preventDefault()` to stop overscroll | `overscroll-behavior` |
| `user-select: none` on `body` | Only on controls |
| `touch-action: none` on something the user scrolls past | `pan-x` or `pan-y` |
| `env(safe-area-inset-*)` without `viewport-fit=cover` | Add the meta tag |
| One `theme-color` for both schemes | One per `prefers-color-scheme` |
| User-agent sniffing for touch | `(hover)` and `(pointer)` queries |
| Calling it fixed from emulation | A real phone |
