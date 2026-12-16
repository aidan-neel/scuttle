import type { Database } from "bun:sqlite";
import type {
  EnvironmentBinding,
  HandoffExportResult,
  HandoffImportInput,
  HandoffQueuedMessage,
  MoveEnvironmentInput,
  Project,
  ProjectTarget,
  Thread,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { readOriginRemote } from "../../../cloud/cloudProjectGit.ts";
import type { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";
import { forgetHandoff, recordImport, startHandoff } from "./handoffRecovery.ts";
import { enqueueHandoff } from "./remoteOutbox.ts";
import { remoteMoveError, remoteThreadHost } from "./remoteThreadHost.ts";
import { EnvironmentMoveError } from "./threadHost.ts";

type Client = RemoteEnvironmentClient["Service"];

export const exportRemote = Effect.fn("OutboundHandoff.exportRemote")(function* (
  client: Client | undefined,
  thread: Thread,
  input: MoveEnvironmentInput,
) {
  const source = thread.environment;
  if (!source || !thread.remoteThreadId || input.discardRemoteWork) return null;
  if (!client)
    return yield* new EnvironmentMoveError({
      reason: "unavailable",
      detail: "Remote handoffs are unavailable on this server.",
    });

  return yield* remoteThreadHost(client, source.id)
    .exportThread(thread.remoteThreadId)
    .pipe(
      Effect.mapError((error) => {
        if (error.reason !== "offline" && error.reason !== "timeout") return remoteMoveError(error);

        return new EnvironmentMoveError({
          reason: "unavailable",
          detail: `${source.name} is offline. Retry when it is online or pass discardRemoteWork: true to move back without ${source.name}'s latest work.`,
        });
      }),
    );
});

const projectTarget = Effect.fn("OutboundHandoff.projectTarget")(function* (
  project: Project,
  input: MoveEnvironmentInput,
  exported: HandoffExportResult | null,
): Effect.fn.Return<ProjectTarget> {
  if (input.targetProjectId) return { kind: "id", projectId: input.targetProjectId };
  if (input.targetCwd) return { kind: "cwd", cwd: input.targetCwd, create: true };
  if (project.isScratch && !exported?.cloudProjectId) return { kind: "scratch" };
  if (exported) return { kind: "git-remote", cloudProjectId: exported.cloudProjectId };

  const origin = project.environment ? null : yield* readOriginRemote(project.path);

  return { kind: "git-remote", cloudProjectId: origin?.projectId ?? null };
});

export const prepareTarget = Effect.fn("OutboundHandoff.prepareTarget")(function* (
  client: Client,
  target: EnvironmentBinding,
  project: Project,
  input: MoveEnvironmentInput,
  exported: HandoffExportResult | null,
) {
  const capabilities = yield* client
    .getCapabilities(target.id)
    .pipe(Effect.mapError(remoteMoveError));
  if (!capabilities.features.includes("handoff")) {
    return yield* new EnvironmentMoveError({
      reason: "invalid",
      detail: `Update Scuttle on ${target.name} to support thread handoffs.`,
    });
  }

  const selector = yield* projectTarget(project, input, exported);
  const resolved = yield* client
    .resolveProject(target.id, selector)
    .pipe(Effect.mapError(remoteMoveError));
  if (resolved.kind === "unresolved")
    return yield* new EnvironmentMoveError({ reason: "invalid", detail: resolved.message });

  return {
    host: remoteThreadHost(client, target.id),
    environment: target,
    project: resolved.project,
  };
});

export const importRemote = Effect.fn("OutboundHandoff.importRemote")(function* (
  db: Database,
  target: Effect.Success<ReturnType<typeof prepareTarget>>,
  threadId: ThreadId,
  input: HandoffImportInput,
) {
  const { host, environment } = target;
  const { handoffId, queued } = input;
  startHandoff(db, handoffId, environment.id, threadId, queued);
  const result = yield* host.importThread(input).pipe(Effect.result);
  if (result._tag === "Failure") {
    forgetHandoff(db, handoffId);
    return yield* remoteMoveError(result.failure);
  }

  const { thread } = result.success;
  recordImport(db, handoffId, thread.id, queued);

  const finish = Effect.fn("OutboundHandoff.finish")(function* (
    messages: ReadonlyArray<HandoffQueuedMessage> | null,
  ) {
    const send =
      messages === null ? host.abortImport(thread.id) : host.completeImport(thread.id, messages);
    const delivery = yield* send.pipe(Effect.result);
    db.transaction(() => {
      if (delivery._tag === "Failure" && delivery.failure.status !== 404)
        enqueueHandoff(db, environment.id, thread.id, messages);
      forgetHandoff(db, handoffId);
    })();
  });

  return { thread, finish };
});
