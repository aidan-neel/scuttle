import type { ThreadTurn } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { workerSpendLabel } from "@/components/agents/crewModel.ts";
import { shortPhrase } from "@/components/ui/CodePill.tsx";
import { cn } from "@/lib/utils.ts";
import { type CheckReport, checkText, workContract } from "./workContract.ts";

const checkTone = ({ outcome, stale }: CheckReport): string | undefined => {
  if (stale || outcome === "ran" || outcome === "running") return undefined;
  return outcome === "passed" ? "text-success" : "text-danger";
};

function Fact({ grows, children }: { readonly grows?: boolean; readonly children: ReactNode }) {
  return (
    <span className={cn("flex items-baseline", grows ? "min-w-0" : "shrink-0")}>
      <span aria-hidden className="px-1.5 text-fg-faint">
        ·
      </span>
      {children}
    </span>
  );
}

/** What a collapsed turn has done so far, on the same line as its clock. */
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
    <span data-work-contract="" className="flex min-w-0 items-baseline tabular-nums">
      {step !== null && showStep && (
        <Fact grows>
          <span data-contract-step="" title={step} className="min-w-0 truncate">
            {shortPhrase(step)}
          </span>
        </Fact>
      )}
      {filesTouched > 0 && (
        <Fact>
          <span data-contract-files="">
            {filesTouched === 1 ? "1 file" : `${filesTouched} files`}
          </span>
        </Fact>
      )}
      {check !== null && (
        <Fact>
          <span data-contract-check={check.outcome} className={checkTone(check)}>
            {checkText(check)}
          </span>
        </Fact>
      )}
      {spend !== null && (
        <Fact>
          <span data-contract-cost="">{spend}</span>
        </Fact>
      )}
    </span>
  );
}
