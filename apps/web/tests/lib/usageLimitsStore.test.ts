import { describe, expect, test } from "bun:test";
import type { UsageLimitsReport } from "@scuttle/contracts";
import { createUsageLimitsStore, type UsageLimitsSource } from "../../src/lib/usageLimits.ts";

const REPORT: UsageLimitsReport = { providers: [], generatedAt: "2026-12-07T18:00:00.000Z" };

const scriptedSource = (
  outcomes: ReadonlyArray<UsageLimitsReport | Error>,
): UsageLimitsSource & { readonly calls: () => number } => {
  let calls = 0;
  return {
    getLimits: () => {
      const outcome = outcomes[calls] ?? REPORT;
      calls += 1;
      return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
    },
    calls: () => calls,
  };
};

describe("usage limits store", () => {
  test("reports a load error when the first request fails", async () => {
    const store = createUsageLimitsStore(scriptedSource([new Error("Server unreachable.")]));

    await store.load();

    expect(store.read()).toEqual({ kind: "error", message: "Server unreachable." });
  });

  test("shows loading again while retrying after an error", async () => {
    const store = createUsageLimitsStore(scriptedSource([new Error("Server unreachable.")]));
    await store.load();

    const retry = store.load(true);
    const during = store.read().kind;
    await retry;

    expect(during).toBe("loading");
    expect(store.read()).toEqual({ kind: "ready", report: REPORT, refresh: { kind: "idle" } });
  });

  test("keeps the report and surfaces the failure when a refresh fails", async () => {
    const store = createUsageLimitsStore(
      scriptedSource([REPORT, new Error("Server unreachable.")]),
    );
    await store.load();

    const refresh = store.load(true);
    const during = store.read();
    await refresh;

    expect(during).toEqual({ kind: "ready", report: REPORT, refresh: { kind: "refreshing" } });
    expect(store.read()).toEqual({
      kind: "ready",
      report: REPORT,
      refresh: { kind: "failed", message: "Server unreachable." },
    });
  });

  test("skips a fresh report unless asked to refresh", async () => {
    const source = scriptedSource([]);
    const store = createUsageLimitsStore(source, () => 0);
    await store.load();

    await store.load();
    await store.load(true);

    expect(source.calls()).toBe(2);
  });
});
