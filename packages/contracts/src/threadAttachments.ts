import * as Schema from "effect/Schema";

const AttachmentKind = Schema.Literals(["image", "file"]);

export const ThreadAttachment = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  kind: Schema.optionalKey(AttachmentKind),
  name: Schema.String,
  path: Schema.optionalKey(Schema.String),
  content: Schema.optionalKey(Schema.String),
  mimeType: Schema.optionalKey(Schema.String),
  sizeBytes: Schema.optionalKey(Schema.Number),
});
export type ThreadAttachment = typeof ThreadAttachment.Type;

export const UploadedAttachment = Schema.Struct({
  id: Schema.String,
  kind: AttachmentKind,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  url: Schema.String,
});
export type UploadedAttachment = typeof UploadedAttachment.Type;

export const LocalImageStatus = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("viewable"), mimeType: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("unavailable"), reason: Schema.String }),
]);
export type LocalImageStatus = typeof LocalImageStatus.Type;

export const AssistantAttachment = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  caption: Schema.optionalKey(Schema.String),
});
export type AssistantAttachment = typeof AssistantAttachment.Type;
