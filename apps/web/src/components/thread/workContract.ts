import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";

export type CheckOutcome = "running" | "passed" | "failed" | "ran";

export interface CheckReport {
  readonly label: string;
  readonly outcome: CheckOutcome;
  /** Files changed after this check, so it says nothing about the work as it stands. */
  readonly stale: boolean;
}

export interface WorkContractFacts {
  readonly step: string | null;
  readonly filesTouched: number;
  readonly check: CheckReport | null;
  readonly costUsd: number | undefined;
}

type Step = Pick<ActivityItem, "kind" | "label" | "activeLabel" | "detail" | "status">;

const EDIT_LABEL = /^(Edited|Editing|Wrote|Writing|Created|Creating|Deleted|Deleting|Updated) /;

const CHECKS: ReadonlyArray<{ readonly label: string; readonly pattern: RegExp }> = [
  {
    label: "Tests",
    pattern:
      /\b(?:bun|npm|pnpm|yarn|deno|cargo|go|dotnet|mix|swift) (?:run )?test\b|\b(?:vitest|jest|pytest|rspec|playwright test)\b/,
  },
  { label: "Typecheck", pattern: /\b(?:typecheck|type-check|tsc|mypy|pyright|cargo check)\b/ },
  {
    label: "Lint",
    pattern: /\b(?:run lint|eslint|oxlint|biome|clippy|ruff|golangci-lint|fmt:check)\b/,
  },
  { label: "Checks", pattern: /\b(?:run|make|just) check\b|\brun check:\S+/ },
  { label: "Build", pattern: /\b(?:run build|make build|cargo build|go build)\b/ },
];

/** A pipe, a fallback or a later command can hide the check's own exit code. */
const HIDES_EXIT = /\|(?!&)|;|\n|(?<!&)&(?!&)/;

const REDIRECTS = /\d?>&\d|&>/g;

const checkIn = (step: Step): { readonly label: string; readonly exact: boolean } | null => {
  const command = step.kind === "command" ? step.detail?.trim() : undefined;
  if (command === undefined) return null;
  const check = CHECKS.find(({ pattern }) => pattern.test(command));
  if (check === undefined) return null;
  return { label: check.label, exact: !HIDES_EXIT.test(command.replaceAll(REDIRECTS, "")) };
};

const isEdit = (step: Step) => step.kind === "file" && EDIT_LABEL.test(step.label);

const outcomeOf = (step: Step, exact: boolean): CheckOutcome => {
  if (step.status === "running") return "running";
  if (step.status === "failed") return "failed";
  return exact ? "passed" : "ran";
};

const lastCheck = (steps: ReadonlyArray<Step>): CheckReport | null => {
  let edited = false;
  for (const step of steps.toReversed()) {
    const check = checkIn(step);
    if (check !== null) {
      return { label: check.label, outcome: outcomeOf(step, check.exact), stale: edited };
    }
    if (isEdit(step)) edited = true;
  }
  return null;
};

/** Only what the turn's own record shows. An unknown is left out rather than guessed. */
export const workContract = (
  turn: Pick<ThreadTurn, "status" | "activities" | "costUsd">,
): WorkContractFacts => {
  const running =
    turn.status === "running"
      ? turn.activities.findLast((step) => step.status === "running" && step.kind !== "compaction")
      : undefined;
  const touched = new Set(
    turn.activities
      .filter((step) => isEdit(step) && step.status === "completed")
      .map((step) => step.detail ?? step.label),
  );

  return {
    step: running?.activeLabel ?? null,
    filesTouched: touched.size,
    check: lastCheck(turn.activities),
    costUsd: turn.costUsd,
  };
};

const OUTCOME_TEXT: Record<CheckOutcome, string> = {
  running: "running",
  passed: "passed",
  failed: "failed",
  ran: "ran",
};

export const checkText = ({ label, outcome, stale }: CheckReport): string =>
  `${label} ${OUTCOME_TEXT[outcome]}${stale && outcome !== "running" ? " earlier" : ""}`;
