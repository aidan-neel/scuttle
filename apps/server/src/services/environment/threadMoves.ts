import type { Database } from "bun:sqlite";
import type { MoveEnvironmentInput, Thread, ThreadStatus } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { EventBus } from "../EventBus.ts";
import type { GitService } from "../GitService.ts";
import type { ProjectService } from "../ProjectService.ts";
import type { ProviderService } from "../ProviderService.ts";
import type { SessionRollovers } from "../sessionRollover.ts";
import type { ThreadTurnBoundary } from "../threadTurnBoundary.ts";
import type { EnvironmentResolver } from "./EnvironmentDirectory.ts";
import { makeMovePreview } from "./environmentMovePreview.ts";
import { makePendingEnvironmentMoves } from "./pendingEnvironmentMoves.ts";
import type { CrewAdoption } from "./remote/crewHandover.ts";
import { makeLeadHandoffs } from "./remote/leadHandoffs.ts";
import { makeLocalThreadHost } from "./remote/localThreadHost.ts";
import type { RemoteEnvironmentClient } from "./remote/RemoteEnvironmentClient.ts";
import { makeEnvironmentMover } from "./threadEnvironmentMove.ts";

export interface ThreadMovesDeps {
  readonly db: Database;
  readonly eventBus: EventBus["Service"];
  readonly git: GitService["Service"];
  readonly projects: ProjectService["Service"];
  readonly providers: ProviderService["Service"];
  readonly client: RemoteEnvironmentClient["Service"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly boundary: ThreadTurnBoundary;
  readonly compact: SessionRollovers["compact"];
  readonly resolveEnvironment: EnvironmentResolver;
  readonly interrupt: (threadId: ThreadId) => Effect.Effect<unknown>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly drainQueue: (threadId: ThreadId) => Promise<unknown>;
  readonly welcomeCrew: (threadId: ThreadId, crew: CrewAdoption) => void;
}

/** Everything that moves threads between machines, as the driver and as the other side. */
export const makeThreadMoves = (deps: ThreadMovesDeps) => {
  const { boundary } = deps;
  const host = makeLocalThreadHost(deps);
  const handoffs = makeLeadHandoffs({ ...deps, host });
  const move = makeEnvironmentMover({
    ...deps,
    context: { ...deps, host, handoffs },
    getProject: deps.projects.get,
  });

  const moveNow = (
    threadId: ThreadId,
    input: MoveEnvironmentInput,
    pendingRequestId?: string | null,
  ) =>
    move(threadId, input, pendingRequestId).pipe(
      Effect.map((result) => {
        if (!result.thread.environment) boundary.requestDrain(threadId);
        return result;
      }),
    );
  const pending = makePendingEnvironmentMoves({
    ...deps,
    getProject: deps.projects.get,
    moveNow,
    moveAtTurnEnd: move,
  });

  return {
    host,
    pending,
    preview: makeMovePreview(deps),
    settleHandoffs: handoffs.settleDue,
    moveEnvironment: (threadId: ThreadId, input: MoveEnvironmentInput) =>
      boundary.runEffect(threadId, moveNow(threadId, input)),
  };
};
