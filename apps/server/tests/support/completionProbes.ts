import * as Effect from "effect/Effect";
import type {
  CompletionEvidence,
  CompletionProbe,
} from "../../src/services/agent/completionCheck.ts";

/** Reports a real diff and, for a claimed PR, an open one with every check passing. */
export const passingProbe: CompletionProbe = (input) =>
  Effect.succeed<CompletionEvidence>({
    diff: { kind: "known", commitsAhead: 1, uncommittedFiles: 0 },
    pr:
      input.prUrl === undefined
        ? { kind: "none" }
        : { kind: "found", url: input.prUrl, state: "open", failedChecks: 0, pendingChecks: 0 },
  });

/** Reports whatever evidence a test sets, and records what each check asked for. */
export const makeScriptedProbe = (initial: CompletionEvidence) => {
  let evidence = initial;
  const calls: Array<Parameters<CompletionProbe>[0]> = [];
  const probe: CompletionProbe = (input) =>
    Effect.sync(() => {
      calls.push(input);
      return evidence;
    });
  return {
    probe,
    calls,
    set: (next: CompletionEvidence) => {
      evidence = next;
    },
  };
};
