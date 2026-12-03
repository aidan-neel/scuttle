import type { Database } from "bun:sqlite";
import type { ModelSelection } from "@scuttle/contracts";
import { checkAntigravityOrchestrationPolicy } from "../providers/antigravityPolicy.ts";
import { readDelegationByDelegationId } from "../services/agent/agentWorkStore.ts";
import {
  checkDelegationControl,
  checkThreadControl,
  readCallerProviderKind,
  targetProviderKind,
} from "../services/antigravityOrchestration.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

export interface AntigravityGuard {
  readonly assertSelection: (
    selection: Pick<ModelSelection, "providerId" | "providerKind">,
    actionLabel: string,
  ) => void;
  readonly assertThread: (threadId: string, actionLabel: string) => void;
  readonly assertDelegation: (delegationId: string, actionLabel: string) => void;
}

const throwIfBlocked = (detail: string | null) => {
  if (detail !== null) throw new Error(detail);
};

export const makeAntigravityGuard = (
  db: Database,
  session: Pick<McpSessionContext, "threadId" | "providerId">,
): AntigravityGuard => {
  const callerProviderKind = readCallerProviderKind(db, session);
  return {
    assertSelection: (selection, actionLabel) =>
      throwIfBlocked(
        checkAntigravityOrchestrationPolicy({
          callerProviderKind,
          targetProviderKind: targetProviderKind(db, selection),
          actionLabel,
        }),
      ),
    assertThread: (threadId, actionLabel) =>
      throwIfBlocked(checkThreadControl(db, { callerProviderKind, threadId, actionLabel })),
    assertDelegation: (delegationId, actionLabel) => {
      const delegation = readDelegationByDelegationId(db, delegationId);
      if (!delegation) return;
      throwIfBlocked(checkDelegationControl(db, delegation, actionLabel, callerProviderKind));
    },
  };
};
