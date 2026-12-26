import type {
  AgentDelegation,
  AgentDelegationQuestion,
  EnvironmentId,
  PendingApproval,
  RespondApprovalInput,
  RemoteWorkerSnapshot,
} from "@scuttle/contracts";
import { isActiveDelegationStatus } from "@scuttle/contracts";
import type { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Queue from "effect/Queue";
import { SqliteDatabase } from "../../../persistence/Sqlite.ts";
import {
  advanceLinkedIssue,
  isStartable,
  saveAutomaticIssueUpdate,
} from "../../agent/agentIssueTransitions.ts";
import {
  readIssueById,
  readPendingThreadQuestionForDelegation,
} from "../../agent/agentWorkStore.ts";
import { listOwedWakeups } from "../../agent/owedWakeupStore.ts";
import { EventBus } from "../../EventBus.ts";
import { readThreadById } from "../../threadStore.ts";
import { applySnapshot, markRemoteStale, type SnapshotChange } from "./applySnapshot.ts";
import type { CrewAdoption } from "./crewHandover.ts";
import { EnvironmentTransport } from "./EnvironmentTransport.ts";
import { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";
import {
  deleteRemoteRequest,
  insertRemoteDelegationBatch,
  listAllLiveRemoteDelegations,
  listLiveRemoteDelegationsByEnv,
  listPendingRemoteRequests,
  type PendingRequest,
  readRemoteDelegationById,
  readRemoteWorker,
  saveRemoteRequest,
} from "./remoteDelegationStore.ts";
import { describeUnreachable, readRemoteMirror } from "./remoteMirror.ts";
import {
  drainRemoteOutbox,
  enqueueRemoteCancel,
  onOutboxEnqueue,
  outboxDelay,
} from "./remoteOutbox.ts";
import { readWorkerSnapshot } from "./workerSnapshot.ts";

interface ParentHooks {
  readonly delegationLeftActive: (id: ThreadId) => void;
  readonly enqueueQuestion: (question: AgentDelegationQuestion) => void;
  readonly approvalRequested: (delegation: AgentDelegation, approval: PendingApproval) => void;
  readonly approvalsClosed: (parentThreadId: ThreadId) => void;
}

const make = Effect.gen(function* () {
  const { db } = yield* SqliteDatabase;
  const transport = yield* EnvironmentTransport;
  const client = yield* RemoteEnvironmentClient;
  const bus = yield* EventBus;
  const scope = yield* Effect.scope;
  const queue = yield* Queue.unbounded<EnvironmentId>();
  const generations = new Map<string, number>();
  const generation = (id: string) => generations.get(id) ?? 0;
  const bump = (id: string) => {
    const next = generation(id) + 1;
    generations.set(id, next);
    return next;
  };

  const watchers = new Map<EnvironmentId, { stop: () => void; threadIds: Set<ThreadId> }>();
  const fetches = new Map<EnvironmentId, Semaphore.Semaphore>();
  const fetchWorkers = (env: EnvironmentId, query: { origin: string; requestId?: string }) => {
    const semaphore = fetches.get(env) ?? Semaphore.makeUnsafe(1);
    fetches.set(env, semaphore);

    return semaphore.withPermit(client.listInboundDelegations(env, query)).pipe(Effect.result);
  };
  const timers = new Map<EnvironmentId, ReturnType<typeof setTimeout>>();
  const pending = new Map<EnvironmentId, Deferred.Deferred<void>>();
  const requested = new Map<EnvironmentId, Set<string>>();
  const running = new Set<EnvironmentId>();
  const sending = new Set<string>();
  let hooks: ParentHooks | null = null;
  let started = false;

  const publish = (change: SnapshotChange) => {
    const { updatedDelegation: delegation, updatedThread: thread } = change;
    bus.publishSync({ kind: "thread.upserted", thread });
    bus.publishSync({ kind: "agent.delegation.upserted", delegation });
    for (const question of change.changedQuestions)
      bus.publishSync({ kind: "agent.delegation.question.upserted", question });
    for (const question of change.newPendingQuestions) hooks?.enqueueQuestion(question);
    for (const approval of change.newApprovals) hooks?.approvalRequested(delegation, approval);
    if (change.approvalsClosed) hooks?.approvalsClosed(delegation.parentThreadId);

    if (change.becameTerminal) {
      hooks?.delegationLeftActive(delegation.parentThreadId);
      advanceLinkedIssue(db, bus, delegation, { url: delegation.prUrl });
    }
  };

  const trigger = (env: EnvironmentId) => {
    const existing = pending.get(env);
    if (existing) return existing;
    const done = Deferred.makeUnsafe<void>();
    pending.set(env, done);
    if (!running.has(env)) Queue.offerUnsafe(queue, env);

    return done;
  };

  const unwatch = (env: EnvironmentId) => {
    clearTimeout(timers.get(env));
    timers.delete(env);
    watchers.get(env)?.stop();
    watchers.delete(env);
  };

  const watch = Effect.fn("RemoteDelegationSupervisor.watch")(function* (
    env: EnvironmentId,
    threadIds: ThreadId[],
  ) {
    const current = watchers.get(env);
    if (
      current &&
      current.threadIds.size === threadIds.length &&
      threadIds.every((id) => current.threadIds.has(id))
    )
      return;

    const subscribed = yield* transport
      .subscribe(env, {
        filter: { kind: "workers", threadIds },
        onOpen: () => trigger(env),
        onEvent: (event) => {
          if (
            !event.kind.startsWith("agent.delegation.") &&
            !["thread.upserted", "thread.deleted", "approval.updated", "turn.upserted"].includes(
              event.kind,
            )
          )
            return;
          clearTimeout(timers.get(env));
          timers.set(
            env,
            setTimeout(() => trigger(env), 150),
          );
        },
      })
      .pipe(Effect.result);

    if (subscribed._tag === "Failure") return;
    current?.stop();
    watchers.set(env, { stop: subscribed.success, threadIds: new Set(threadIds) });
  });

  const adopt = (request: PendingRequest, workers: readonly RemoteWorkerSnapshot[]) => {
    const env = request.environment.id;
    if (!readThreadById(db, request.parentThreadId)) {
      db.transaction(() => {
        for (const worker of workers) enqueueRemoteCancel(db, env, worker.delegation.id);
        deleteRemoteRequest(db, request.requestId);
      })();
      return [];
    }

    const { issueId, ...metadata } = request;
    const issue = issueId && request.agentId ? readIssueById(db, request.agentId, issueId) : null;
    const changes = insertRemoteDelegationBatch(db, {
      ...metadata,
      workers,
      ...(issue ? { issueId: issue.id } : {}),
    });
    const first = changes[0]?.updatedDelegation;
    if (first && issue) {
      saveAutomaticIssueUpdate(
        db,
        bus,
        issue,
        {
          ...issue,
          assignedThreadId: first.childThreadId,
          assignee:
            issue.assignee.kind === "unassigned"
              ? { kind: "agent", agentId: issue.agentId }
              : issue.assignee,
          state: isStartable(issue.state) ? "in_progress" : issue.state,
          updatedAt: first.createdAt,
        },
        `when ${first.key ?? first.title} started`,
      );
    }

    for (const change of changes) publish(change);
    if (changes.some((change) => !change.becameTerminal)) {
      trigger(env);
      wakeOutbox();
    }

    return changes;
  };

  const recoveryWake = yield* Queue.sliding<void>(1);
  const outboxWake = yield* Queue.sliding<void>(1);
  const wakeOutbox = () => Queue.offerUnsafe(outboxWake, undefined);
  const detach = onOutboxEnqueue(db, wakeOutbox);
  const recover = Effect.fn("RemoteDelegationSupervisor.recover")(function* () {
    const requests = listPendingRemoteRequests(db);
    for (const request of requests) {
      if (sending.has(request.requestId)) continue;
      const { origin, requestId } = request;
      const result = yield* fetchWorkers(request.environment.id, { origin, requestId });
      if (result._tag === "Success") adopt(request, result.success);
    }
    if (requests.length) return yield* Effect.sleep(5000);
    const signal = yield* Queue.take(recoveryWake).pipe(Effect.timeoutOption(30_000));
    if (signal._tag === "Some") yield* Effect.sleep(5000);
  });

  const reconcile = Effect.fn("RemoteDelegationSupervisor.reconcile")(function* (
    env: EnvironmentId,
  ) {
    const live = listLiveRemoteDelegationsByEnv(db, env);
    const targets = new Map(live.map((worker) => [worker.id, worker]));
    for (const id of requested.get(env) ?? []) {
      const worker = readRemoteDelegationById(db, id);
      if (worker) targets.set(worker.id, worker);
    }
    requested.delete(env);
    if (!targets.size) return unwatch(env);

    const revisions = Array.from(targets.values(), (worker) => ({
      worker,
      version: generation(worker.id),
    }));
    if (live.length)
      yield* watch(
        env,
        live.map((worker) => worker.remote.threadId),
      );
    const origin = (yield* transport.selfId()) ?? "remote";
    const result = yield* fetchWorkers(env, { origin });
    const snapshots = new Map(
      result._tag === "Success"
        ? result.success.map((worker) => [worker.delegation.id, worker])
        : [],
    );

    for (const { worker: local, version } of revisions) {
      if (version !== generation(local.id)) continue;
      if (result._tag === "Failure" && result.failure.status !== 404) {
        const reason = describeUnreachable(db, local.remote.environment, result.failure);
        const delegation = markRemoteStale(db, local.id, reason);
        if (delegation) bus.publishSync({ kind: "agent.delegation.upserted", delegation });
        continue;
      }

      const snapshot = snapshots.get(local.remote.delegationId) ?? null;
      const change = applySnapshot(db, local.id, snapshot, version, generation(local.id));
      if (change) publish(change);
    }

    if (!listLiveRemoteDelegationsByEnv(db, env).length) unwatch(env);
  });

  const processNext = Effect.gen(function* () {
    const env = yield* Queue.take(queue);
    const done = pending.get(env)!;
    pending.delete(env);
    running.add(env);
    yield* reconcile(env).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Remote worker synchronization failed", cause),
      ),
      Effect.ensuring(
        Effect.gen(function* () {
          running.delete(env);
          if (pending.has(env)) Queue.offerUnsafe(queue, env);
          yield* Deferred.succeed(done, undefined);
        }),
      ),
      Effect.forkIn(scope),
    );
  });

  const cancelRemoteTask = Effect.fn("RemoteDelegationSupervisor.cancelRemoteTask")(function* (
    existing: AgentDelegation,
    reason?: string,
  ) {
    const local = readRemoteDelegationById(db, existing.id);
    if (!local || !isActiveDelegationStatus(local.status)) return local ?? existing;
    const { id, remote } = local;
    const env = remote.environment.id;
    const version = bump(id);
    const result = yield* client
      .cancelInboundDelegation(env, remote.delegationId, reason)
      .pipe(Effect.result);
    if (generation(id) !== version) return readRemoteDelegationById(db, id) ?? local;
    const change = db.transaction(() => {
      if (result._tag === "Success")
        return applySnapshot(db, id, result.success, version, generation(id));
      if (result.failure.status === 404)
        return applySnapshot(db, id, null, version, generation(id));

      enqueueRemoteCancel(db, env, remote.delegationId);
      const canceled = applySnapshot(
        db,
        id,
        null,
        version,
        generation(id),
        reason ?? "Canceled locally. Remote cancellation is queued.",
      );
      const delegation = markRemoteStale(
        db,
        id,
        describeUnreachable(db, remote.environment, result.failure),
      );

      return canceled && delegation ? { ...canceled, updatedDelegation: delegation } : null;
    })();
    bump(id);
    if (change) publish(change);
    if (!listLiveRemoteDelegationsByEnv(db, env).length) unwatch(env);

    return change?.updatedDelegation ?? readRemoteDelegationById(db, id) ?? local;
  });

  /** Picks up the workers of a lead that just arrived on this machine or came back to it. */
  const welcome = (threadId: ThreadId, { mirrored, home }: CrewAdoption) => {
    for (const change of mirrored) {
      publish(change);
      const env = change.updatedDelegation.remote?.environment.id;
      if (env && !change.becameTerminal) trigger(env);
    }
    for (const id of home) {
      const worker = readWorkerSnapshot(db, id);
      if (!worker) continue;

      const { delegation, approvals } = worker;
      bus.publishSync({ kind: "agent.delegation.upserted", delegation });
      const question = readPendingThreadQuestionForDelegation(db, id);
      if (question) hooks?.enqueueQuestion(question);
      for (const approval of approvals) hooks?.approvalRequested(delegation, approval);
    }
    if (listOwedWakeups(db).includes(threadId)) hooks?.delegationLeftActive(threadId);
  };

  const respondApproval = Effect.fn("RemoteDelegationSupervisor.respondApproval")(function* (
    childThreadId: ThreadId,
    approvalId: ApprovalId,
    input: RespondApprovalInput,
  ) {
    const worker = readRemoteWorker(db, childThreadId);
    if (!worker) return;
    const { environment, threadId } = worker.remote;
    yield* client.respondApproval(environment.id, threadId, approvalId, input);
    trigger(environment.id);
  });

  const poll = Effect.sync(() => {
    const live = listAllLiveRemoteDelegations(db);
    for (const d of live) trigger(d.remote.environment.id);
    for (const env of watchers.keys()) {
      if (!live.some((d) => d.remote.environment.id === env)) unwatch(env);
    }
  });

  const start = Effect.fn("RemoteDelegationSupervisor.start")(function* () {
    if (started) return;
    started = true;
    for (const d of listAllLiveRemoteDelegations(db)) {
      const question = readPendingThreadQuestionForDelegation(db, d.id);
      if (question && !question.parentTurnId) hooks?.enqueueQuestion(question);
      for (const approval of readRemoteMirror(db, d.id)?.approvals ?? [])
        hooks?.approvalRequested(d, approval);
    }
    yield* Effect.forkIn(Effect.forever(processNext), scope);
    yield* Effect.forkIn(Effect.forever(poll.pipe(Effect.andThen(Effect.sleep(60_000)))), scope);
    yield* Effect.forkIn(Effect.forever(recover()), scope);
    yield* Effect.forkIn(
      Effect.forever(
        Effect.gen(function* () {
          yield* drainRemoteOutbox(db, client);
          const delay = watchers.size ? 1000 : outboxDelay(db);
          const signal = yield* Queue.take(outboxWake).pipe(Effect.timeoutOption(delay));
          if (signal._tag === "Some") yield* Effect.sleep(1000);
        }),
      ),
      scope,
    );
  });

  const unsubscribe = bus.subscribe((event) => {
    if (event.kind !== "thread.deleted") return;
    wakeOutbox();
    for (const env of watchers.keys()) {
      if (!listLiveRemoteDelegationsByEnv(db, env).length) unwatch(env);
    }
  });
  const unlink = transport.links.onChange((env) => {
    if (listLiveRemoteDelegationsByEnv(db, env).length) trigger(env);
  });
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      detach();
      unlink();
      unsubscribe();
      for (const env of watchers.keys()) unwatch(env);
    }),
  );

  return {
    /** Runs background work for as long as this service lives. */
    fork: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.forkIn(work, scope),
    start,
    adopt,
    bump,
    generation,
    cancelRemoteTask,
    welcome,
    respondApproval,
    bind: (parent: ParentHooks) => {
      hooks = parent;
    },
    begin: (request: PendingRequest) => {
      saveRemoteRequest(db, request);
      sending.add(request.requestId);
    },
    finish: (id: string) => {
      Queue.offerUnsafe(recoveryWake, undefined);
      return sending.delete(id);
    },
    refresh: (env: EnvironmentId, id: string) =>
      Effect.suspend(() => {
        const ids = requested.get(env) ?? new Set<string>();
        ids.add(id);
        requested.set(env, ids);

        return Deferred.await(trigger(env));
      }),
  };
});

export class RemoteDelegationSupervisor extends Context.Service<
  RemoteDelegationSupervisor,
  Effect.Success<typeof make>
>()("scuttle/server/RemoteDelegationSupervisor") {}

export const layer = Layer.effect(RemoteDelegationSupervisor, make);
