import {
  DesignArtboardId,
  DesignCommentId,
  DesignFileId,
  DesignPageId,
  ProjectId,
  ThreadId,
} from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const DesignToken = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  value: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  group: Schema.optionalKey(Schema.String),
});
export type DesignToken = typeof DesignToken.Type;

export const DesignPage = Schema.Struct({
  id: DesignPageId,
  fileId: DesignFileId,
  name: Schema.String,
  orderIndex: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type DesignPage = typeof DesignPage.Type;

export const DesignArtboard = Schema.Struct({
  id: DesignArtboardId,
  fileId: DesignFileId,
  pageId: DesignPageId,
  name: Schema.String,
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
  fitContent: Schema.Boolean,
  background: Schema.String,
  html: Schema.String,
  css: Schema.String,
  working: Schema.Boolean,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type DesignArtboard = typeof DesignArtboard.Type;

export const DesignFile = Schema.Struct({
  id: DesignFileId,
  projectId: Schema.optionalKey(ProjectId),
  threadId: Schema.optionalKey(ThreadId),
  name: Schema.String,
  pageCount: Schema.optionalKey(Schema.Number),
  artboardCount: Schema.optionalKey(Schema.Number),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type DesignFile = typeof DesignFile.Type;

export const DesignSelection = Schema.Struct({
  fileId: DesignFileId,
  pageId: Schema.optionalKey(DesignPageId),
  artboardId: Schema.optionalKey(DesignArtboardId),
  nodeIds: Schema.Array(Schema.String),
  updatedAt: Schema.String,
});
export type DesignSelection = typeof DesignSelection.Type;

export const DesignPresence = Schema.Struct({
  threadId: ThreadId,
  fileId: DesignFileId,
  artboardId: DesignArtboardId,
  nodeId: Schema.optionalKey(Schema.String),
  label: Schema.String,
  updatedAt: Schema.String,
});
export type DesignPresence = typeof DesignPresence.Type;

export const DesignCommentOpenState = Schema.Struct({
  kind: Schema.Literals(["open"]),
});

export const DesignCommentResolvedState = Schema.Struct({
  kind: Schema.Literals(["resolved"]),
  resolvedAt: Schema.String,
});

export const DesignCommentState = Schema.Union([
  DesignCommentOpenState,
  DesignCommentResolvedState,
]);
export type DesignCommentState = typeof DesignCommentState.Type;

export const DesignComment = Schema.Struct({
  id: DesignCommentId,
  fileId: DesignFileId,
  artboardId: DesignArtboardId,
  nodeId: Schema.optionalKey(Schema.String),
  x: Schema.Number,
  y: Schema.Number,
  body: Schema.String,
  state: DesignCommentState,
  createdAt: Schema.String,
});
export type DesignComment = typeof DesignComment.Type;

export const CreateDesignCommentInput = Schema.Struct({
  artboardId: DesignArtboardId,
  nodeId: Schema.optionalKey(Schema.String),
  x: Schema.Number,
  y: Schema.Number,
  body: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
});
export type CreateDesignCommentInput = typeof CreateDesignCommentInput.Type;

export const UpdateDesignCommentInput = Schema.Struct({
  body: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000))),
  resolved: Schema.optionalKey(Schema.Boolean),
});
export type UpdateDesignCommentInput = typeof UpdateDesignCommentInput.Type;

export const DesignFileDetail = Schema.Struct({
  file: DesignFile,
  pages: Schema.Array(DesignPage),
  tokens: Schema.Array(DesignToken),
  artboards: Schema.Array(DesignArtboard),
  comments: Schema.optionalKey(Schema.Array(DesignComment)),
  selection: Schema.optionalKey(DesignSelection),
});
export type DesignFileDetail = typeof DesignFileDetail.Type;

export const DesignWriteMode = Schema.Literals([
  "insert-children",
  "replace-children",
  "replace-node",
  "prepend-children",
]);
export type DesignWriteMode = typeof DesignWriteMode.Type;

export const DesignJsxFormat = Schema.Literals(["tailwind", "inline-styles"]);
export type DesignJsxFormat = typeof DesignJsxFormat.Type;

export const CreateDesignFileInput = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  projectId: Schema.optionalKey(ProjectId),
  threadId: Schema.optionalKey(ThreadId),
});
export type CreateDesignFileInput = typeof CreateDesignFileInput.Type;

export const CreateDesignPageInput = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
});
export type CreateDesignPageInput = typeof CreateDesignPageInput.Type;

export const UpsertDesignTokensInput = Schema.Struct({
  tokens: Schema.Array(DesignToken),
});
export type UpsertDesignTokensInput = typeof UpsertDesignTokensInput.Type;

export const CreateDesignArtboardInput = Schema.Struct({
  pageId: Schema.optionalKey(DesignPageId),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number),
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
  fitContent: Schema.optionalKey(Schema.Boolean),
  background: Schema.optionalKey(Schema.String),
  html: Schema.optionalKey(Schema.String),
  css: Schema.optionalKey(Schema.String),
});
export type CreateDesignArtboardInput = typeof CreateDesignArtboardInput.Type;

export const UpdateDesignArtboardInput = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number),
  fitContent: Schema.optionalKey(Schema.Boolean),
  background: Schema.optionalKey(Schema.String),
  html: Schema.optionalKey(Schema.String),
  css: Schema.optionalKey(Schema.String),
  working: Schema.optionalKey(Schema.Boolean),
});
export type UpdateDesignArtboardInput = typeof UpdateDesignArtboardInput.Type;

export const WriteDesignHtmlInput = Schema.Struct({
  targetNodeId: Schema.optionalKey(Schema.String),
  mode: Schema.optionalKey(DesignWriteMode),
  html: Schema.String,
  css: Schema.optionalKey(Schema.String),
});
export type WriteDesignHtmlInput = typeof WriteDesignHtmlInput.Type;

export const UpdateDesignStylesInput = Schema.Struct({
  nodeIds: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
  styles: Schema.Record(Schema.String, Schema.String),
});
export type UpdateDesignStylesInput = typeof UpdateDesignStylesInput.Type;

export const SetDesignTextInput = Schema.Struct({
  nodeId: Schema.String.check(Schema.isMinLength(1)),
  text: Schema.String,
});
export type SetDesignTextInput = typeof SetDesignTextInput.Type;

export const UpdateDesignSelectionInput = Schema.Struct({
  pageId: Schema.optionalKey(DesignPageId),
  artboardId: Schema.optionalKey(DesignArtboardId),
  nodeIds: Schema.Array(Schema.String),
});
export type UpdateDesignSelectionInput = typeof UpdateDesignSelectionInput.Type;

export const DesignNodeInfo = Schema.Struct({
  nodeId: Schema.String,
  artboardId: DesignArtboardId,
  tag: Schema.String,
  name: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  classes: Schema.Array(Schema.String),
  inlineStyles: Schema.Record(Schema.String, Schema.String),
  childCount: Schema.Number,
  html: Schema.optionalKey(Schema.String),
});
export type DesignNodeInfo = typeof DesignNodeInfo.Type;

export const DesignExportResult = Schema.Struct({
  artboardId: DesignArtboardId,
  nodeId: Schema.optionalKey(Schema.String),
  scale: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
  mimeType: Schema.Literals(["image/png"]),
  base64: Schema.String,
  filePath: Schema.optionalKey(Schema.String),
});
export type DesignExportResult = typeof DesignExportResult.Type;

export const DesignJsxResult = Schema.Struct({
  artboardId: DesignArtboardId,
  nodeId: Schema.optionalKey(Schema.String),
  format: DesignJsxFormat,
  code: Schema.String,
  css: Schema.optionalKey(Schema.String),
});
export type DesignJsxResult = typeof DesignJsxResult.Type;
