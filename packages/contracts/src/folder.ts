import { FolderId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

const Color = Schema.NullOr(Schema.String);
export const Folder = Schema.Struct({
  id: FolderId,
  name: Schema.NonEmptyString,
  color: Color,
  sortOrder: Schema.Finite,
  collapsed: Schema.Boolean,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type Folder = typeof Folder.Type;

export const CreateFolderRequest = Schema.Struct({
  name: Schema.NonEmptyString,
  color: Schema.optionalKey(Color),
  sortOrder: Schema.optionalKey(Schema.Finite),
});
export type CreateFolderRequest = typeof CreateFolderRequest.Type;

export const UpdateFolderRequest = Schema.Struct({
  ...CreateFolderRequest.fields,
  name: Schema.optionalKey(Schema.NonEmptyString),
  collapsed: Schema.optionalKey(Schema.Boolean),
});
export type UpdateFolderRequest = typeof UpdateFolderRequest.Type;

const threadIds = Schema.NonEmptyArray(ThreadId);
export const BulkThreadActionRequest = Schema.Union([
  Schema.Struct({
    threadIds,
    action: Schema.Literal("tag"),
    tag: Schema.NonEmptyString,
    remove: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ threadIds, action: Schema.Literal("folder"), folderId: Schema.NullOr(FolderId) }),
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
