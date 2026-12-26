import type { Database } from "bun:sqlite";
import type {
  CompactThreadInput,
  CompactThreadResult,
  EnvironmentBinding,
  EnvironmentCapabilities,
  EnvironmentHandoffId,
  MoveEnvironmentInput,
  Project,
  RemoteWorkerSnapshot,
  Thread,
} from "@scuttle/contracts";
import { LEAD_HANDOFF_FEATURE } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { truncate } from "../../agent/agentText.ts";
import { MAX_SUMMARY_CHARS } from "../../compactionSummary.ts";
import type { EventBus } from "../../EventBus.ts";
import {
  environmentHandoffFocus,
  formatEnvironmentHandoffNote,
  type PlannedMove,
} from "../environmentMovePlan.ts";
import type { CrewAdoption } from "./crewHandover.ts";
import type { LeadHandoffs } from "./leadHandoffs.ts";
import type { LocalThreadHost } from "./localThreadHost.ts";
import type { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";
import { remoteMoveError } from "./remoteThreadHost.ts";
import { EnvironmentMoveError } from "./threadHost.ts";

export interface MoveContext {
  readonly db: Database;
  readonly client: RemoteEnvironmentClient["Service"];
  readonly handoffs: LeadHandoffs;
  readonly host: LocalThreadHost;
  readonly eventBus: EventBus["Service"];
  readonly welcomeCrew: (threadId: ThreadId, crew: CrewAdoption) => void;
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly compact: (thread: Thread, input: CompactThreadInput) => Promise<CompactThreadResult>;
}

/** One planned move of one thread. */
export interface MoveJob {
  readonly thread: Thread;
  readonly project: Project;
  readonly plan: PlannedMove;
  readonly input: MoveEnvironmentInput;
  readonly handoffId: EnvironmentHandoffId;
  readonly pendingRequestId: string | null;
}

export const changedDuringMove = () =>
  new EnvironmentMoveError({
    reason: "conflict",
    detail: "The thread changed while the handoff was being written. Try moving it again.",
  });

/** Compacts the conversation into the summary the next machine starts from. */
export const writeSummary = ({ compact }: MoveContext, { thread, plan }: MoveJob) =>
  Effect.tryPromise({
    try: () => compact(thread, { focus: environmentHandoffFocus(plan) }),
    catch: (error) =>
      new EnvironmentMoveError({
        reason: "unavailable",
        detail: `Could not write the handoff: ${error instanceof Error ? error.message : String(error)}`,
      }),
  });

/** Refuses a machine that can't take part in every step, before anything changes. */
export const requireLeadHandoff = Effect.fn("MoveJob.requireLeadHandoff")(function* (
  client: MoveContext["client"],
  environment: EnvironmentBinding,
): Effect.fn.Return<EnvironmentCapabilities, EnvironmentMoveError> {
  const outdated = new EnvironmentMoveError({
    reason: "invalid",
    detail: `Update Scuttle on ${environment.name}, then move again.`,
  });
  const capabilities = yield* client
    .getCapabilities(environment.id)
    .pipe(
      Effect.mapError((error) => (error.reason === "outdated" ? outdated : remoteMoveError(error))),
    );
  if (!capabilities.features.includes(LEAD_HANDOFF_FEATURE)) return yield* outdated;

  return capabilities;
});

export const writeNote = (
  plan: Parameters<typeof formatEnvironmentHandoffNote>[0],
  summary: string,
  workers: ReadonlyArray<RemoteWorkerSnapshot>,
  queuedCount: number,
): string =>
  truncate(
    formatEnvironmentHandoffNote(plan, { summary, workers, queuedCount }),
    MAX_SUMMARY_CHARS,
  );
