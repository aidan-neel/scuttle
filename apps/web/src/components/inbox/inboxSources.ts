import type { HandledApprovals, PendingApproval, RunBudgetPause } from "@scuttle/contracts";
import { createContext } from "react";
import type { RiskTier } from "./commandRisk.ts";

/** A run stopped at one of its caps, and the request that asks whether to go on. */
export interface BudgetPause {
  readonly approval: PendingApproval;
  readonly budget: RunBudgetPause;
}

export interface BudgetControl {
  readonly pauses: ReadonlyArray<BudgetPause>;
  /** Lets the run go on with a fresh budget under the same caps. */
  readonly resume: (pause: BudgetPause) => Promise<unknown>;
}

export interface InboxSources {
  /** Requests already read, by approval id. */
  readonly asks: ReadonlyMap<string, PendingApproval>;
  readonly budget: BudgetControl | null;
  /** What auto mode answered by itself in the last day. */
  readonly handledByRules: HandledApprovals | null;
  /** The server's own tier for a request, when it reports one. */
  readonly riskOf: ((approvalId: string) => RiskTier | undefined) | null;
}

export const NO_INBOX_SOURCES: InboxSources = {
  asks: new Map(),
  budget: null,
  handledByRules: null,
  riskOf: null,
};

/** Facts the workspace state does not carry. Provide it above the board to feed its decisions. */
export const InboxSourcesContext = createContext<InboxSources>(NO_INBOX_SOURCES);
