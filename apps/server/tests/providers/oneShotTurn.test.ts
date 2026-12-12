import { beforeAll, describe, expect, it } from "bun:test";
import type { ProviderConfig } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { runOneShotTurn } from "../../src/providers/oneShotTurn.ts";
import { hydrateShellPath } from "../../src/providers/shellPath.ts";
import type {
  ApprovalDecision,
  HarnessAdapter,
  HarnessTurnInput,
  HarnessTurnResult,
} from "../../src/providers/types.ts";

const adapter = (
  runTurn: (input: HarnessTurnInput) => Promise<HarnessTurnResult>,
): HarnessAdapter => ({
  kind: "claude",
  probe: () => Effect.die("not used"),
  runTurn,
});

const config: ProviderConfig = {
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "Claude",
  enabled: true,
  binaryPath: "claude",
  launchArgs: "",
};

const turn = {
  config,
  cwd: "/tmp",
  prompt: "hi",
  model: "m",
  runtimeMode: "approval-required",
  interactionMode: "plan",
} as const;

describe("runOneShotTurn", () => {
  beforeAll(hydrateShellPath);

  it("returns the streamed reply and declines every approval", async () => {
    const decisions: ApprovalDecision[] = [];
    const outcome = await runOneShotTurn({
      adapter: adapter(async (input) => {
        input.emit({ kind: "assistant.delta", text: "Hello " });
        input.emit({ kind: "assistant.delta", text: "there" });
        input.emit({
          kind: "approval.requested",
          requestId: "r1",
          approvalKind: "permission",
          title: "Run rm?",
          options: [],
          resolve: (decision) => decisions.push(decision),
        });
        return { finalText: "ignored" };
      }),
      turn,
      timeoutMs: 1_000,
    });
    expect(outcome).toEqual({ kind: "replied", text: "Hello there" });
    expect(decisions).toEqual([{ optionId: "decline", dismissed: true }]);
  });

  it("gives up at the deadline and aborts the provider turn", async () => {
    let aborted = false;
    const outcome = await runOneShotTurn({
      adapter: adapter(
        (input) =>
          new Promise((resolve) => {
            input.signal.addEventListener("abort", () => {
              aborted = true;
              resolve({ interrupted: true });
            });
          }),
      ),
      turn,
      timeoutMs: 20,
    });
    expect(outcome).toEqual({ kind: "failed", reason: "no reply within 20 ms" });
    expect(aborted).toBe(true);
  });

  it("reports a provider error and never starts after an abort", async () => {
    const failed = await runOneShotTurn({
      adapter: adapter(async () => {
        throw new Error("offline");
      }),
      turn,
      timeoutMs: 1_000,
    });
    expect(failed).toEqual({ kind: "failed", reason: "offline" });
    let started = false;
    const controller = new AbortController();
    controller.abort();
    const skipped = await runOneShotTurn({
      adapter: adapter(async () => {
        started = true;
        return {};
      }),
      turn,
      timeoutMs: 1_000,
      signal: controller.signal,
    });
    expect(skipped.kind).toBe("failed");
    expect(started).toBe(false);
  });

  it("stops a runaway reply at the output cap without waiting for the adapter", async () => {
    let aborted = false;
    const outcome = await runOneShotTurn({
      adapter: adapter(
        (input) =>
          new Promise(() => {
            input.signal.addEventListener("abort", () => {
              aborted = true;
            });
            input.emit({ kind: "assistant.delta", text: "x".repeat(50) });
          }),
      ),
      turn,
      timeoutMs: 5_000,
      maxOutputBytes: 10,
    });
    expect(outcome).toEqual({ kind: "failed", reason: "reply longer than 10 bytes" });
    expect(aborted).toBe(true);
  });

  it("counts UTF-8 bytes, not characters, when it caps a streamed reply", async () => {
    const outcome = await runOneShotTurn({
      adapter: adapter(async (input) => {
        input.emit({ kind: "assistant.delta", text: "é".repeat(6) });
        return { finalText: "unused" };
      }),
      turn,
      timeoutMs: 5_000,
      maxOutputBytes: 10,
    });

    expect(outcome).toEqual({ kind: "failed", reason: "reply longer than 10 bytes" });
  });

  it("caps a final-only reply by UTF-8 bytes and keeps one that fits", async () => {
    const finalOnly = (finalText: string) =>
      runOneShotTurn({
        adapter: adapter(async () => ({ finalText })),
        turn,
        timeoutMs: 5_000,
        maxOutputBytes: 10,
      });

    expect(await finalOnly("é".repeat(6))).toEqual({
      kind: "failed",
      reason: "reply longer than 10 bytes",
    });
    expect(await finalOnly("é".repeat(5))).toEqual({ kind: "replied", text: "é".repeat(5) });
  });
});
