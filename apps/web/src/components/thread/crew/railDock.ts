import { type AnimationPlaybackControls, animate, type MotionValue } from "motion/react";
import { spring } from "@/lib/motion.ts";

const HEADER = "[data-crew-rail-header]";
const RAIL_GAP = "--rail-gap";
const RAIL_SHOWN = "--rail-shown";

/** Where a rail is headed. `docked` is the width it takes beside the conversation, 0 when it floats. */
export interface RailTarget {
  readonly open: boolean;
  readonly docked: number;
}

/**
 * The conversation panel at one point of the slide, where `shown` runs from 0 to 1. `gap` is how
 * far its right edge sits from the end of the panels. Layout holds the final widths from the
 * first frame, and `margin` makes up the difference, so the edge and the rail travel together.
 */
export const dockFrame = ({ open, docked }: RailTarget, shown: number) => {
  const gap = docked * shown;

  return { gap, margin: open ? gap - docked : gap };
};

const setMargin = (el: HTMLElement | null | undefined, margin: number) => {
  if (margin === 0) el?.style.removeProperty("margin-right");
  else el?.style.setProperty("margin-right", `${margin}px`);
};

/** Draws one frame. The header takes the panel's margin too, so its controls ride that edge. */
export const drawDock = (content: HTMLElement, target: RailTarget, shown: number) => {
  const { gap, margin } = dockFrame(target, shown);
  const header = content.querySelector<HTMLElement>(HEADER);
  setMargin(content.parentElement, margin);
  setMargin(header, margin);
  header?.style.setProperty(RAIL_GAP, `${gap}px`);
  header?.style.setProperty(RAIL_SHOWN, `${shown}`);
};

/** Puts the conversation at `offset` before the next paint, under a header that never moves. */
export const placeConversation = (content: HTMLElement, offset: number) => {
  const header = content.querySelector<HTMLElement>(HEADER);
  content.style.transform = `translateX(${offset}px)`;
  if (header !== null) header.style.transform = `translateX(${-offset}px)`;
};

/** Holds the conversation at the width it will end on, so nothing in it rewraps mid-slide. */
const pinWidth = (content: HTMLElement) => {
  const { offsetWidth } = content;
  content.style.flex = "none";
  content.style.width = `${offsetWidth}px`;
};

const unpinWidth = (content: HTMLElement) => {
  content.style.removeProperty("flex");
  content.style.removeProperty("width");
};

/** Slides the rail along `shown`, moving the conversation panel's edge with it when it docks. */
export class RailSlide {
  private running: AnimationPlaybackControls | null = null;
  private current: symbol | null = null;

  constructor(readonly shown: MotionValue<number>) {}

  get active() {
    return this.running !== null;
  }

  start(content: HTMLElement, target: RailTarget) {
    this.stop(content);
    if (target.docked > 0) pinWidth(content);
    drawDock(content, target, this.shown.get());
    const slide = Symbol("slide");
    this.current = slide;
    // Stopping a slide that is due to end makes motion complete it, after the next one has started.
    const whileCurrent = (act: () => void) => {
      if (this.current === slide) act();
    };
    this.running = animate(this.shown, target.open ? 1 : 0, {
      ...spring.rail,
      onUpdate: (shown) => whileCurrent(() => drawDock(content, target, shown)),
      onComplete: () => whileCurrent(() => this.land(content, target)),
    });
  }

  land(content: HTMLElement, target: RailTarget) {
    const end = target.open ? 1 : 0;
    this.stop(content);
    this.shown.jump(end);
    drawDock(content, target, end);
  }

  /** Halts mid-slide and gives the layout its final widths back, so they can be measured. */
  stop(content: HTMLElement) {
    this.current = null;
    this.running?.stop();
    this.running = null;
    setMargin(content.parentElement, 0);
    unpinWidth(content);
  }
}
