import { type KeyboardEvent, useId, useRef, useState } from "react";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils.ts";
import {
  editPlanStep,
  finalPlan,
  insertPlanStep,
  planScopeLabel,
  type PlanStep,
  planStepNumbers,
  removePlanStep,
} from "./planCheckpoint.ts";
import { editedPlan, type ParsedPlan } from "./planText.ts";

interface PlanCheckpointCardProps {
  readonly plan: ParsedPlan;
  readonly busy?: boolean;
  readonly error?: string | null;
  /** Gets the plan as Markdown, or null when it was left as proposed. */
  readonly onStart: (edited: string | null) => void;
  readonly onCancel: () => void;
}

const LINE_LABEL = { heading: "Heading", step: "Step", detail: "Detail" } as const;

/** A plan to read, and to rewrite line by line before the agent starts on it. */
export function PlanCheckpointCard({
  plan,
  busy = false,
  error = null,
  onStart,
  onCancel,
}: PlanCheckpointCardProps) {
  const [steps, setSteps] = useState<ReadonlyArray<PlanStep>>(plan.lines);
  const [editing, setEditing] = useState(false);
  const listRef = useRef<HTMLOListElement | null>(null);
  const added = useRef(0);
  const titleId = useId();
  const numbers = planStepNumbers(steps);
  const kept = finalPlan(steps);
  const edited = editedPlan(plan, kept);
  const scope = planScopeLabel(plan.scope);

  const focusLine = (id: string) =>
    requestAnimationFrame(() =>
      listRef.current
        ?.querySelector<HTMLTextAreaElement>(`[data-plan-step="${CSS.escape(id)}"]`)
        ?.focus(),
    );

  const toggleEditing = () => {
    setEditing(!editing);
    const first = steps[0];
    if (!editing && first !== undefined) focusLine(first.id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>, step: PlanStep, index: number) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (kept.length > 0 && !busy) onStart(edited);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      added.current += 1;
      const kind = step.kind === "detail" ? "detail" : "step";
      const line: PlanStep = { id: `added-${added.current}`, kind, text: "" };
      setSteps(insertPlanStep(steps, step.id, line));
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
    <section aria-labelledby={titleId} data-plan-checkpoint="" className="flex flex-col gap-3">
      <header className="flex items-baseline gap-2">
        <h3 id={titleId} className="text-title font-medium text-fg">
          Plan
        </h3>
        {scope !== "" && <span className="text-label text-fg-muted tabular-nums">{scope}</span>}
      </header>
      {editing ? (
        <ol ref={listRef} className="-mx-2 flex flex-col">
          {steps.map((step, index) => {
            const number = numbers[index] ?? null;
            return (
              <li
                key={step.id}
                className="flex rounded-chip px-2 focus-within:bg-fg/6 hover:bg-fg/4"
              >
                {step.kind !== "heading" && (
                  <span
                    aria-hidden
                    className="w-6 shrink-0 py-1 text-body leading-6 text-fg-faint tabular-nums"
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
                    "field-sizing-content min-w-0 flex-1 resize-none bg-transparent py-1 text-body leading-6 text-fg outline-none",
                    step.kind === "heading" && "font-medium",
                  )}
                />
              </li>
            );
          })}
        </ol>
      ) : (
        <div data-plan-text="" className="text-body">
          <MarkdownView content={edited ?? plan.source} />
        </div>
      )}
      <footer className="flex items-center gap-1.5 pt-1">
        <Button
          variant="keycap"
          size="md"
          disabled={busy || kept.length === 0}
          onClick={() => onStart(edited)}
        >
          Start
        </Button>
        <Button
          variant="ghost"
          size="md"
          aria-pressed={editing}
          disabled={busy}
          onClick={toggleEditing}
        >
          {editing ? "Done" : "Edit"}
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
