import type { Database } from "bun:sqlite";
import {
  ReviewSummary,
  ReviewFinding,
  ReviewMessage,
  ReviewDiffFile,
  type ReviewStatus,
} from "@scuttle/contracts";
import type { ProjectId, ReviewId, ReviewFindingId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import type { EventBus } from "../EventBus.ts";

const summary = Schema.decodeUnknownSync(Schema.fromJsonString(ReviewSummary));
const finding = Schema.decodeUnknownSync(Schema.fromJsonString(ReviewFinding));
const message = Schema.decodeUnknownSync(Schema.fromJsonString(ReviewMessage));
const diff = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(ReviewDiffFile)));

export interface ReviewFilter {
  readonly projectId?: ProjectId;
  readonly status?: ReviewStatus;
  readonly limit?: number;
}

export const makeSeenStore = (db: Database) => {
  const check = db.query("SELECT 1 FROM auto_review_seen WHERE project_id=? AND event_key=?");
  const insert = db.query("INSERT OR IGNORE INTO auto_review_seen VALUES (?,?)");
  const seen = (id: ProjectId, key: string) => check.get(id, key) !== null;
  const record = db.transaction((id: ProjectId, keys: readonly string[]) => {
    for (const key of keys) insert.run(id, key);
  });
  return { seen, record };
};

export const makeReviewStore = (db: Database, bus: EventBus["Service"]) => {
  const publish = (review: ReviewSummary) => bus.publishSync({ kind: "review.upserted", review });
  const { seen, record } = makeSeenStore(db);
  const enqueue = db.transaction((review: ReviewSummary, keys: readonly string[]) => {
    if (keys.length && keys.every((key) => seen(review.projectId, key))) return false;
    record(review.projectId, keys);
    db.run("INSERT INTO reviews(id,project_id,status,created_at,summary_json) VALUES (?,?,?,?,?)", [
      review.id,
      review.projectId,
      review.status,
      review.createdAt,
      JSON.stringify(review),
    ]);
    return true;
  });
  const insert = (review: ReviewSummary, keys: readonly string[]) => {
    if (!enqueue(review, keys)) return false;
    publish(review);
    return true;
  };
  const get = (id: ReviewId) => {
    const row = db
      .query<{ summary_json: string }, [string]>("SELECT summary_json FROM reviews WHERE id=?")
      .get(id);
    return row ? summary(row.summary_json) : null;
  };
  const list = ({ projectId, status, limit = 100 }: ReviewFilter) =>
    db
      .query<{ summary_json: string }, [string | null, string | null, number]>(
        `SELECT summary_json FROM reviews WHERE (?1 IS NULL OR project_id=?1)
      AND (?2 IS NULL OR status=?2) ORDER BY created_at DESC, rowid DESC LIMIT ?3`,
      )
      .all(projectId ?? null, status ?? null, limit)
      .map((row) => summary(row.summary_json));
  const detail = (review: ReviewSummary) => ({
    review,
    findings: db
      .query<{ finding_json: string }, [string]>(
        "SELECT finding_json FROM review_findings WHERE review_id=? ORDER BY rowid",
      )
      .all(review.id)
      .map((row) => finding(row.finding_json)),
    messages: db
      .query<{ message_json: string }, [string]>(
        "SELECT message_json FROM review_messages WHERE review_id=? ORDER BY rowid",
      )
      .all(review.id)
      .map((row) => message(row.message_json)),
    diffFiles: diff(
      db
        .query<{ diff_json: string }, [string]>("SELECT diff_json FROM reviews WHERE id=?")
        .get(review.id)?.diff_json,
    ),
  });
  const save = (review: ReviewSummary, findings?: readonly ReviewFinding[]) => {
    const current = { ...review, updatedAt: new Date().toISOString() };
    db.transaction(() => {
      db.run("UPDATE reviews SET status=?, summary_json=? WHERE id=?", [
        current.status,
        JSON.stringify(current),
        current.id,
      ]);
      for (const item of findings ?? []) {
        db.run(
          "INSERT INTO review_findings VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET finding_json=excluded.finding_json WHERE review_id=excluded.review_id",
          [item.id, current.id, JSON.stringify(item)],
        );
      }
    })();
    publish(current);
    return current;
  };
  const setDiff = (id: ReviewId, files: readonly ReviewDiffFile[]) =>
    db.run("UPDATE reviews SET diff_json=? WHERE id=?", [JSON.stringify(files), id]);
  const getFinding = (id: ReviewId, findingId: ReviewFindingId) => {
    const row = db
      .query<{ finding_json: string }, [string, string]>(
        "SELECT finding_json FROM review_findings WHERE review_id=? AND id=?",
      )
      .get(id, findingId);
    return row ? finding(row.finding_json) : null;
  };
  const addMessages = db.transaction((messages: readonly ReviewMessage[]) => {
    for (const item of messages)
      db.run("INSERT INTO review_messages VALUES(?,?,?)", [
        item.id,
        item.reviewId,
        JSON.stringify(item),
      ]);
  });
  const remove = (id: ReviewId) => {
    db.run("DELETE FROM reviews WHERE id=?", [id]);
    bus.publishSync({ kind: "review.deleted", reviewId: id });
  };
  return { insert, get, list, detail, save, setDiff, getFinding, addMessages, remove };
};
