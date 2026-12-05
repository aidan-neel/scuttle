import type { Database } from "bun:sqlite";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sqlite from "../persistence/Sqlite.ts";
import { AttachmentService, deleteUnreferencedAttachments } from "./AttachmentService.ts";

export const STALE_UPLOAD_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes uploads older than a day that nothing references, such as an image removed from the
 * composer just before the app quit, whose delete request never left.
 */
export const sweepStaleAttachments = (db: Database, now: Date): Promise<ReadonlySet<string>> => {
  const cutoff = new Date(now.getTime() - STALE_UPLOAD_AGE_MS).toISOString();
  const ids = db
    .query<{ readonly id: string }, [string]>("SELECT id FROM attachments WHERE created_at < ?")
    .all(cutoff)
    .map((row) => row.id);

  return deleteUnreferencedAttachments(db, ids);
};

const sweepOnBoot = Effect.fn("AttachmentService.sweepStale")(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const now = new Date(yield* Clock.currentTimeMillis);
  const swept = yield* Effect.tryPromise({
    try: () => sweepStaleAttachments(db, now),
    catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
  });
  if (swept.size > 0)
    yield* Effect.logInfo(`Deleted ${swept.size} unused images older than a day.`);
});

/** Needs AttachmentService so the sweep looks in the configured attachments folder. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* AttachmentService;
    yield* Effect.forkScoped(
      sweepOnBoot().pipe(
        Effect.catch((detail) => Effect.logWarning(`Unused old images were not swept: ${detail}`)),
      ),
    );
  }),
);
