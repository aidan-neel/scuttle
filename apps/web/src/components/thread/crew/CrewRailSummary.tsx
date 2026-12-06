import { useLayoutEffect, useRef, useState } from "react";
import { countCrew } from "@/lib/livePresence.ts";
import type { CrewMember, CrewScope } from "./useCrew.ts";
import { summaryOptions } from "./railSummary.ts";

const fitOption = (box: HTMLElement, setFit: (index: number) => void) => {
  const widths = [...box.querySelectorAll<HTMLElement>("[data-summary-option]")].map(
    (option) => option.offsetWidth,
  );
  const index = widths.findIndex((width) => width <= box.clientWidth);
  setFit(index === -1 ? widths.length - 1 : index);
};

/** The crew summary's fullest option that fits, so parts drop before an ellipsis shows. */
export function CrewRailSummary({
  members,
  scope,
}: {
  readonly members: ReadonlyArray<CrewMember>;
  readonly scope: CrewScope;
}) {
  const options = summaryOptions(countCrew(members), scope);
  const box = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState(0);
  const shown = options[Math.min(fit, options.length - 1)];

  useLayoutEffect(() => {
    if (box.current !== null) fitOption(box.current, setFit);
  });

  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const observer = new ResizeObserver(() => fitOption(el, setFit));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <span ref={box} className="relative min-w-0 flex-1 overflow-hidden text-label text-fg-muted">
      <span className="sr-only">{options[0]}</span>
      <span aria-hidden data-crew-summary="" className="block truncate">
        {shown}
      </span>
      {options.map((option) => (
        <span
          key={option}
          aria-hidden
          data-summary-option=""
          className="invisible absolute top-0 left-0 whitespace-nowrap"
        >
          {option}
        </span>
      ))}
    </span>
  );
}
