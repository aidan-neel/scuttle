import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { fadeSwap, spring, textSwap } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";

const INLINE_BOX =
  "inline-block overflow-x-clip align-bottom whitespace-pre [overflow-clip-margin:4px]";

/**
 * A run of inline text that opens and closes its own width, so the words after it slide over
 * instead of jumping. Render it inside `AnimatePresence`; a leaving run is inert.
 */
export function InlineReveal({
  className,
  children,
}: {
  readonly className?: string;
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
      transition={spring.snappy}
      className={cn(INLINE_BOX, className)}
    >
      {children}
    </motion.span>
  );
}

/** Shows `children` as an `InlineReveal` while `when` holds. */
export function InlineShow({
  when,
  children,
}: {
  readonly when: boolean;
  readonly children: ReactNode;
}) {
  return (
    <AnimatePresence initial={false}>
      {when && <InlineReveal>{children}</InlineReveal>}
    </AnimatePresence>
  );
}

function SwapText({ children }: { readonly children: ReactNode }) {
  const present = useIsPresent();
  const reduced = useReducedMotion() === true;

  return (
    <motion.span
      data-leaving={present ? undefined : ""}
      {...(reduced ? fadeSwap : textSwap)}
      className="[grid-area:1/1]"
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
