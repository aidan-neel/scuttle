import type { ThreadTurn } from "@scuttle/contracts";
import { workerSpendLabel } from "@/components/agents/crewModel.ts";
import { ToolPhrase } from "@/components/ui/CodePill.tsx";
import { cn } from "@/lib/utils.ts";
import { type CheckReport, checkText, workContract } from "./workContract.ts";

const checkTone = ({ outcome, stale }: CheckReport): string => {
  if (stale || outcome === "ran" || outcome === "running") return "text-fg-muted";
  return outcome === "passed" ? "text-success" : "text-danger";
};

/** What a collapsed turn has done so far, beside its clock. */
export function WorkContract({
  turn,
  showStep,
}: {
  readonly turn: ThreadTurn;
  readonly showStep: boolean;
}) {
  const { step, filesTouched, check, costUsd } = workContract(turn);
  const spend = workerSpendLabel(costUsd);
  if ((step === null || !showStep) && filesTouched === 0 && check === null && spend === null) {
    return null;
  }

  return (
    <div
      data-work-contract=""
      className="ml-3 flex min-w-0 items-center gap-3 text-[0.8125rem] leading-[1.125rem] whitespace-nowrap text-fg-muted tabular-nums"
    >
      {step !== null && showStep && (
        <span data-contract-step="" className="min-w-0 truncate">
          <ToolPhrase phrase={step} pillClassName="text-fg-muted" />
        </span>
      )}
      {filesTouched > 0 && (
        <span data-contract-files="" className="shrink-0">
          {filesTouched === 1 ? "1 file" : `${filesTouched} files`}
        </span>
      )}
      {check !== null && (
        <span data-contract-check={check.outcome} className={cn("shrink-0", checkTone(check))}>
          {checkText(check)}
        </span>
      )}
      {spend !== null && (
        <span data-contract-cost="" className="shrink-0">
          {spend}
        </span>
      )}
    </div>
  );
}
