import {
  AnimatePresence,
  motion,
  type Transition,
  useIsPresent,
  useReducedMotion,
} from "motion/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { fadeSwap, spring, textSwap } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";

const INLINE_BOX =
  "inline-block overflow-x-clip align-bottom whitespace-pre [overflow-clip-margin:4px]";

/**
 * Which edge of a run stays in view while its width opens: "end" keeps the words that sit
 * against the text after it, so a separator shows before the word it follows.
 */
type InlineAnchor = "start" | "end";

const inlineBox = (anchor: InlineAnchor = "start") =>
  cn(INLINE_BOX, anchor === "end" && "inline-flex justify-end");

/**
 * A run of inline text that opens and closes its own width, so the words after it slide over
 * instead of jumping. Render it inside `AnimatePresence`; a leaving run is inert.
 */
export function InlineReveal({
  className,
  anchor = "start",
  transition = spring.snappy,
  children,
}: {
  readonly className?: string;
  readonly anchor?: InlineAnchor | undefined;
  readonly transition?: Transition | undefined;
  readonly children: ReactNode;
}) {
  const present = useIsPresent();

  return (
    <motion.span
      data-leaving={present ? undefined : ""}
      inert={!present}
      initial={{ width: 0, opacity: 0 }}
      animate={{ width: "auto", opacity: 1 }}
      exit={{ width: 0, opacity: 0 }}
      transition={transition}
      className={cn(inlineBox(anchor), className)}
    >
      {children}
    </motion.span>
  );
}

/**
 * Shows `children` as an `InlineReveal` while `when` holds. Reduced motion shows and hides the run
 * in the commit that changes `when`, so the words around it move once, with that commit.
 */
export function InlineShow({
  when,
  anchor,
  transition,
  children,
}: {
  readonly when: boolean;
  readonly anchor?: InlineAnchor | undefined;
  readonly transition?: Transition | undefined;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion() === true;
  if (reduced) {
    return when ? <span className={inlineBox(anchor)}>{children}</span> : null;
  }

  return (
    <AnimatePresence initial={false}>
      {when && (
        <InlineReveal anchor={anchor} transition={transition}>
          {children}
        </InlineReveal>
      )}
    </AnimatePresence>
  );
}

/** One copy of text in a crossfade: render it keyed by its words inside `AnimatePresence`. */
export function SwapText({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const present = useIsPresent();
  const reduced = useReducedMotion() === true;

  return (
    <motion.span
      data-leaving={present ? undefined : ""}
      {...(reduced ? fadeSwap : textSwap)}
      className={cn("[grid-area:1/1]", className)}
    >
      {children}
    </motion.span>
  );
}

/** Crossfades inline text keyed by `text` while its width eases to the new words. */
export function InlineSwap({
  text,
  className,
  children,
}: {
  readonly text: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const box = useRef<HTMLSpanElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const shown = box.current?.querySelector<HTMLElement>(":scope > :not([data-leaving])");
    if (shown != null) setWidth(shown.offsetWidth);
  }, [text]);

  return (
    <motion.span
      ref={box}
      initial={false}
      animate={{ width: width ?? "auto" }}
      transition={spring.snappy}
      className={cn(INLINE_BOX, "inline-grid justify-items-start", className)}
    >
      <AnimatePresence initial={false}>
        <SwapText key={text}>{children}</SwapText>
      </AnimatePresence>
    </motion.span>
  );
}
