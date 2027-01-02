import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

const threadIds = Schema.NonEmptyArray(ThreadId);
export const BulkThreadActionRequest = Schema.Union([
  Schema.Struct({
    threadIds,
    action: Schema.Literal("tag"),
    tag: Schema.NonEmptyString,
    remove: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    threadIds,
    action: Schema.Literal("captain"),
    captainThreadId: Schema.NullOr(ThreadId),
  }),
  Schema.Struct({ threadIds, action: Schema.Literal("pin"), pinned: Schema.Boolean }),
  Schema.Struct({ threadIds, action: Schema.Literal("settle") }),
  Schema.Struct({ threadIds, action: Schema.Literal("archive") }),
  Schema.Struct({ threadIds, action: Schema.Literal("delete") }),
]);
export type BulkThreadActionRequest = typeof BulkThreadActionRequest.Type;
