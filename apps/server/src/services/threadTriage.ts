import type { Database } from "bun:sqlite";
import type { OrganizeThreadInput, Thread } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as EventBus from "./EventBus.ts";
import * as ThreadService from "./ThreadService.ts";
import { readThreadById } from "./threadStore.ts";

export class ThreadTriageError extends Schema.TaggedError<ThreadTriageError>()(
  "ThreadTriageError",
  { reason: Schema.Literals(["not-found", "invalid"]), detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

const TRIAGE_COLUMNS = [
  "pinned_at",
  "snoozed_until",
  "snooze_wake_message",
  "archived_at",
  "unread_at",
] as const;

export type TriagePatch = Partial<Record<(typeof TRIAGE_COLUMNS)[number], string | null>>;

export type TriagePlan =
  | { readonly kind: "apply"; readonly patch: TriagePatch; readonly settle: boolean | null }
  | { readonly kind: "invalid"; readonly detail: string };

const apply = (patch: TriagePatch, settle: boolean | null = null): TriagePlan => ({
  kind: "apply",
  patch,
  settle,
});

const CLEAR_SNOOZE = { snoozed_until: null, snooze_wake_message: null } as const;

export const planThreadOrganize = (
  thread: Thread,
  input: OrganizeThreadInput,
  now: Date,
): TriagePlan => {
  const nowIso = now.toISOString();

  switch (input.action) {
    case "pin":
      return apply(
        { pinned_at: thread.pinnedAt ?? nowIso, archived_at: null, ...CLEAR_SNOOZE },
        thread.settledAt === undefined ? null : false,
      );
    case "unpin":
      return apply({ pinned_at: null });
    case "snooze": {
      const wakeAt = Date.parse(input.snoozedUntil);
      if (wakeAt <= now.getTime()) {
        return {
          kind: "invalid",
          detail: `Snooze time ${input.snoozedUntil} is not in the future.`,
        };
      }
      if (thread.status.kind === "needs-input") {
        return {
          kind: "invalid",
          detail: "This thread is waiting on an approval or question. Answer it before snoozing.",
        };
      }
      return apply({
        snoozed_until: new Date(wakeAt).toISOString(),
        snooze_wake_message: input.wakeMessage?.trim() || null,
      });
    }
    case "unsnooze":
      return apply(CLEAR_SNOOZE);
    case "settle":
      return apply({}, true);
    case "unsettle":
      return apply({}, false);
    case "archive":
      return apply({ archived_at: thread.archivedAt ?? nowIso, ...CLEAR_SNOOZE });
    case "unarchive":
      return apply({ archived_at: null });
    case "mark_unread":
      return apply({ unread_at: nowIso });
    case "mark_read":
      return apply({ unread_at: null });
  }
};

export const writeTriagePatch = (db: Database, threadId: string, patch: TriagePatch): void => {
  const columns = TRIAGE_COLUMNS.filter((column) => column in patch);
  if (columns.length === 0) return;

  const assignments = columns.map((column) => `${column} = ?`);
  if ("pinned_at" in patch) assignments.push(patch.pinned_at ? "pinned = 1" : "pinned = 0");
  const values = columns.map((column) => patch[column] ?? null);
  db.query(`UPDATE threads SET ${assignments.join(", ")} WHERE id = ?`).run(...values, threadId);
};

interface DueSnooze {
  readonly id: string;
  readonly snooze_wake_message: string | null;
}

export const listDueSnoozes = (db: Database, now: Date): ReadonlyArray<DueSnooze> =>
  db
    .query<DueSnooze, [string]>(
      "SELECT id, snooze_wake_message FROM threads WHERE snoozed_until IS NOT NULL AND snoozed_until <= ?",
    )
    .all(now.toISOString());

export interface ThreadTriageShape {
  readonly organize: (
    threadId: ThreadId,
    input: OrganizeThreadInput,
  ) => Effect.Effect<Thread, ThreadTriageError>;
  readonly wakeDue: () => Effect.Effect<ReadonlyArray<ThreadId>>;
}

export class ThreadTriage extends Context.Service<ThreadTriage, ThreadTriageShape>()(
  "scuttle/server/ThreadTriage",
) {}

export interface ThreadTriageOptions {
  readonly enableWakeScheduler?: boolean;
  readonly tickIntervalMs?: number;
  readonly now?: () => Date;
}

export const makeThreadTriage = (deps: {
  readonly db: Database;
  readonly eventBus: Pick<EventBus.EventBus["Service"], "publishSync">;
  readonly threads: Pick<ThreadService.ThreadService["Service"], "settle" | "dispatchTurn">;
  readonly now: () => Date;
}): ThreadTriageShape => {
  const { db, eventBus, threads, now } = deps;

  const publish = (threadId: string): Thread | null => {
    const thread = readThreadById(db, threadId);
    if (thread) eventBus.publishSync({ kind: "thread.upserted", thread });
    return thread;
  };

  const organize = Effect.fn("ThreadTriage.organize")(function* (
    threadId: ThreadId,
    input: OrganizeThreadInput,
  ) {
    const thread = readThreadById(db, threadId);
    if (!thread) {
      return yield* new ThreadTriageError({
        reason: "not-found",
        detail: `Thread "${threadId}" was not found.`,
      });
    }

    const plan = planThreadOrganize(thread, input, now());
    if (plan.kind === "invalid") {
      return yield* new ThreadTriageError({ reason: "invalid", detail: plan.detail });
    }

    writeTriagePatch(db, threadId, plan.patch);
    if (plan.settle !== null) {
      yield* threads
        .settle(threadId, plan.settle)
        .pipe(
          Effect.mapError(
            (error) => new ThreadTriageError({ reason: "invalid", detail: error.message }),
          ),
        );
    }

    return publish(threadId) ?? thread;
  });

  const wakeDue = Effect.fn("ThreadTriage.wakeDue")(function* () {
    const at = now();
    const due = listDueSnoozes(db, at);
    for (const row of due) {
      writeTriagePatch(db, row.id, { ...CLEAR_SNOOZE, unread_at: at.toISOString() });
      publish(row.id);
      if (row.snooze_wake_message === null) continue;

      yield* threads
        .dispatchTurn(
          ThreadId.make(row.id),
          { prompt: row.snooze_wake_message, mode: "auto" },
          { origin: "system" },
        )
        .pipe(Effect.ignore);
    }
    return due.map((row) => ThreadId.make(row.id));
  });

  return { organize, wakeDue };
};

const make = (options: ThreadTriageOptions) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const eventBus = yield* EventBus.EventBus;
    const threads = yield* ThreadService.ThreadService;
    const triage = makeThreadTriage({
      db,
      eventBus,
      threads,
      now: options.now ?? (() => new Date()),
    });

    if (options.enableWakeScheduler ?? true) {
      const interval = Duration.millis(options.tickIntervalMs ?? 15_000);
      yield* triage.wakeDue().pipe(
        Effect.catchCause(() => Effect.void),
        Effect.repeat(Schedule.spaced(interval)),
        Effect.forkScoped,
      );
    }

    return ThreadTriage.of(triage);
  });

export const layer = (options: ThreadTriageOptions = {}) =>
  Layer.effect(ThreadTriage, make(options));
