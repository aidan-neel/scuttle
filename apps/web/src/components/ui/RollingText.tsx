import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { digitTick } from "@/lib/motion.ts";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";

export interface RollToken {
  readonly key: string;
  readonly char: string;
  readonly digit: boolean;
}

/**
 * Splits a clock reading into characters keyed by their distance from the end, so the seconds digit
 * keeps its key as the reading grows from `9s` to `1m 05s` and only digits that change roll.
 */
export const rollTokens = (text: string): ReadonlyArray<RollToken> =>
  [...text].map((char, index) => {
    const fromEnd = text.length - 1 - index;
    const digit = char >= "0" && char <= "9";
    return { key: digit ? `d${fromEnd}` : `c${fromEnd}${char}`, char, digit };
  });

/**
 * A live clock reading whose changing digits roll up into place, in tabular numerals so the row
 * never reflows. Reduced motion and software renderers show the plain reading.
 */
export function RollingText({ text, live }: { readonly text: string; readonly live: boolean }) {
  const reduced = useReducedMotion() === true;
  const software = useSoftwareRenderer();
  if (!live || reduced || software) return <span className="tabular-nums">{text}</span>;

  return (
    <>
      <span className="sr-only">{text}</span>
      <span
        aria-hidden
        data-rolling=""
        className="inline-flex items-baseline leading-[1.25] whitespace-pre tabular-nums"
      >
        {rollTokens(text).map((token) =>
          token.digit ? (
            <span
              key={token.key}
              className="relative inline-grid h-[1.25em] overflow-hidden text-center"
            >
              <span className="invisible col-start-1 row-start-1">0</span>
              <AnimatePresence initial={false}>
                <motion.span
                  key={token.char}
                  initial={{ y: "100%", opacity: 0 }}
                  animate={{ y: "0%", opacity: 1 }}
                  exit={{ y: "-100%", opacity: 0 }}
                  transition={digitTick}
                  className="col-start-1 row-start-1"
                >
                  {token.char}
                </motion.span>
              </AnimatePresence>
            </span>
          ) : (
            <span key={token.key}>{token.char}</span>
          ),
        )}
      </span>
    </>
  );
}
