import { threadComposerId } from "@/components/shell/composerIds.ts";
import { cardTravel } from "@/lib/motion.ts";

export function captureHome(section: HTMLElement, threadId: string) {
  const canvas = section.closest("[data-workspace-canvas]");
  const hero = section.querySelector<HTMLElement>("[data-home-hero]");
  const form = hero?.querySelector("form");
  const tray = hero?.querySelector<HTMLElement>("[data-composer-tray]");
  if (!canvas || !hero || !form || !tray) return null;

  // Only the inert image survives a lazy route load. Lexical and the controls unmount normally.
  const copy = hero.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return null;
  for (const attr of [
    "id",
    "contenteditable",
    "data-composer",
    "data-composer-input",
    "data-lexical-editor",
  ]) {
    for (const node of copy.querySelectorAll(`[${attr}]`)) node.removeAttribute(attr);
  }
  const rect = hero.getBoundingClientRect();
  const origin = canvas.getBoundingClientRect();
  Object.assign(copy.style, {
    position: "absolute",
    margin: "0",
    top: `${rect.top - origin.top - canvas.clientTop}px`,
    left: `${rect.left - origin.left - canvas.clientLeft}px`,
    width: `${rect.width}px`,
  });
  const oldForm = copy.querySelector("form");
  const oldTray = copy.querySelector("[data-composer-tray]");
  if (!oldForm || !oldTray) return null;
  const card = document.createElement("div");
  card.className = form.className;
  if (form.matches(":focus-within")) card.classList.add("bg-raised");
  card.append(...oldForm.childNodes);
  oldForm.replaceWith(card);
  return {
    threadId,
    copy,
    card,
    oldTray,
    form: form.getBoundingClientRect(),
    tray: tray.getBoundingClientRect(),
  };
}

export type HomeFrame = NonNullable<ReturnType<typeof captureHome>>;
const SLIDE_MS = 400;

function offset(from: DOMRect, to: DOMRect) {
  const x = from.left - to.left + (from.width - to.width) / 2;
  const y = from.top - to.top + (from.height - to.height) / 2;
  return `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})`;
}

function glide(frame: HomeFrame, layer: HTMLElement, form: HTMLFormElement, tray: Element) {
  const end = form.getBoundingClientRect();
  const endTray = tray.getBoundingClientRect();
  if (!end.width || !end.height || !endTray.width || !endTray.height) {
    return [];
  }

  const slide = {
    duration: SLIDE_MS,
    easing: `cubic-bezier(${cardTravel(end.top - frame.form.top).ease.join(",")})`,
    fill: "backwards",
  } as const;
  const move = (element: Element, from: DOMRect, to: DOMRect, leaving = false) => {
    const transform = leaving ? ["none", offset(to, from)] : [offset(from, to), "none"];
    return element.animate({ transform }, slide);
  };
  const animations = [
    move(form, frame.form, end),
    move(tray, frame.tray, endTray),
    move(frame.card, frame.form, end, true),
    move(frame.oldTray, frame.tray, endTray, true),
    layer.animate({ opacity: [1, 0] }, { duration: 280, fill: "both" }),
  ];
  for (const part of [frame.card.querySelector("[data-composer-body]"), frame.oldTray]) {
    if (part) animations.push(part.animate({ opacity: [1, 0] }, { duration: 130, fill: "both" }));
  }
  const body = form.querySelector("[data-composer-body]");
  if (body) {
    // Counter-scale the single-line editor as its card shrinks from two rows.
    const ratio = frame.form.height / end.height;
    const transform = Array.from(
      { length: 9 },
      (_, i) => `scaleY(${1 / (ratio + ((1 - ratio) * i) / 8)})`,
    );
    animations.push(body.animate({ transform }, slide));
  }
  for (const part of [body, tray]) {
    if (part)
      animations.push(
        part.animate({ opacity: [0, 1] }, { delay: 90, duration: 130, fill: "backwards" }),
      );
  }
  return animations;
}

export function playHandoff(frame: HomeFrame, layer: HTMLElement, done: () => void) {
  const canvas = layer.closest("[data-workspace-canvas]");
  if (!canvas) return;
  let animations: Animation[] = [];
  let request = 0;
  let elapsed = 0;
  let previous: number | null = null;
  const observer = new MutationObserver(start);
  const timeout = window.setTimeout(done, 2000);

  // A cold route can stall rendering for most of the slide. Advance both layers by at most two 60 Hz frames.
  function tick(now: number) {
    if (previous !== null) elapsed += Math.min(1000 / 30, now - previous);
    previous = now;
    for (const animation of animations) animation.currentTime = elapsed;
    if (elapsed >= SLIDE_MS) done();
    else request = requestAnimationFrame(tick);
  }

  function start() {
    const input = document.getElementById(threadComposerId(frame.threadId));
    const form = input?.closest("form");
    const tray = input?.closest("[data-composer]")?.querySelector("[data-composer-tray]");
    if (!form || !tray) return;
    observer.disconnect();
    clearTimeout(timeout);
    animations = glide(frame, layer, form, tray);
    if (!animations.length) return done();
    for (const animation of animations) animation.pause();
    request = requestAnimationFrame(tick);
  }

  layer.append(frame.copy);
  observer.observe(canvas, { childList: true, subtree: true });
  start();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(request);
    clearTimeout(timeout);
    frame.copy.remove();
    for (const animation of animations) animation.cancel();
  };
}
