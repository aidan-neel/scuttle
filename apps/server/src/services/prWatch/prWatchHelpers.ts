import type { PrSnapshot } from "@scuttle/contracts";

export const formatWakePrompt = (
  prev: PrSnapshot | undefined,
  next: PrSnapshot,
  reasons: ReadonlyArray<string>,
  settled: boolean,
): string => {
  const failing = next.checks.filter((c) => c.status === "failed");
  const added = prev ? next.comments.filter((c) => !prev.comments.some((p) => p.id === c.id)) : [];
  return [
    `[PR Watch Update] ${next.repo}#${next.number} (${next.title})`,
    `URL: ${next.url}`,
    `State: ${next.state} | Mergeable: ${next.mergeable} | Branch: ${next.headBranch} -> ${next.baseBranch} (${next.headSha ? next.headSha.slice(0, 8) : "unknown"})`,
    `Trigger(s): ${reasons.join("; ")}`,
    `Checks: ${next.passedChecks} passed, ${next.failedChecks} failed, ${next.pendingChecks} pending`,
    ...(failing.length > 0 ? [`Failing checks: ${failing.map((c) => c.name).join(", ")}`] : []),
    ...(added.length > 0
      ? [
          "New comments:",
          ...added
            .slice(0, 5)
            .map(
              (c) =>
                `- ${c.author}${c.path ? ` (${c.path}${c.line !== undefined ? `:${c.line}` : ""})` : ""}: ${c.body.replace(/\s+/g, " ").trim().slice(0, 200)}`,
            ),
        ]
      : []),
    ...(settled ? ["PR watch is now settled."] : []),
  ].join("\n");
};
