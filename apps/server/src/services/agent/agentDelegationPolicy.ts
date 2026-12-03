import type { Database } from "bun:sqlite";
import type { Agent, ModelSelection, ProviderKind, ProviderSnapshot } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import {
  checkAntigravityAutomationByProviderId,
  checkAntigravityOrchestrationPolicy,
  isAntigravityInstance,
} from "../../providers/antigravityPolicy.ts";
import { controllerProviderKind, targetProviderKind } from "../antigravityOrchestration.ts";
import { readThreadById } from "../threadStore.ts";
import { pickDefaultModelSelection } from "./agentPrompts.ts";

export const antigravityLast = <
  T extends Pick<ProviderSnapshot, "kind" | "binaryPath" | "acpAgentId">,
>(
  snapshots: ReadonlyArray<T>,
  controllerKind: ProviderKind | undefined,
): ReadonlyArray<T> =>
  controllerKind === "antigravity"
    ? snapshots
    : [
        ...snapshots.filter((s) => !isAntigravityInstance(s)),
        ...snapshots.filter(isAntigravityInstance),
      ];

export const makeDelegationPolicy = (
  db: Database,
  input: {
    readonly parentThreadId: ThreadId;
    readonly agent: Agent | null;
    readonly fallbackSelection?: ModelSelection;
    readonly callerProviderKind?: ProviderKind | null;
  },
) => {
  const parent = readThreadById(db, input.parentThreadId)?.modelSelection;
  // A per-turn model switch updates the thread but not its agent, so the thread wins.
  const parentSelection = parent ?? input.agent?.modelSelection ?? input.fallbackSelection;
  const parentKind = parentSelection ? controllerProviderKind(db, parentSelection) : undefined;
  // The running session and the delegating thread must both be Antigravity.
  const controllerKind =
    input.callerProviderKind !== undefined && input.callerProviderKind !== "antigravity"
      ? (input.callerProviderKind ?? undefined)
      : parentKind;

  const blocksOrchestration = (selection: ModelSelection) =>
    checkAntigravityOrchestrationPolicy({
      callerProviderKind: controllerKind,
      targetProviderKind: targetProviderKind(db, selection),
      actionLabel: "delegating a worker task",
    });

  return {
    rank: (snapshots: ReadonlyArray<ProviderSnapshot>) =>
      antigravityLast(snapshots, controllerKind),
    fallback: (snapshots: ReadonlyArray<ProviderSnapshot>): ModelSelection => {
      const byWorker = input.agent !== null && input.agent.primaryThreadId !== input.parentThreadId;
      const own = byWorker ? [input.fallbackSelection] : [];
      for (const selection of [
        ...own,
        input.agent?.modelSelection,
        input.fallbackSelection,
        parent,
      ]) {
        if (selection && blocksOrchestration(selection) === null) return selection;
      }
      return pickDefaultModelSelection(snapshots, {
        excludeConsumerAntigravity: true,
        excludeAntigravity: controllerKind !== "antigravity",
      });
    },
    check: (selection: ModelSelection): string | null =>
      blocksOrchestration(selection) ??
      checkAntigravityAutomationByProviderId(
        db,
        selection.providerId,
        targetProviderKind(db, selection),
        "delegated worker tasks",
      ),
  };
};
