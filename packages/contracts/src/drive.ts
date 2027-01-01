import { DriveRevisionId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const DriveScope = Schema.Literals(["global", "project", "captain", "automation"]);
export type DriveScope = typeof DriveScope.Type;

export const DriveEntry = Schema.Struct({
  path: Schema.String,
  kind: Schema.Literals(["file", "dir"]),
  sizeBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  updatedAt: Schema.String,
});
export type DriveEntry = typeof DriveEntry.Type;

export const DriveFileContent = Schema.Struct({
  scope: DriveScope,
  scopeId: Schema.String,
  path: Schema.String,
  content: Schema.String,
  updatedAt: Schema.String,
  revisionId: Schema.NullOr(DriveRevisionId),
});
export type DriveFileContent = typeof DriveFileContent.Type;

export const DriveRevision = Schema.Struct({
  id: DriveRevisionId,
  message: Schema.String,
  author: Schema.optionalKey(Schema.String),
  timestamp: Schema.String,
  changedPaths: Schema.Array(Schema.String),
});
export type DriveRevision = typeof DriveRevision.Type;

export const WriteDriveFileRequest = Schema.Struct({
  path: Schema.NonEmptyString,
  content: Schema.String,
  message: Schema.optionalKey(Schema.String),
});
export type WriteDriveFileRequest = typeof WriteDriveFileRequest.Type;

export const RestoreDriveRevisionRequest = Schema.Struct({
  revisionId: DriveRevisionId,
  path: Schema.optionalKey(Schema.NonEmptyString),
});
export type RestoreDriveRevisionRequest = typeof RestoreDriveRevisionRequest.Type;
