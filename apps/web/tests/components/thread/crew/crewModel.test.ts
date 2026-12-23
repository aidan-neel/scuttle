import { describe, expect, test } from "bun:test";
import type { AgentDelegationStatus } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import { filterTape, type TapeActor } from "../../../../src/components/thread/crew/CrewTape.tsx";
import {
  railDelegations,
  sortCrew,
  visibleDelegations,
} from "../../../../src/components/thread/crew/useCrew.ts";
import type { LiveTapeEntry } from "../../../../src/lib/liveStore.ts";

const at = (minute: number) => `2026-12-04T10:${String(minute).padStart(2, "0")}:00.000Z`;

const delegation = (
  name: string,
  status: AgentDelegationStatus,
  createdAt: string,
  completedAt?: string,
) => ({
  name,
  starting: false,
  status,
  createdAt,
  ...(completedAt === undefined ? {} : { completedAt }),
});

describe("visibleDelegations", () => {
  const old = delegation("old", "completed", at(0), at(1));
  const running = delegation("running", "running", at(2));
  const finishedSince = delegation("since", "completed", at(3), at(4));

  test("shows running workers and the ones that finished since the oldest started", () => {
    const names = visibleDelegations([finishedSince, old, running], undefined).map((d) => d.name);
    expect(names).toEqual(["running", "since"]);
  });

  test("with nothing running, shows what finished since the round began", () => {
    const names = visibleDelegations([old, finishedSince], at(2)).map((d) => d.name);
    expect(names).toEqual(["since"]);
  });

  test("with nothing running and no round, shows nobody", () => {
    expect(visibleDelegations([old], undefined)).toEqual([]);
  });
});

describe("railDelegations", () => {
  test("keeps the live round while it has anyone to show", () => {
    const running = delegation("running", "running", at(5));
    const rail = railDelegations([delegation("old", "completed", at(0), at(1)), running], at(4));
    expect(rail.scope).toBe("live");
    expect(rail.delegations.map((d) => d.name)).toEqual(["running"]);
  });

  test("falls back to the last round once a later turn has no workers", () => {
    const first = delegation("first", "completed", at(0), at(1));
    const a = delegation("a", "completed", at(3), at(6));
    const b = delegation("b", "canceled", at(4), at(5));
    const c = delegation("c", "completed", at(5), at(7));
    const rail = railDelegations([first, a, b, c], at(9));
    expect(rail.scope).toBe("last-round");
    expect(rail.delegations.map((d) => d.name)).toEqual(["a", "b", "c"]);
  });

  test("shows nobody when the thread never ran workers", () => {
    expect(railDelegations([], at(9))).toEqual({ scope: "live", delegations: [] });
  });
});

describe("sortCrew", () => {
  test("puts asks first, then running workers, then finished ones, keeping their order", () => {
    const crew = [
      delegation("done", "completed", at(0)),
      delegation("busy", "running", at(1)),
      { ...delegation("asking", "running", at(2)), ask: { title: "OK?", createdAt: at(3) } },
      delegation("busy2", "running", at(4)),
    ];
    expect(sortCrew(crew).map((member) => member.name)).toEqual([
      "asking",
      "busy",
      "busy2",
      "done",
    ]);
  });
});

describe("filterTape", () => {
  const lead = ThreadId.make("lead");
  const worker = ThreadId.make("worker");
  const actor = (isLead: boolean): TapeActor => ({
    name: isLead ? "Lead" : "Ada",
    look: { kind: "bot", avatar: deriveBotAvatar("s") },
    isLead,
  });
  const actors = new Map([
    [lead, actor(true)],
    [worker, actor(false)],
  ]);
  const entry = (id: number, threadId: string, kind: "thinking" | "tool"): LiveTapeEntry => ({
    id,
    at: id,
    threadId,
    kind,
    phrase: kind,
  });
  const approvalId = ApprovalId.make("ask");
  const tape: ReadonlyArray<LiveTapeEntry> = [
    entry(1, lead, "thinking"),
    { id: 2, at: 2, threadId: worker, kind: "blocked", approvalId, phrase: "Needs your OK" },
    entry(3, worker, "tool"),
    entry(4, "stranger", "tool"),
  ];
  const since = at(0);
  const byThread = new Map([
    [
      worker,
      {
        threadId: worker,
        turnStartedAt: since,
        roundStartedAt: since,
        activity: {
          kind: "blocked" as const,
          since,
          approvalId,
          approvalKind: "permission" as const,
          phrase: "Needs your OK",
        },
      },
    ],
  ]);

  test("keeps only this crew's entries and narrows to asks or workers", () => {
    expect(filterTape(tape, actors, byThread, "all").map((e) => e.id)).toEqual([1, 2, 3]);
    expect(filterTape(tape, actors, byThread, "needs-me").map((e) => e.id)).toEqual([2]);
    expect(filterTape(tape, actors, byThread, "workers").map((e) => e.id)).toEqual([2, 3]);
  });
});
