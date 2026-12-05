import { describe, expect, test } from "bun:test";
import type { AgentDelegationStatus } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ThreadId } from "@scuttle/shared/ids";
import { filterTape, type TapeActor } from "../../../../src/components/thread/crew/CrewTape.tsx";
import { sortCrew, visibleDelegations } from "../../../../src/components/thread/crew/useCrew.ts";
import type { LiveTapeEntry } from "../../../../src/lib/liveStore.ts";

const at = (minute: number) => `2026-12-04T10:${String(minute).padStart(2, "0")}:00.000Z`;

const delegation = (
  name: string,
  status: AgentDelegationStatus,
  createdAt: string,
  completedAt?: string,
) => ({ name, status, createdAt, ...(completedAt === undefined ? {} : { completedAt }) });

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
    avatar: deriveBotAvatar("s"),
    seed: "s",
    isLead,
  });
  const actors = new Map([
    [lead, actor(true)],
    [worker, actor(false)],
  ]);
  const entry = (id: number, threadId: string, kind: LiveTapeEntry["kind"]): LiveTapeEntry => ({
    id,
    at: id,
    threadId,
    kind,
    phrase: kind,
  });
  const tape = [
    entry(1, lead, "thinking"),
    entry(2, worker, "blocked"),
    entry(3, worker, "tool"),
    entry(4, "stranger", "tool"),
  ];

  test("keeps only this crew's entries and narrows to asks or workers", () => {
    expect(filterTape(tape, actors, "all").map((e) => e.id)).toEqual([1, 2, 3]);
    expect(filterTape(tape, actors, "needs-me").map((e) => e.id)).toEqual([2]);
    expect(filterTape(tape, actors, "workers").map((e) => e.id)).toEqual([2, 3]);
  });
});
