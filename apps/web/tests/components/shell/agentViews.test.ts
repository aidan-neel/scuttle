import { describe, expect, test } from "bun:test";
import { PreviewTab, type Thread } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { agentViews, watchedThreadsKey } from "../../../src/components/shell/agentViews.ts";
import { linkOf, makeAgent, makeDelegation, makeThread } from "../../support/workspaceFixtures.ts";

const CEO = makeAgent("ceo", "t-ceo", { name: "CEO" });

const tab = (id: string, threadId: string, second: number, url = "http://localhost:5173/") =>
  Schema.decodeUnknownSync(PreviewTab)({
    id,
    threadId,
    url,
    title: "",
    loading: false,
    width: 1440,
    height: 900,
    mobile: false,
    colorScheme: "system",
    consoleErrorCount: 0,
    networkErrorCount: 0,
    revision: 1,
    updatedAt: `2026-12-30T10:00:${String(second).padStart(2, "0")}.000Z`,
  });

const threads = (kinds: Readonly<Record<string, "running" | "idle">>) =>
  new Map(
    Object.entries(kinds).map(([id, kind]) => [
      id,
      { ...makeThread(id), status: { kind } as Thread["status"] },
    ]),
  );

const worker = (id: string, title: string) =>
  linkOf(
    makeDelegation(`d-${id}`, {
      parentThreadId: CEO.primaryThreadId,
      childThreadId: ThreadId.make(id),
      title,
      status: "running",
    }),
  );

describe("agent live views", () => {
  test("follows the agent and its workers, but only mid-turn", () => {
    const links = [worker("w-busy", "Fix login\npage"), worker("w-idle", "Docs")];
    const key = watchedThreadsKey(
      CEO,
      links,
      threads({ "t-ceo": "running", "w-busy": "running", "w-idle": "idle" }),
      new Map(),
    );

    expect(key.split("\n")).toEqual(["t-ceo CEO", "w-busy Fix login page"]);
    expect(watchedThreadsKey(CEO, links, threads({ "t-ceo": "idle" }), new Map())).toBe("");
  });

  test("shows the page that changed last, whoever it belongs to", () => {
    const views = agentViews("t-ceo CEO\nw-busy Fix login page", [
      tab("own", "t-ceo", 1),
      tab("worker", "w-busy", 2),
      tab("stranger", "t-other", 3),
      tab("blank", "t-ceo", 4, "about:blank"),
    ]);

    expect(views.map(({ tab, owner }) => [String(tab.id), owner])).toEqual([
      ["worker", "Fix login page"],
      ["own", "CEO"],
    ]);
  });

  test("an agent that isn't working shows nothing", () => {
    expect(agentViews("", [tab("own", "t-ceo", 1)])).toEqual([]);
  });
});
