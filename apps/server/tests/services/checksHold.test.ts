import { describe, expect, it } from "bun:test";
import type { PrSnapshot } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { type ChecksHold, holdForChecks } from "../../src/services/agent/checksHold.ts";
import type { CompletionEvidence, PrEvidence } from "../../src/services/agent/completionCheck.ts";
import { foundPr } from "../support/completionProbes.ts";

const URL = "https://github.com/acme/widgets/pull/7";
const WAIT = { totalMs: 60_000, startMs: 20_000, pollMs: 10_000 };

const evidence = (pr: PrEvidence): CompletionEvidence => ({
  diff: { kind: "known", commitsAhead: 1, uncommittedFiles: 0 },
  pr,
});
const pr = (overrides: Partial<PrSnapshot> = {}, hasCi = true) =>
  evidence({ ...foundPr(URL, overrides), hasCi });

const green = pr();
const running = pr({ pendingChecks: 2 });
const failed = pr({ failedChecks: 1, pendingChecks: 5 });
const noChecks = { passedChecks: 0, checks: [] };
const offline = evidence({ kind: "unreadable", url: URL, reason: "offline" });

/** Plays the looks in order, repeats the last one, and reports how long the hold took. */
const hold = (looks: ReadonlyArray<CompletionEvidence>, options: Partial<ChecksHold> = {}) =>
  Effect.runPromise(
    Effect.gen(function* () {
      let count = 0;
      let endedAtMs = -1;
      const fiber = yield* holdForChecks({
        look: Effect.sync(() => looks[Math.min(count++, looks.length - 1)]!),
        reportedAtMs: 0,
        resumed: false,
        isCurrent: () => true,
        wait: WAIT,
        ...options,
      }).pipe(
        Effect.tap(() =>
          Effect.clockWith((clock) =>
            Effect.sync(() => (endedAtMs = clock.currentTimeMillisUnsafe())),
          ),
        ),
        Effect.forkChild,
      );
      for (let step = 0; step < 12; step += 1) yield* TestClock.adjust(WAIT.pollMs);
      return { found: yield* Fiber.join(fiber), looks: count, endedAtMs };
    }).pipe(Effect.provide(TestClock.layer())),
  );

describe("holding a worker's verdict for its PR's checks", () => {
  it("judges a PR whose checks already finished at the first look", async () => {
    expect(await hold([green])).toEqual({ found: green, looks: 1, endedAtMs: 0 });
  });

  it("waits for running checks and confirms the end once, so late jobs are not missed", async () => {
    expect(await hold([running, green, running, green])).toEqual({
      found: green,
      looks: 5,
      endedAtMs: 40_000,
    });
  });

  it("reports a failed check straight away while others still run", async () => {
    expect(await hold([failed])).toMatchObject({ found: failed, endedAtMs: 0 });
    expect(await hold([running, failed])).toMatchObject({ found: failed, endedAtMs: 10_000 });
  });

  it("reports a merge conflict straight away, because GitHub starts no checks on one", async () => {
    const conflicting = pr({ ...noChecks, mergeable: "conflicting" });
    expect(await hold([conflicting])).toMatchObject({ found: conflicting, endedAtMs: 0 });
  });

  it("does not wait on a repository without CI", async () => {
    const plain = pr(noChecks, false);
    expect(await hold([plain])).toMatchObject({ found: plain, endedAtMs: 0 });
  });

  it("gives checks time to appear on a fresh push, then accepts that none will", async () => {
    const empty = pr(noChecks);
    expect(await hold([empty, running, green])).toMatchObject({ found: green, endedAtMs: 30_000 });
    expect(await hold([empty])).toMatchObject({ found: empty, endedAtMs: 20_000 });
  });

  it("stops at the limit, counted from the worker's report", async () => {
    expect(await hold([running])).toMatchObject({ found: running, endedAtMs: 60_000 });
    expect(await hold([running], { reportedAtMs: -50_000, resumed: true })).toMatchObject({
      found: running,
      endedAtMs: 10_000,
    });
    expect(await hold([running], { reportedAtMs: -90_000, resumed: true })).toMatchObject({
      looks: 1,
      endedAtMs: 0,
    });
  });

  it("rides out a failed lookup once it has seen checks run, but reports one at the start", async () => {
    expect(await hold([running, offline, green])).toMatchObject({ found: green });
    expect(await hold([offline])).toMatchObject({ found: offline, endedAtMs: 0 });
  });

  it("ends when the worker runs again", async () => {
    let isCurrent = true;
    const look = Effect.sync(() => {
      isCurrent = false;
      return running;
    });
    expect(await hold([], { look, isCurrent: () => isCurrent })).toMatchObject({ endedAtMs: 0 });
  });
});
