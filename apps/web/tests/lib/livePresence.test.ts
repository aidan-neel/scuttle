import { describe, expect, test } from "bun:test";
import type { LiveActivity, ThreadLive } from "@scuttle/contracts";
import { ActivityId, ThreadId } from "@scuttle/shared/ids";
import {
  countCrew,
  type CrewMemberStatus,
  crewSummary,
  formatLiveElapsed,
  formatShortElapsed,
  joinNames,
  QUIET_AFTER_MS,
  quietForMs,
  resolveLeadPresence,
  resolveWorkerPresence,
  workersNeedYouPhrase,
} from "../../src/lib/livePresence.ts";

const STARTED = "2026-12-04T10:00:00.000Z";

const live = (activity: LiveActivity): ThreadLive => ({
  threadId: ThreadId.make("lead"),
  turnStartedAt: STARTED,
  roundStartedAt: STARTED,
  activity,
});

const member = (overrides: Partial<CrewMemberStatus> = {}): CrewMemberStatus => ({
  name: "Ada",
  status: "running",
  starting: false,
  childStatus: "running",
  createdAt: STARTED,
  ...overrides,
});

const shell = live({
  kind: "tool",
  since: STARTED,
  activityId: ActivityId.make("a1"),
  activityKind: "command",
  phrase: "Running bun test",
  note: "Check the bench rerun",
  output: { lines: 18, tail: ["ok"], lastOutputAt: STARTED },
});

const settled = live({ kind: "settled", since: STARTED, outcome: "done", workedMs: 400_000 });

describe("formatLiveElapsed", () => {
  test("pads minutes and seconds so the digits do not shift", () => {
    expect(formatLiveElapsed(9_400)).toBe("9s");
    expect(formatLiveElapsed(68_000)).toBe("1m 08s");
    expect(formatLiveElapsed(3_720_000)).toBe("1h 02m");
    expect(formatLiveElapsed(-5)).toBe("0s");
  });
});

describe("formatShortElapsed", () => {
  test("keeps only the largest unit", () => {
    expect(formatShortElapsed(9_400)).toBe("9s");
    expect(formatShortElapsed(68_000)).toBe("1m");
    expect(formatShortElapsed(3_720_000)).toBe("1h");
  });
});

describe("joinNames", () => {
  test("joins names with commas and a final and", () => {
    expect(joinNames([])).toBe("");
    expect(joinNames(["Ada"])).toBe("Ada");
    expect(joinNames(["Ada", "Bo", "Cy"])).toBe("Ada, Bo and Cy");
  });
});

describe("resolveLeadPresence", () => {
  test("a described shell call shows the description with the command as tool truth", () => {
    expect(resolveLeadPresence(shell, [])).toMatchObject({
      kind: "tool",
      phrase: "Check the bench rerun",
      truth: "running bun test",
      lines: 18,
      watchQuiet: true,
    });
  });

  test("its own activity wins over the workers it started", () => {
    expect(resolveLeadPresence(shell, [member()])?.kind).toBe("tool");
  });

  test("once it settles, it names the workers it waits on", () => {
    const presence = resolveLeadPresence(settled, [member(), member({ name: "Bo" })]);
    expect(presence).toMatchObject({ kind: "workers", phrase: "Waiting on Ada and Bo" });
  });

  test("more than three running workers are counted, not named", () => {
    const crew = ["A", "B", "C", "D"].map((name) => member({ name }));
    expect(resolveLeadPresence(settled, crew)?.phrase).toBe("Waiting on 4 workers");
  });

  test("a finished round says done, how many workers finished, and the time worked", () => {
    const crew = [member({ status: "completed" }), member({ status: "completed" })];
    expect(resolveLeadPresence(settled, crew)).toMatchObject({
      phrase: "Done, 2 workers finished",
      detail: "worked for 6m 40s",
    });
  });

  test("a thread with no live state and no crew shows nothing", () => {
    expect(resolveLeadPresence(undefined, [])).toBeNull();
  });

  test("server compaction stages show clear phrases and do not trigger quiet warnings", () => {
    expect(
      resolveLeadPresence(
        live({
          kind: "compacting",
          since: STARTED,
          reason: "budget",
          stage: "flushing-memories",
        }),
        [],
      ),
    ).toMatchObject({
      kind: "compacting",
      phrase: "Saving memories before compacting",
      watchQuiet: false,
    });
    expect(
      resolveLeadPresence(
        live({
          kind: "compacting",
          since: STARTED,
          reason: "manual",
          stage: "summarizing",
        }),
        [],
      ),
    ).toMatchObject({
      kind: "compacting",
      phrase: "Summarizing conversation",
      watchQuiet: false,
    });
    expect(
      resolveLeadPresence(
        live({
          kind: "compacting",
          since: STARTED,
          reason: "overflow",
          stage: "rolling-over",
        }),
        [],
      ),
    ).toMatchObject({
      kind: "compacting",
      phrase: "Compacting context",
      watchQuiet: false,
    });
  });
});

describe("resolveWorkerPresence", () => {
  test("an ask for you outranks the worker's activity", () => {
    const asking = member({ ask: { title: "Run bun test", createdAt: STARTED } });
    expect(resolveWorkerPresence(shell, asking)).toMatchObject({
      phrase: "Needs your OK: Run bun test",
      tone: "input",
    });
  });

  test("a finished worker shows the first line of its result", () => {
    const done = member({ status: "completed", resultSummary: "\nSorted bots\nmore" });
    expect(resolveWorkerPresence(undefined, done).phrase).toBe("Sorted bots");
  });

  test("a failed worker reads in the danger tone", () => {
    expect(resolveWorkerPresence(undefined, member({ status: "failed" }))).toMatchObject({
      phrase: "Failed",
      tone: "danger",
    });
  });
});

describe("crew counts", () => {
  test("keeps queued workers idle and shows their position", () => {
    const queued = member({ status: "queued", queuePosition: 2 });
    expect(countCrew([queued])).toEqual({
      working: 0,
      queued: 1,
      waiting: 0,
      needsYou: 0,
      done: 0,
    });
    expect(crewSummary(countCrew([queued]))).toBe("1 queued");
    expect(resolveWorkerPresence(undefined, queued)).toMatchObject({
      phrase: "Queued #2",
      since: null,
      watchQuiet: false,
    });
  });

  for (const status of [
    "queued",
    "waiting_parent",
    "needs_review",
    "completed",
    "failed",
    "canceled",
  ] as const) {
    test(`excludes a ${status} delegation even with a running child`, () => {
      expect(countCrew([member({ status })]).working).toBe(0);
    });
  }

  test("counts startup as working until the setup fails or the child finishes", () => {
    const worker = member({ childStatus: "idle", starting: true });
    expect(crewSummary(countCrew([worker]))).toBe("1 working");
    expect(countCrew([{ ...worker, status: "failed" }]).working).toBe(0);
    expect(countCrew([{ ...worker, starting: false }]).working).toBe(0);
  });

  for (const childStatus of ["idle", "error", "needs-input", undefined] as const) {
    test(`excludes a running delegation with child status ${childStatus}`, () => {
      expect(countCrew([member(), member({ childStatus })]).working).toBe(1);
    });
  }

  test("keeps waiting workers visible without calling them working", () => {
    expect(
      crewSummary(countCrew([member({ status: "queued" }), member({ status: "waiting_parent" })])),
    ).toBe("1 queued, 1 waiting");
  });

  test("an asking worker counts as needing you, not as working", () => {
    const crew = [
      member(),
      member({ ask: { title: "OK?", createdAt: STARTED } }),
      member({ status: "completed" }),
    ];
    expect(crewSummary(countCrew(crew))).toBe("1 working, 1 needs you, 1 done");
  });

  test("more than one asking worker reads as plural", () => {
    expect(crewSummary({ working: 0, needsYou: 2, done: 0 })).toBe("2 need you");
    expect(crewSummary({ working: 1, needsYou: 3, done: 0 })).toBe("1 working, 3 need you");
  });
});

describe("workersNeedYouPhrase", () => {
  test("names the asking workers with a verb that agrees in number", () => {
    expect(workersNeedYouPhrase(["SCUT-1"])).toBe("SCUT-1 needs your OK");
    expect(workersNeedYouPhrase(["SCUT-1", "SCUT-2"])).toBe("SCUT-1 and SCUT-2 need your OK");
  });

  test("counts the workers once there are too many to name", () => {
    expect(workersNeedYouPhrase(["A", "B", "C", "D"])).toBe("4 workers need your OK");
  });
});

describe("quietForMs", () => {
  const at = Date.parse(STARTED);

  test("reports quiet only after the threshold and only for watched states", () => {
    expect(quietForMs({ watchQuiet: true }, at, at + QUIET_AFTER_MS - 1)).toBeNull();
    expect(quietForMs({ watchQuiet: true }, at, at + QUIET_AFTER_MS)).toBe(QUIET_AFTER_MS);
    expect(quietForMs({ watchQuiet: false }, at, at + 600_000)).toBeNull();
    expect(quietForMs({ watchQuiet: true }, undefined, at)).toBeNull();
  });
});
