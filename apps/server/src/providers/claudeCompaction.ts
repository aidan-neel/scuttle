import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { HarnessEvent } from "./types.ts";

const TokenCount = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

const StatusFrame = Schema.Struct({
  subtype: Schema.Literal("status"),
  status: Schema.NullOr(Schema.String),
  compact_result: Schema.optionalKey(Schema.String),
  compact_error: Schema.optionalKey(Schema.String),
});

const BoundaryFrame = Schema.Struct({
  subtype: Schema.Literal("compact_boundary"),
  compact_metadata: Schema.optionalKey(
    Schema.Struct({
      trigger: Schema.optionalKey(Schema.String),
      pre_tokens: Schema.optionalKey(TokenCount),
      post_tokens: Schema.optionalKey(TokenCount),
      duration_ms: Schema.optionalKey(TokenCount),
    }),
  ),
});
type BoundaryMetadata = NonNullable<(typeof BoundaryFrame.Type)["compact_metadata"]>;

const decodeFrame = Schema.decodeUnknownOption(Schema.Union([StatusFrame, BoundaryFrame]));

const tokens = (count: number) => `${count.toLocaleString("en-US")} tokens`;

const describeBoundary = (metadata: BoundaryMetadata): string | undefined => {
  const { trigger, pre_tokens: before, post_tokens: after } = metadata;
  if (before === undefined) return undefined;
  const size = `${tokens(before)} before compaction`;
  const kept = after === undefined ? "" : `, ${tokens(after)} after`;
  return `${size}${kept}${trigger ? ` (${trigger})` : ""}`;
};

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "compacting"; readonly key: string; readonly startedMs: number }
  | { readonly kind: "awaiting-boundary"; readonly key: string; readonly durationMs: number };

export const makeClaudeCompactionTracker = (
  emit: (event: HarnessEvent) => void,
  now: () => number = Date.now,
) => {
  let phase: Phase = { kind: "idle" };
  let sequence = 0;

  const start = (): string => {
    sequence += 1;
    const key = `context-compaction-${sequence}`;
    phase = { kind: "compacting", key, startedMs: now() };
    emit({
      kind: "activity.started",
      key,
      activityKind: "compaction",
      label: "Compacted context",
      activeLabel: "Compacting context",
    });
    return key;
  };

  const finish = (
    key: string,
    status: "completed" | "failed",
    durationMs: number,
    detail?: string,
  ) => emit({ kind: "activity.updated", key, status, durationMs, ...(detail ? { detail } : {}) });

  const elapsed = (startedMs: number) => Math.max(0, now() - startedMs);

  const onStatus = (frame: typeof StatusFrame.Type) => {
    // Claude repeats "compacting" as a heartbeat, and "requesting" can arrive mid-compaction.
    if (frame.status === "compacting") {
      if (phase.kind !== "compacting") start();
      return;
    }
    if (frame.status !== null || phase.kind !== "compacting") return;
    const { key } = phase;
    const durationMs = elapsed(phase.startedMs);
    if (frame.compact_result === "failed") {
      phase = { kind: "idle" };
      finish(key, "failed", durationMs, frame.compact_error);
      return;
    }
    phase = { kind: "awaiting-boundary", key, durationMs };
    finish(key, "completed", durationMs);
  };

  const onBoundary = (metadata: BoundaryMetadata) => {
    const detail = describeBoundary(metadata);
    const open = phase;
    phase = { kind: "idle" };
    switch (open.kind) {
      case "compacting":
        finish(open.key, "completed", elapsed(open.startedMs), detail);
        return;
      case "awaiting-boundary":
        finish(open.key, "completed", open.durationMs, detail);
        return;
      case "idle": {
        const key = start();
        phase = { kind: "idle" };
        finish(key, "completed", metadata.duration_ms ?? 0, detail);
        return;
      }
    }
  };

  return {
    handleSystemEvent: (event: unknown) => {
      const frame = Option.getOrUndefined(decodeFrame(event));
      if (frame === undefined) return;
      if (frame.subtype === "status") onStatus(frame);
      else onBoundary(frame.compact_metadata ?? {});
    },
    turnEnded: () => {
      if (phase.kind === "compacting") {
        finish(phase.key, "completed", elapsed(phase.startedMs));
      }
      phase = { kind: "idle" };
    },
  };
};
