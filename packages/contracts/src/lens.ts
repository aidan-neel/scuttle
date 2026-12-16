import * as Schema from "effect/Schema";

export const LensBox = Schema.Struct({
  id: Schema.String,
  index: Schema.Finite,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  note: Schema.String,
});
export type LensBox = typeof LensBox.Type;

export const LensWindowBounds = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type LensWindowBounds = typeof LensWindowBounds.Type;

export const LensMonitorBounds = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  scaleFactor: Schema.Finite,
});
export type LensMonitorBounds = typeof LensMonitorBounds.Type;

export const LensCrop = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type LensCrop = typeof LensCrop.Type;

export const LensCaptureSession = Schema.Struct({
  sessionId: Schema.String,
  capturedAt: Schema.String,
  appName: Schema.String,
  windowTitle: Schema.String,
  pid: Schema.NullOr(Schema.Finite),
  imageBase64: Schema.String,
  imageWidth: Schema.Finite,
  imageHeight: Schema.Finite,
  windowBounds: Schema.NullOr(LensWindowBounds),
  monitorBounds: Schema.NullOr(LensMonitorBounds),
  imageUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  crop: Schema.optionalKey(Schema.NullOr(LensCrop)),
  cropWidth: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  cropHeight: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  targetThreadId: Schema.NullOr(Schema.String),
  targetThreadTitle: Schema.NullOr(Schema.String),
});
export type LensCaptureSession = typeof LensCaptureSession.Type;

export const LensSubmitPayload = Schema.Struct({
  sessionId: Schema.String,
  imageBase64: Schema.String,
  mimeType: Schema.String,
  appName: Schema.String,
  windowTitle: Schema.String,
  boxes: Schema.Array(LensBox),
  prompt: Schema.String,
  targetThreadId: Schema.NullOr(Schema.String),
});
export type LensSubmitPayload = typeof LensSubmitPayload.Type;

export const LensShortcutResult = Schema.Struct({
  registered: Schema.Boolean,
  accelerator: Schema.NullOr(Schema.String),
});
export type LensShortcutResult = typeof LensShortcutResult.Type;

export const LensTargetThread = Schema.Struct({
  threadId: Schema.NullOr(Schema.String),
  threadTitle: Schema.NullOr(Schema.String),
});
export type LensTargetThread = typeof LensTargetThread.Type;

export const LensErrorEvent = Schema.Struct({
  message: Schema.String,
});
export type LensErrorEvent = typeof LensErrorEvent.Type;

export interface LensOverlayBridge {
  readonly getSession: () => Promise<LensCaptureSession | null>;
  readonly onSession: (listener: (session: LensCaptureSession) => void) => () => void;
  readonly submit: (payload: LensSubmitPayload) => Promise<void>;
  readonly cancel: () => Promise<void>;
}
