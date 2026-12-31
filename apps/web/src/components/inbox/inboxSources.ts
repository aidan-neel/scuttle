import { createContext } from "react";
import type { RiskTier } from "./commandRisk.ts";

/** A thread stopped by a spend cap. */
export interface BudgetPause {
  readonly threadId: string;
  readonly spentUsd: number;
  readonly capUsd: number;
  /** The cap that one press of Raise sets. */
  readonly nextCapUsd: number;
  readonly pausedAt: string;
}

/** What auto-approval rules answered since the reader last looked. */
export interface HandledByRules {
  readonly count: number;
  readonly rules: ReadonlyArray<{ readonly label: string; readonly count: number }>;
}

export interface BudgetControl {
  readonly pauses: ReadonlyArray<BudgetPause>;
  /** Lifts the cap and resumes the thread. */
  readonly raise: (threadId: string, capUsd: number) => Promise<unknown>;
}

export interface InboxSources {
  readonly budget: BudgetControl | null;
  readonly handledByRules: HandledByRules | null;
  /** The server's own tier for a request, when it reports one. */
  readonly riskOf: ((approvalId: string) => RiskTier | undefined) | null;
}

export const NO_INBOX_SOURCES: InboxSources = {
  budget: null,
  handledByRules: null,
  riskOf: null,
};

/** Facts the workspace state does not carry. Provide it above Home to feed the inbox. */
export const InboxSourcesContext = createContext<InboxSources>(NO_INBOX_SOURCES);
