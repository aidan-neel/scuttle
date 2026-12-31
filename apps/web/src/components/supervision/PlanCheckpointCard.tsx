import { type KeyboardEvent, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  editPlanStep,
  finalPlan,
  insertPlanStep,
  PLAN_LINE_LIMIT,
  type PlanScope,
  planScopeLabel,
  type PlanStep,
  removePlanStep,
} from "./planCheckpoint.ts";

interface PlanCheckpointCardProps {
  readonly steps: ReadonlyArray<PlanStep>;
  readonly scope: PlanScope;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onStart: (steps: ReadonlyArray<PlanStep>) => void;
  readonly onCancel: () => void;
}

/** The stop before a wide run. Every line can be rewritten in place before it starts. */
export function PlanCheckpointCard({
  steps: proposed,
  scope,
  busy = false,
  error = null,
  onStart,
  onCancel,
}: PlanCheckpointCardProps) {
  const [steps, setSteps] = useState(proposed);
  const [expanded, setExpanded] = useState(false);
  const listRef = useRef<HTMLOListElement | null>(null);
  const added = useRef(0);
  const titleId = useId();
  const shown = expanded ? steps : steps.slice(0, PLAN_LINE_LIMIT);
  const plan = finalPlan(steps);

  const focusLine = (id: string) =>
    requestAnimationFrame(() =>
      listRef.current
        ?.querySelector<HTMLTextAreaElement>(`[data-plan-step="${CSS.escape(id)}"]`)
        ?.focus(),
    );

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>, step: PlanStep, index: number) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (plan.length > 0 && !busy) onStart(plan);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      added.current += 1;
      const line = { id: `added-${added.current}`, text: "" };
      setSteps(insertPlanStep(steps, step.id, line));
      if (index + 1 >= PLAN_LINE_LIMIT) setExpanded(true);
      focusLine(line.id);
      return;
    }
    if (event.key === "Backspace" && step.text === "" && steps.length > 1) {
      event.preventDefault();
      setSteps(removePlanStep(steps, step.id));
      const neighbor = steps[index - 1] ?? steps[index + 1];
      if (neighbor !== undefined) focusLine(neighbor.id);
    }
  };

  return (
    <section
      aria-labelledby={titleId}
      data-plan-checkpoint=""
      className="flex w-full max-w-[38rem] flex-col rounded-card bg-panel p-3"
    >
      <header className="flex h-7 items-center gap-3 px-1">
        <h3 id={titleId} className="text-body font-medium text-fg">
          Plan
        </h3>
        <span className="text-label text-fg-muted tabular-nums">{planScopeLabel(scope)}</span>
      </header>
      <ol ref={listRef} className="mt-1 flex flex-col">
        {shown.map((step, index) => (
          <li
            key={step.id}
            className="flex gap-2 rounded-chip px-1 focus-within:bg-fg/6 hover:bg-fg/4"
          >
            <span
              aria-hidden
              className="w-5 shrink-0 py-1 text-right text-label leading-5 text-fg-faint tabular-nums"
            >
              {index + 1}
            </span>
            <textarea
              data-plan-step={step.id}
              rows={1}
              value={step.text}
              disabled={busy}
              aria-label={`Step ${index + 1}`}
              onChange={(event) => setSteps(editPlanStep(steps, step.id, event.target.value))}
              onKeyDown={(event) => onKeyDown(event, step, index)}
              className="field-sizing-content min-w-0 flex-1 resize-none bg-transparent py-1 text-label leading-5 text-fg outline-none"
            />
          </li>
        ))}
      </ol>
      {error !== null && (
        <p role="alert" className="mt-1 px-1 text-label text-danger">
          {error}
        </p>
      )}
      <footer className="mt-2 flex items-center gap-1.5">
        {steps.length > shown.length && (
          <Button variant="ghost" onClick={() => setExpanded(true)}>
            Show {steps.length - shown.length} more
          </Button>
        )}
        <div className="flex-1" />
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="keycap" disabled={busy || plan.length === 0} onClick={() => onStart(plan)}>
          Start
        </Button>
      </footer>
    </section>
  );
}
