import { useEffect, useRef } from "react";

import { scrambleDuration, scrambleGlyph } from "@/lib/ascii/glyphs";
import { useMotion } from "@/lib/motion/MotionProvider";

interface AsciiScrambleProps {
  readonly text: string;
  readonly className?: string;
  readonly delay?: number;
  readonly order?: number;
}

export const AsciiScramble = ({ text, className, delay = 0, order = 0 }: AsciiScrambleProps) => {
  const slots = useRef<(HTMLSpanElement | null)[]>([]);
  const { still } = useMotion();
  const stillAtMount = useRef(still);

  useEffect(() => {
    const letters = slots.current.filter((slot): slot is HTMLSpanElement => slot !== null);
    if (stillAtMount.current) {
      return;
    }
    const seed = Math.floor(Math.random() * 1_000_000);
    const start = performance.now();
    const end = delay + scrambleDuration(order + letters.length);
    let frame = 0;
    const step = (now: number) => {
      const elapsed = (now - start) / 1000 - delay;
      for (const [index, slot] of letters.entries()) {
        const glyph = scrambleGlyph(index, order + index, elapsed, seed);
        if (glyph === null) {
          delete slot.dataset["g"];
        } else if (slot.dataset["g"] !== glyph) {
          slot.dataset["g"] = glyph;
        }
      }
      if ((now - start) / 1000 < end) {
        frame = requestAnimationFrame(step);
      }
    };
    step(start);
    return () => {
      cancelAnimationFrame(frame);
      for (const slot of letters) {
        delete slot.dataset["g"];
      }
    };
  }, [delay, order]);

  let index = 0;
  const words = text.split(/(\s+)/);

  return (
    <span className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {words.map((word, wordIndex) => {
          if (word === "") {
            return null;
          }
          if (/^\s+$/.test(word)) {
            return <span key={`s${wordIndex}`}>{word}</span>;
          }
          return (
            <span key={`w${wordIndex}`} className="inline-block whitespace-pre">
              {[...word].map((letter) => {
                const slot = index;
                index += 1;
                return (
                  <span
                    key={slot}
                    ref={(node) => {
                      slots.current[slot] = node;
                    }}
                    className="scramble-slot"
                  >
                    {letter}
                  </span>
                );
              })}
            </span>
          );
        })}
      </span>
    </span>
  );
};
