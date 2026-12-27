import type { Database } from "bun:sqlite";
import type {
  Agent,
  ModelSelection,
  ProviderKind,
  ProviderSnapshot,
  ProviderStatusKind,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import {
  checkAntigravityOrchestrationPolicy,
  isAntigravityInstance,
} from "../../providers/antigravityPolicy.ts";
import { readInboundParent } from "../environment/remote/inboundParents.ts";
import { controllerProviderKind, targetProviderKind } from "../antigravityOrchestration.ts";
import { readThreadById } from "../threadStore.ts";
import { pickDefaultModelSelection } from "./agentPrompts.ts";

export const antigravityLast = <T extends Pick<ProviderSnapshot, "kind" | "binaryPath">>(
  snapshots: ReadonlyArray<T>,
  controllerKind: ProviderKind | undefined,
): ReadonlyArray<T> =>
  controllerKind === "antigravity"
    ? snapshots
    : [
        ...snapshots.filter((s) => !isAntigravityInstance(s)),
        ...snapshots.filter(isAntigravityInstance),
      ];

const UNUSABLE_STATUSES: ReadonlySet<ProviderStatusKind> = new Set([
  "unauthenticated",
  "unavailable",
  "disabled",
]);

export const isUsableProvider = (provider: Pick<ProviderSnapshot, "status">): boolean =>
  !UNUSABLE_STATUSES.has(provider.status);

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
  const parentKind =
    readInboundParent(db, input.parentThreadId)?.callerProviderKind ??
    (parentSelection ? controllerProviderKind(db, parentSelection) : undefined);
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
        excludeAntigravity: controllerKind !== "antigravity",
      });
    },
    check: blocksOrchestration,
  };
};
