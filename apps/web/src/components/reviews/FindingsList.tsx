import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { ReviewDiffFile, ReviewFinding, ReviewFindingState } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils.ts";
import { FindingCard } from "./FindingCard.tsx";
import {
  FINDING_STATE_LABEL,
  groupFindings,
  SEVERITY_LABEL,
  SEVERITY_ORDER,
  type SeverityFilter,
} from "./reviewModel.ts";
import { HairlineTabs } from "@/components/ui/HairlineTabs.tsx";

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
  const { ranked, collapsed, suppressed } = groupFindings(findings, { state, severity });
  const firstId = ranked[0]?.id;
  const empty = ranked.length + collapsed.length + suppressed.length === 0;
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

  const cards = (shown: ReadonlyArray<ReviewFinding>) => (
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
  );

  return (
    <section ref={sectionRef} aria-label="Findings" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3 border-b-[0.5px] border-edge">
        <HairlineTabs label="Finding state" tabs={STATE_TABS} value={state} onChange={setState} />
        <Picker
          label="Severity"
          value={severity}
          options={SEVERITY_OPTIONS}
          onValueChange={setSeverity}
          variant="ghost"
          className="-mr-2 h-7 rounded-control px-2"
        />
      </div>
      {ranked.length === 0 && (
        <p className="py-8 text-center text-body text-fg-muted">
          {empty ? emptyLabel(findings, state, severity) : "Nothing major"}
        </p>
      )}
      {cards(ranked)}
      <FindingDisclosure
        key={`collapsed-${severity}`}
        label={`${collapsed.length} lower priority`}
        findings={collapsed}
        focusedId={focusedId}
        render={cards}
      />
      <FindingDisclosure
        key={`suppressed-${severity}`}
        label={`${suppressed.length} like ones you dismissed`}
        findings={suppressed}
        focusedId={focusedId}
        render={cards}
      />
    </section>
  );
}

function FindingDisclosure({
  label,
  findings,
  focusedId,
  render,
}: {
  readonly label: string;
  readonly findings: ReadonlyArray<ReviewFinding>;
  readonly focusedId: string | null;
  readonly render: (findings: ReadonlyArray<ReviewFinding>) => ReactNode;
}) {
  const [open, setOpen] = useState(() => findings.some((finding) => finding.id === focusedId));
  const contentId = useId();
  if (findings.length === 0) return null;

  return (
    <div>
      <button
        type="button"
        tabIndex={0}
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen(!open)}
        className="group -ml-2 flex h-8 cursor-pointer items-center gap-1.5 rounded-control px-2 text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
      >
        <Icon
          icon={ChevronRightIcon}
          className={cn("size-3.5 transition-[rotate] duration-150 ease-out", open && "rotate-90")}
        />
        {label}
      </button>
      <div id={contentId}>{open && <div className="pt-1.5">{render(findings)}</div>}</div>
    </div>
  );
}
