import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeClaudeCompactionTracker } from "../../src/providers/claudeCompaction.ts";
import { buildClaudeTurnEnv, claudeAutoCompactWindow } from "../../src/providers/claudeEnv.ts";
import type { HarnessEvent } from "../../src/providers/types.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { removeDir } from "../support/removeDir.ts";

const status = (value: string | null, extra: Record<string, unknown> = {}) => ({
  type: "system",
  subtype: "status",
  status: value,
  ...extra,
});
const boundary = (metadata?: Record<string, unknown>) => ({
  type: "system",
  subtype: "compact_boundary",
  ...(metadata ? { compact_metadata: metadata } : {}),
});

const track = (
  steps: ReadonlyArray<{ readonly at: number; readonly event?: unknown; readonly end?: true }>,
) => {
  const events: HarnessEvent[] = [];
  let clock = 0;
  const tracker = makeClaudeCompactionTracker(
    (event) => events.push(event),
    () => clock,
  );
  for (const step of steps) {
    clock = step.at;
    if (step.end) tracker.turnEnded();
    else tracker.handleSystemEvent(step.event);
  }
  return events;
};

const started = (key = "context-compaction-1"): HarnessEvent => ({
  kind: "activity.started",
  key,
  activityKind: "compaction",
  label: "Compacted context",
  activeLabel: "Compacting context",
});
const finished = (
  durationMs: number,
  detail?: string,
  key = "context-compaction-1",
): HarnessEvent => ({
  kind: "activity.updated",
  key,
  status: "completed",
  durationMs,
  ...(detail ? { detail } : {}),
});

describe("makeClaudeCompactionTracker", () => {
  it("opens one activity across heartbeats and closes it at the boundary with the token count", () => {
    const events = track([
      { at: 0, event: status("compacting") },
      { at: 30_000, event: status("compacting", { compact_output_chars: 900 }) },
      { at: 31_000, event: status("requesting") },
      { at: 60_000, event: boundary({ trigger: "auto", pre_tokens: 167_250 }) },
      { at: 61_000, event: status(null, { compact_result: "success" }) },
    ]);
    expect(events).toEqual([
      started(),
      finished(60_000, "167,250 tokens before compaction (auto)"),
    ]);
  });

  it("adds the token count without lengthening the duration when the boundary comes after null", () => {
    const events = track([
      { at: 0, event: status("compacting") },
      { at: 40_000, event: status(null, { compact_result: "success" }) },
      { at: 45_000, event: boundary({ pre_tokens: 100, post_tokens: 20 }) },
    ]);
    expect(events).toEqual([
      started(),
      finished(40_000),
      finished(40_000, "100 tokens before compaction, 20 tokens after"),
    ]);
  });

  it("marks a failed compaction and does not attach a later boundary to it", () => {
    const events = track([
      { at: 0, event: status("compacting") },
      { at: 5_000, event: status(null, { compact_result: "failed", compact_error: "overloaded" }) },
      { at: 9_000, event: boundary({ duration_ms: 1_200 }) },
    ]);
    expect(events).toEqual([
      started(),
      {
        kind: "activity.updated",
        key: "context-compaction-1",
        status: "failed",
        durationMs: 5_000,
        detail: "overloaded",
      },
      started("context-compaction-2"),
      finished(1_200, undefined, "context-compaction-2"),
    ]);
  });

  it("records a boundary that arrives without any status frame", () => {
    expect(track([{ at: 10, event: boundary({ pre_tokens: 5_000, duration_ms: 800 }) }])).toEqual([
      started(),
      finished(800, "5,000 tokens before compaction"),
    ]);
    expect(track([{ at: 10, event: boundary() }])).toEqual([started(), finished(0)]);
  });

  it("tracks a second compaction in the same turn as its own activity", () => {
    const events = track([
      { at: 0, event: status("compacting") },
      { at: 10, event: status(null) },
      { at: 100, event: status("compacting") },
      { at: 130, event: status(null) },
    ]);
    expect(events).toEqual([
      started(),
      finished(10),
      started("context-compaction-2"),
      finished(30, undefined, "context-compaction-2"),
    ]);
  });

  it("closes an open compaction when the turn ends and ignores unrelated frames", () => {
    expect(
      track([
        { at: 0, event: { type: "system", subtype: "init" } },
        { at: 0, event: status(null) },
        { at: 0, event: { type: "system", subtype: "status", status: 7 } },
        { at: 0, event: status("compacting") },
        { at: 700, end: true },
        { at: 900, end: true },
      ]),
    ).toEqual([started(), finished(700)]);
  });
});

describe("claudeAdapter compaction", () => {
  const tempDirs: string[] = [];
  const previousPct = process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE;
  const previousWindow = process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  afterEach(() => {
    if (previousPct === undefined) delete process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE;
    else process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = previousPct;
    if (previousWindow === undefined) delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
    else process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = previousWindow;
    while (tempDirs.length > 0) removeDir(tempDirs.pop()!);
  });

  const runFake = async (
    configEnv?: Record<string, string>,
    budget?: { readonly compactAtTokens?: number; readonly contextWindowTokens?: number },
  ) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-claude-compact-"));
    tempDirs.push(dir);
    const frames = [
      status("compacting"),
      boundary({ trigger: "auto", pre_tokens: 150_000 }),
      status(null),
    ];
    const binary = writeFakeScript(
      dir,
      "fake-claude",
      `const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", () => {
  for (const frame of ${JSON.stringify(frames)}) process.stdout.write(JSON.stringify(frame) + "\\n");
  process.stdout.write(JSON.stringify({ type: "result", is_error: false, result: "override=" + process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE + ";window=" + process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW }) + "\\n");
});`,
    );
    const events: HarnessEvent[] = [];
    const outcome = await claudeAdapter.runTurn({
      config: { ...makeClaudeConfig(binary), ...(configEnv ? { env: configEnv } : {}) },
      cwd: dir,
      prompt: "Go",
      model: "claude-sonnet-5-5",
      runtimeMode: "auto",
      interactionMode: "default",
      ...budget,
      signal: new AbortController().signal,
      emit: (event) => events.push(event),
    });
    return { outcome, events };
  };

  it("emits a compaction activity from the stream and ignores shell overrides", async () => {
    process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = "50";
    process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = "200000";
    const { outcome, events } = await runFake();
    expect(outcome.finalText).toBe("override=undefined;window=undefined");
    expect(events.filter((e) => e.kind.startsWith("activity."))).toMatchObject([
      { kind: "activity.started", activityKind: "compaction", activeLabel: "Compacting context" },
      {
        kind: "activity.updated",
        status: "completed",
        detail: "150,000 tokens before compaction (auto)",
      },
    ]);
  });

  it("passes an override configured on the provider through to Claude", async () => {
    process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = "50";
    const { outcome } = await runFake(
      { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "80" },
      { compactAtTokens: 400_000, contextWindowTokens: 1_000_000 },
    );
    expect(outcome.finalText).toBe("override=80;window=undefined");
  });

  it("forwards Scuttle's compactAtTokens budget as CLAUDE_CODE_AUTO_COMPACT_WINDOW", async () => {
    process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = "200000";
    const { outcome } = await runFake(undefined, {
      compactAtTokens: 400_000,
      contextWindowTokens: 1_000_000,
    });
    expect(outcome.finalText).toBe("override=undefined;window=433000");
  });

  it("clamps claudeAutoCompactWindow to the minimum and physical context window", () => {
    expect(claudeAutoCompactWindow(400_000, 1_000_000)).toBe(433_000);
    expect(claudeAutoCompactWindow(180_000, 200_000)).toBe(200_000);
    expect(claudeAutoCompactWindow(50_000, 200_000)).toBe(100_000);
    const env = buildClaudeTurnEnv(
      { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "200000" },
      { DISABLE_AUTO_COMPACT: "1" },
      undefined,
      { compactAtTokens: 400_000, contextWindowTokens: 1_000_000 },
    );
    expect(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined();
    expect(env.DISABLE_AUTO_COMPACT).toBe("1");
  });
});
