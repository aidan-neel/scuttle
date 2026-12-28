import { runHarnessTurn } from "./registry.ts";
import { hydrateShellPath } from "./shellPath.ts";
import type { HarnessAdapter, HarnessEvent, HarnessTurnInput } from "./types.ts";

export type OneShotOutcome =
  | { readonly kind: "replied"; readonly text: string }
  | { readonly kind: "failed"; readonly reason: string };

const DECLINE = { optionId: "decline", dismissed: true } as const;

/**
 * Runs one provider turn that nobody watches: its events reach no thread, every approval it asks
 * for is declined, and it stops at the deadline or when `signal` aborts.
 */
export const runOneShotTurn = async (input: {
  readonly adapter: HarnessAdapter;
  readonly turn: Omit<HarnessTurnInput, "signal" | "emit">;
  readonly timeoutMs: number;
  readonly maxOutputBytes?: number;
  readonly signal?: AbortSignal;
}): Promise<OneShotOutcome> => {
  if (input.signal?.aborted) return { kind: "failed", reason: "stopped before it started" };
  const controller = new AbortController();
  const abort = () => controller.abort();
  input.signal?.addEventListener("abort", abort, { once: true });
  const overCapReason = `reply longer than ${input.maxOutputBytes} bytes`;
  const exceedsCap = (text: string) =>
    input.maxOutputBytes !== undefined && Buffer.byteLength(text, "utf8") > input.maxOutputBytes;
  let streamed = "";
  let settle: ((outcome: OneShotOutcome) => void) | undefined;
  const emit = (event: HarnessEvent) => {
    if (event.kind === "assistant.delta") streamed += event.text;
    else if (event.kind === "assistant.replace") streamed = event.text;
    else if (event.kind === "approval.requested") event.resolve(DECLINE);
    if (exceedsCap(streamed)) {
      streamed = "";
      controller.abort();
      settle?.({ kind: "failed", reason: overCapReason });
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<OneShotOutcome>((resolve) => {
    settle = resolve;
    timer = setTimeout(() => {
      controller.abort();
      resolve({ kind: "failed", reason: `no reply within ${input.timeoutMs} ms` });
    }, input.timeoutMs);
  });
  const run = hydrateShellPath()
    .then(() => runHarnessTurn(input.adapter, { ...input.turn, signal: controller.signal, emit }))
    .then((result): OneShotOutcome => {
      if (controller.signal.aborted || result.interrupted) {
        return { kind: "failed", reason: "stopped before it finished" };
      }
      const text = (streamed.trim().length > 0 ? streamed : (result.finalText ?? "")).trim();
      if (exceedsCap(text)) return { kind: "failed", reason: overCapReason };
      return { kind: "replied", text };
    })
    .catch((error: unknown): OneShotOutcome => ({
      kind: "failed",
      reason: error instanceof Error ? error.message : String(error),
    }));
  try {
    return await Promise.race([run, deadline]);
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", abort);
  }
};
