import { type KeyboardEvent, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils.ts";
import {
  editPlanStep,
  finalPlan,
  insertPlanStep,
  PLAN_LINE_LIMIT,
  type PlanScope,
  planScopeLabel,
  type PlanStep,
  planStepNumbers,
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

const LINE_LABEL = { heading: "Heading", step: "Step", detail: "Detail" } as const;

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
  const numbers = planStepNumbers(steps);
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
      const kind = step.kind === "detail" ? "detail" : "step";
      const line: PlanStep = { id: `added-${added.current}`, kind, text: "" };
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
    <section aria-labelledby={titleId} data-plan-checkpoint="" className="space-y-2.5">
      <header className="flex items-baseline gap-2">
        <h3 id={titleId} className="text-title font-medium text-fg">
          Plan
        </h3>
        <span className="text-label text-fg-muted tabular-nums">{planScopeLabel(scope)}</span>
      </header>
      <ol ref={listRef} className="-mx-2 flex flex-col">
        {shown.map((step, index) => {
          const number = numbers[index] ?? null;
          return (
            <li key={step.id} className="flex rounded-chip px-2 focus-within:bg-fg/6 hover:bg-fg/4">
              {step.kind !== "heading" && (
                <span
                  aria-hidden
                  className="w-6 shrink-0 py-1 text-label leading-5 text-fg-faint tabular-nums"
                >
                  {number}
                </span>
              )}
              <textarea
                data-plan-step={step.id}
                rows={1}
                value={step.text}
                disabled={busy}
                aria-label={number === null ? LINE_LABEL[step.kind] : `Step ${number}`}
                onChange={(event) => setSteps(editPlanStep(steps, step.id, event.target.value))}
                onKeyDown={(event) => onKeyDown(event, step, index)}
                className={cn(
                  "field-sizing-content min-w-0 flex-1 resize-none bg-transparent py-1 text-label leading-5 text-fg outline-none",
                  step.kind === "heading" && "font-medium",
                )}
              />
            </li>
          );
        })}
      </ol>
      {steps.length > shown.length && (
        <Button variant="ghost" onClick={() => setExpanded(true)}>
          Show {steps.length - shown.length} more
        </Button>
      )}
      <footer className="flex items-center gap-2 pt-0.5">
        <Button
          variant="keycap"
          size="md"
          disabled={busy || plan.length === 0}
          onClick={() => onStart(plan)}
        >
          Start
        </Button>
        <Button variant="ghost" size="md" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </footer>
      {error !== null && (
        <p role="alert" className="text-label text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
