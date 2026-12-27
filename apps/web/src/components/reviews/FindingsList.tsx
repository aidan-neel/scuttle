import type { ReviewDiffFile, ReviewFinding, ReviewFindingState } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { FindingCard } from "./FindingCard.tsx";
import {
  FINDING_STATE_LABEL,
  filterFindings,
  SEVERITY_LABEL,
  SEVERITY_ORDER,
  type SeverityFilter,
} from "./reviewModel.ts";
import { ReviewTabStrip } from "./ReviewTabStrip.tsx";

const STATE_TABS = (["open", "fixed", "dismissed"] as const).map((id) => ({
  id,
  label: FINDING_STATE_LABEL[id],
}));

const SEVERITY_OPTIONS: ReadonlyArray<PickerOption<SeverityFilter>> = [
  { value: "all", label: "All severities" },
  ...SEVERITY_ORDER.map((value) => ({ value, label: SEVERITY_LABEL[value] })),
];

const emptyLabel = (
  findings: ReadonlyArray<ReviewFinding>,
  state: ReviewFindingState,
  severity: SeverityFilter,
): string => {
  if (severity !== "all") return `No ${state} findings with this severity`;
  if (state === "open" && findings.length > 0) return "Every finding is handled";
  return `No ${state} findings`;
};

export function FindingsList({
  findings,
  diffFiles,
  focusedId,
  onOpenLocation,
}: {
  readonly findings: ReadonlyArray<ReviewFinding>;
  readonly diffFiles: ReadonlyArray<ReviewDiffFile>;
  /** The finding to open and scroll to first, when the diff sent the reader here. */
  readonly focusedId: string | null;
  readonly onOpenLocation: (finding: ReviewFinding) => void;
}) {
  const [state, setState] = useState<ReviewFindingState>("open");
  const [severity, setSeverity] = useState<SeverityFilter>("all");
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(focusedId === null ? [] : [[focusedId, true]]),
  );
  const sectionRef = useRef<HTMLElement>(null);
  const shown = filterFindings(findings, { state, severity });
  const firstId = shown[0]?.id;
  const isExpanded = (finding: ReviewFinding) =>
    toggled.get(finding.id) ?? (focusedId === null && finding.id === firstId);

  useEffect(() => {
    if (focusedId === null) return;
    const card = sectionRef.current?.querySelector<HTMLElement>(
      `[data-finding="${CSS.escape(focusedId)}"]`,
    );
    card?.scrollIntoView({ block: "start" });
    card?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [focusedId]);

  const keepFocus = (box: HTMLElement) => {
    if (!box.contains(document.activeElement)) return;
    sectionRef.current
      ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.focus({ preventScroll: true });
  };

  return (
    <section ref={sectionRef} aria-label="Findings" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <ReviewTabStrip label="Finding state" tabs={STATE_TABS} value={state} onChange={setState} />
        <Picker
          label="Severity"
          value={severity}
          options={SEVERITY_OPTIONS}
          onValueChange={setSeverity}
          variant="ghost"
          className="h-7 rounded-control px-2.5"
        />
      </div>
      {shown.length === 0 && (
        <p className="py-8 text-center text-body text-fg-muted">
          {emptyLabel(findings, state, severity)}
        </p>
      )}
      <ul key={`${state}-${severity}`} className="-mb-2 flex flex-col">
        <AnimatePresence initial={false}>
          {shown.map((finding) => (
            <HeightReveal as="li" key={finding.id} onLeave={keepFocus}>
              <div className="pb-2">
                <FindingCard
                  finding={finding}
                  expanded={isExpanded(finding)}
                  onToggle={() =>
                    setToggled((current) => new Map(current).set(finding.id, !isExpanded(finding)))
                  }
                  onOpenLocation={
                    diffFiles.some((file) => file.path === finding.filePath)
                      ? () => onOpenLocation(finding)
                      : null
                  }
                />
              </div>
            </HeightReveal>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}
