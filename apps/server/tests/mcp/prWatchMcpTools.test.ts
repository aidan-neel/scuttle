import { describe, expect, it } from "bun:test";
import { PrWatch } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { dispatchPrWatchMcpTool, PR_WATCH_MCP_TOOLS } from "../../src/mcp/prWatchMcpTools.ts";
import type { PrWatchServiceShape } from "../../src/services/PrWatchService.ts";

const watch = Schema.decodeUnknownSync(PrWatch)({
  id: "watch-1",
  threadId: "owner",
  projectId: "p1",
  forge: "github",
  repo: "acme/widgets",
  number: 42,
  url: "https://github.com/acme/widgets/pull/42",
  title: "Widgets",
  until: "checks",
  status: "watching",
  createdAt: "2026-11-29T00:00:00.000Z",
  updatedAt: "2026-11-29T00:00:00.000Z",
});

const setup = () => {
  const removed: Array<string> = [];
  const unused = () => Effect.die("unused");
  const service: PrWatchServiceShape = {
    listWatches: (threadId) =>
      Effect.succeed(threadId === undefined || threadId === watch.threadId ? [watch] : []),
    unwatch: (id) => Effect.sync(() => void removed.push(id)),
    watch: unused,
    unwatchByTarget: unused,
    pollOne: unused,
    pollAll: unused,
    readPr: unused,
    getCiLogs: unused,
    rerunCi: unused,
    listLinks: unused,
    linkPr: unused,
    unlinkPr: unused,
    readPrSections: unused,
    mergePr: unused,
    updatePr: unused,
    respondPr: unused,
    reviewPr: unused,
  };
  const call = (threadId: string, args: Record<string, unknown>) =>
    dispatchPrWatchMcpTool(
      "scuttle_pr_unwatch",
      args,
      { threadId, projectId: "p1", createdAt: 0, lastSeenAt: 0 },
      service,
      { assertThread: () => undefined },
    );
  return { removed, call };
};

describe("scuttle_pr_unwatch by watchId", () => {
  it("rejects a watch that belongs to another thread unless that thread is named", async () => {
    const { removed, call } = setup();
    await expect(call("stranger", { watchId: "watch-1" })).rejects.toThrow(
      /not on thread stranger/,
    );
    expect(removed).toEqual([]);
    await call("stranger", { watchId: "watch-1", threadId: "owner" });
    expect(removed).toEqual(["watch-1"]);
  });

  it("removes the calling thread's own watch", async () => {
    const { removed, call } = setup();
    expect(await call("owner", { watchId: "watch-1" })).toEqual({
      unwatched: true,
      watchId: "watch-1",
    });
    expect(removed).toEqual(["watch-1"]);
  });
});

describe("scuttle_pr_watch tool description", () => {
  it("explains when to use until checks vs merged", () => {
    const tool = PR_WATCH_MCP_TOOLS.find((item) => item.name === "scuttle_pr_watch");
    expect(tool).toBeDefined();
    expect(tool!.description).toContain('until: "merged"');
    const properties = tool!.inputSchema.properties;
    const until =
      properties && typeof properties === "object" && "until" in properties
        ? properties.until
        : undefined;
    expect(
      until && typeof until === "object" && "description" in until ? until.description : undefined,
    ).toContain("no CI checks");
  });
});
