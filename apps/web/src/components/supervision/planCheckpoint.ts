export interface PlanStep {
  readonly id: string;
  /** Only top-level steps count. A heading titles them and a detail sits under one. */
  readonly kind: "heading" | "step" | "detail";
  readonly text: string;
}

export interface PlanScope {
  readonly files: number;
  readonly workers: number;
}

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export const planScopeLabel = ({ files, workers }: PlanScope): string =>
  [files > 0 ? counted(files, "file") : null, workers > 0 ? counted(workers, "worker") : null]
    .filter((part) => part !== null)
    .join(", ");

export const editPlanStep = (
  steps: ReadonlyArray<PlanStep>,
  id: string,
  text: string,
): ReadonlyArray<PlanStep> => steps.map((step) => (step.id === id ? { ...step, text } : step));

export const insertPlanStep = (
  steps: ReadonlyArray<PlanStep>,
  afterId: string,
  added: PlanStep,
): ReadonlyArray<PlanStep> =>
  steps.flatMap((step) => (step.id === afterId ? [step, added] : [step]));

export const removePlanStep = (
  steps: ReadonlyArray<PlanStep>,
  id: string,
): ReadonlyArray<PlanStep> => (steps.length === 1 ? steps : steps.filter((s) => s.id !== id));

/** The number beside each line, or null for the lines that are not steps of their own. */
export const planStepNumbers = (steps: ReadonlyArray<PlanStep>): ReadonlyArray<number | null> => {
  let count = 0;
  return steps.map(({ kind }) => {
    if (kind === "heading") count = 0;
    return kind === "step" ? (count += 1) : null;
  });
};

/** The plan as it will run, without the lines the reader emptied. */
export const finalPlan = (steps: ReadonlyArray<PlanStep>): ReadonlyArray<PlanStep> =>
  steps.flatMap((step) => {
    const text = step.text.trim();
    return text.length === 0 ? [] : [{ ...step, text }];
  });
