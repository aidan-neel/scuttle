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
  readonly maxOutputChars?: number;
  readonly signal?: AbortSignal;
}): Promise<OneShotOutcome> => {
  if (input.signal?.aborted) return { kind: "failed", reason: "stopped before it started" };
  const controller = new AbortController();
  const abort = () => controller.abort();
  input.signal?.addEventListener("abort", abort, { once: true });
  let streamed = "";
  let settle: ((outcome: OneShotOutcome) => void) | undefined;
  const emit = (event: HarnessEvent) => {
    if (event.kind === "assistant.delta") streamed += event.text;
    else if (event.kind === "assistant.replace") streamed = event.text;
    else if (event.kind === "approval.requested") event.resolve(DECLINE);
    if (input.maxOutputChars !== undefined && streamed.length > input.maxOutputChars) {
      streamed = "";
      controller.abort();
      settle?.({ kind: "failed", reason: `reply longer than ${input.maxOutputChars} characters` });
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
  const run = input.adapter
    .runTurn({ ...input.turn, signal: controller.signal, emit })
    .then((result): OneShotOutcome => {
      if (controller.signal.aborted || result.interrupted) {
        return { kind: "failed", reason: "stopped before it finished" };
      }
      const text = (streamed.trim().length > 0 ? streamed : (result.finalText ?? "")).trim();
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
