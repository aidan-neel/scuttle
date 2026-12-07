import { describe, expect, test } from "bun:test";
import type { PrLink, PrWatch } from "@scuttle/contracts";
import { ProjectId, PrWatchId, ThreadId } from "@scuttle/shared/ids";
import { unwatchedLinks } from "../../../src/components/git/PrLinkedList.tsx";

const link = (number: number): PrLink => ({
  threadId: ThreadId.make("t1"),
  projectId: ProjectId.make("p1"),
  forge: "github",
  repo: "acme/widgets",
  number,
  url: `https://github.com/acme/widgets/pull/${number}`,
  title: `PR ${number}`,
  createdAt: "2026-12-01T00:00:00.000Z",
});

const watch = (number: number, status: PrWatch["status"]): PrWatch => ({
  id: PrWatchId.make(`w${number}`),
  threadId: ThreadId.make("t1"),
  projectId: ProjectId.make("p1"),
  forge: "github",
  repo: "acme/widgets",
  number,
  url: `https://github.com/acme/widgets/pull/${number}`,
  title: `PR ${number}`,
  until: "checks",
  status,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

describe("unwatchedLinks", () => {
  test("keeps linked PRs that no active watch covers", () => {
    const links = [link(1), link(2), link(3)];
    const watches = [watch(1, "watching"), watch(2, "settled")];

    expect(unwatchedLinks(links, watches).map((item) => item.number)).toEqual([2, 3]);
  });
});
