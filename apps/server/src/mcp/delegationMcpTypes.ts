import type {
  ContextBreakdown,
  InboundDelegationFailure,
  InboundDelegationWarning,
  RemoteSyncState,
  RemoteWorkerRef,
  MultiSeatRole,
  TurnUsage,
} from "@scuttle/contracts";
import type { CompactionTelemetry } from "../services/turnCost.ts";
import type { ResolvedApprovalView } from "../services/approvalOutcomes.ts";
import type { TaskApprovalView } from "./taskApprovalsView.ts";

export type ModelSource =
  | "remote"
  | "arguments"
  | "role-tier"
  | "agent-profile"
  | "agent-default"
  | "model-stack-off";

export interface DelegateTaskMcpResult {
  readonly remote?: RemoteWorkerRef;
  readonly sync?: RemoteSyncState;
  readonly delegationId: string;
  readonly childThreadId: string;
  readonly key?: string | undefined;
  readonly queue?: import("@scuttle/contracts").WorkerQueue;
  readonly status: string;
  readonly title: string;
  readonly link: string;
  readonly providerId?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
  readonly modelSource: ModelSource;
  readonly helperModels?: "off" | undefined;
  readonly worktreePath?: string | undefined;
  readonly branch?: string | undefined;
  readonly warnings?: ReadonlyArray<InboundDelegationWarning> | undefined;
  readonly issue?: LinkedIssueRef | undefined;
}
export interface DelegateSeatsMcpResult {
  readonly multiSeat: true;
  readonly failures?: ReadonlyArray<InboundDelegationFailure>;
  readonly role: MultiSeatRole;
  readonly delegations: ReadonlyArray<DelegateTaskMcpResult>;
  readonly links: ReadonlyArray<string>;
  readonly warnings?: ReadonlyArray<InboundDelegationWarning> | undefined;
}
interface LinkedIssueRef {
  readonly key: string;
  readonly state: string;
  readonly assignee: "self" | "agent" | "user" | "unassigned";
  readonly link: string;
}
export interface DelegationWarning {
  readonly code:
    | "model_fallthrough"
    | "brief_files_missing"
    | "uncommitted_changes"
    | "helper_models_ignored"
    | "setup_failed"
    | "single_seat"
    | "seat_failed"
    | "branch_mismatch"
    | "provider_localized"
    | "quota_fallback";
  readonly message: string;
}
interface TaskTelemetry extends Partial<CompactionTelemetry> {
  readonly scope: "latestRun";
  readonly turnId?: string | undefined;
  readonly tokensPerSecond: number;
  readonly durationMs: number;
  readonly costUsd: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number | undefined;
  readonly firstTokenMs?: number | undefined;
  readonly runCount: number;
  readonly totalCostUsd: number;
  readonly helperModels?: ReadonlyArray<string> | undefined;
  readonly helperCostUsd?: number | undefined;
  readonly helperCostWarning?: string | undefined;
  readonly blockedOnParentMs?: number | undefined;
}
export interface RunningTelemetry extends CompactionTelemetry {
  readonly scope: "running";
  readonly turnId: string;
  readonly elapsedMs: number;
  readonly blockedOnParentMs: number;
  readonly toolCalls: number;
  readonly lastCallUsage: TurnUsage | null;
  readonly tokensUnavailableReason?: string | undefined;
}
export interface TaskStatusMcpResult {
  readonly pressureOverride?: string;
  readonly warnings?: ReadonlyArray<InboundDelegationWarning>;
  readonly remote?: RemoteWorkerRef;
  readonly sync?: RemoteSyncState;
  readonly delegationId: string;
  readonly childThreadId: string;
  readonly key?: string | undefined;
  readonly queue?: import("@scuttle/contracts").WorkerQueue;
  readonly status: string;
  readonly title?: string | undefined;
  readonly link: string;
  readonly model?: string | undefined;
  readonly providerId?: string | undefined;
  readonly effort?: string | undefined;
  readonly helperModels?: "off" | undefined;
  readonly summary?: string | null | undefined;
  readonly summaryUnavailableReason?: string | undefined;
  readonly currentActivity?: string | undefined;
  readonly question?:
    | {
        readonly kind: string;
        readonly question: string;
        readonly attempted?: string | undefined;
        readonly context?: string | undefined;
        readonly askedAt: string;
      }
    | undefined;
  readonly queuedMessages?: number | undefined;
  readonly startedAt?: string | undefined;
  readonly runStartedAt?: string | undefined;
  readonly issue?: LinkedIssueRef | undefined;
  readonly pendingApprovals?: ReadonlyArray<TaskApprovalView> | undefined;
  readonly pendingApprovalsNote?: string | undefined;
  readonly resolvedApprovals?: ReadonlyArray<ResolvedApprovalView> | undefined;
  readonly worktreePath?: string | undefined;
  readonly branch?: string | undefined;
  readonly contextBreakdown?: ContextBreakdown | undefined;
  readonly telemetry?: TaskTelemetry | RunningTelemetry | undefined;
}
