import type { Database } from "bun:sqlite";
import {
  type EnvironmentId,
  type LeadLinkPoll,
  type LeadLinkRequest,
  LeadLinkPollResult,
  type ServerPushEvent,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { SqliteDatabase } from "../../../persistence/Sqlite.ts";
import { readDelegationByChildThreadId } from "../../agent/agentWorkStore.ts";
import { EventBus } from "../../EventBus.ts";
import { ThreadService } from "../../ThreadService.ts";
import { listLinkedLeads } from "./crewHandover.ts";
import { EnvironmentTransport } from "./EnvironmentTransport.ts";
import { LEAD_LINK_PATH } from "./leadLinkPaths.ts";
import { answerLeadRequest } from "./leadLinkRequests.ts";
import { readLeadIdentity } from "./leadIdentity.ts";
import { RemoteDelegationSupervisor } from "./RemoteDelegationSupervisor.ts";

/** Longer than the lead's machine holds a poll open. */
const POLL_TIMEOUT_MS = 40_000;
const RETRY_DELAYS_MS = [500, 2_000, 5_000, 15_000];
const MAX_RETRY_MS = 30_000;
const CHANGE_DEBOUNCE_MS = 200;
const SETTLE_INTERVAL_MS = 1_000;
const REFRESH_INTERVAL_MS = 30_000;

/**
 * Keeps the machines of a moved lead in touch after a restart or a lost connection: it finishes
 * moves that stopped halfway, and it stays connected to every machine whose lead has workers here.
 */
export const startLeadLinks = Effect.fn("LeadLinks.start")(function* () {
  const { db } = yield* SqliteDatabase;
  const bus = yield* EventBus;
  const transport = yield* EnvironmentTransport;
  const threads = yield* ThreadService;
  const supervisor = yield* RemoteDelegationSupervisor;
  const linked = new Set<EnvironmentId>();
  const changed = new Set<EnvironmentId>();
  const isLinked = (id: EnvironmentId) => listLinkedLeads(db).some((lead) => lead.id === id);

  const send = Effect.fn("LeadLinks.send")(function* (
    id: EnvironmentId,
    message: Pick<LeadLinkPoll, "replies" | "wait" | "changed">,
  ) {
    const { binding, aliases } = readLeadIdentity(db, yield* transport.self());
    const body: LeadLinkPoll = { machine: binding, aliases, ...message };
    return yield* transport.call(
      id,
      { method: "POST", path: LEAD_LINK_PATH, body, timeoutMs: POLL_TIMEOUT_MS },
      LeadLinkPollResult,
    );
  });

  const answer = Effect.fn("LeadLinks.answer")(function* (
    id: EnvironmentId,
    request: LeadLinkRequest,
  ) {
    const lead = listLinkedLeads(db).find((candidate) => candidate.id === id);
    if (!lead) return;
    const reply = yield* answerLeadRequest(db, lead, request);
    yield* send(id, { replies: [reply], wait: false, changed: false });
  });

  /** One long poll after another, until no lead on that machine has workers here. */
  const follow = Effect.fn("LeadLinks.follow")(function* (id: EnvironmentId) {
    let failures = 0;
    while (isLinked(id)) {
      const hadNews = changed.delete(id);
      const result = yield* send(id, { replies: [], wait: true, changed: hadNews }).pipe(
        Effect.result,
      );
      if (result._tag === "Success") {
        failures = 0;
        for (const request of result.success.requests) {
          yield* supervisor.fork(answer(id, request).pipe(Effect.ignore));
        }
        continue;
      }

      if (hadNews) changed.add(id);
      yield* Effect.sleep(RETRY_DELAYS_MS[failures++] ?? MAX_RETRY_MS);
    }
  });

  const followAll = Effect.suspend(() =>
    Effect.forEach(
      listLinkedLeads(db).filter(({ id }) => !linked.has(id)),
      ({ id }) => {
        linked.add(id);
        return supervisor.fork(
          follow(id).pipe(Effect.ensuring(Effect.sync(() => linked.delete(id)))),
        );
      },
      { discard: true },
    ),
  );

  const announceChanges = Effect.suspend(() =>
    Effect.forEach(
      [...changed],
      (id) => {
        changed.delete(id);
        return send(id, { replies: [], wait: false, changed: true }).pipe(
          Effect.catch(() => Effect.sync(() => changed.add(id))),
        );
      },
      { concurrency: "unbounded", discard: true },
    ),
  );

  const leadsMoved = yield* Queue.sliding<void>(1);
  const workersChanged = yield* Queue.sliding<void>(1);
  const unsubscribe = bus.subscribe((event) => {
    if (event.kind === "thread.environmentHandoff") Queue.offerUnsafe(leadsMoved, undefined);
    if (linked.size === 0) return;

    const parentThreadId = parentOfChangedWorker(db, event);
    const lead = parentThreadId && findLeadOf(db, parentThreadId);
    if (!lead) return;
    changed.add(lead.id);
    Queue.offerUnsafe(workersChanged, undefined);
  });

  yield* supervisor.fork(
    Effect.forever(threads.settleHandoffs().pipe(Effect.andThen(Effect.sleep(SETTLE_INTERVAL_MS)))),
  );
  yield* supervisor.fork(
    Effect.forever(
      Queue.take(workersChanged).pipe(
        Effect.andThen(Effect.sleep(CHANGE_DEBOUNCE_MS)),
        Effect.andThen(announceChanges),
      ),
    ),
  );
  yield* supervisor.fork(
    Effect.forever(
      followAll.pipe(
        Effect.andThen(Queue.take(leadsMoved).pipe(Effect.timeoutOption(REFRESH_INTERVAL_MS))),
      ),
    ).pipe(Effect.ensuring(Effect.sync(unsubscribe))),
  );
});

const findLeadOf = (db: Database, threadId: ThreadId) =>
  listLinkedLeads(db).find(({ threadIds }) => threadIds.includes(threadId));

const parentOfChangedWorker = (db: Database, event: ServerPushEvent): ThreadId | undefined => {
  switch (event.kind) {
    case "agent.delegation.upserted":
      return event.delegation.parentThreadId;
    case "agent.delegation.question.upserted":
      return event.question.parentThreadId;
    case "approval.updated":
      return readDelegationByChildThreadId(db, event.approval.threadId)?.parentThreadId;
    case "thread.upserted":
      return readDelegationByChildThreadId(db, event.thread.id)?.parentThreadId;
    default:
      return undefined;
  }
};
