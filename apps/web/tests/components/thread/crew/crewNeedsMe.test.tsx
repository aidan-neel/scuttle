import { describe, expect, test } from "bun:test";
import type { LiveActivity, ServerPushEvent } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ActivityId, ApprovalId, ThreadId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CrewTape,
  filterTape,
  type TapeActor,
} from "../../../../src/components/thread/crew/CrewTape.tsx";
import { createLiveStore } from "../../../../src/lib/liveStore.ts";

const NOW = Date.parse("2026-12-04T23:39:40.000Z");
const LEAD = ThreadId.make("lead");
const WORKER = ThreadId.make("scut-3");
const SINCE = "2026-12-04T23:39:32.000Z";

const actor = (name: string, isLead: boolean): TapeActor => ({
  name,
  avatar: deriveBotAvatar(name),
  seed: name,
  isLead,
});
const ACTORS = new Map([
  [LEAD, actor("Lead", true)],
  [WORKER, actor("SCUT-3", false)],
]);

const push = (activity: LiveActivity, threadId = WORKER): ServerPushEvent => ({
  kind: "thread.live",
  live: { threadId, turnStartedAt: SINCE, roundStartedAt: SINCE, activity },
});
const ask = (id: string): LiveActivity => ({
  kind: "blocked",
  since: SINCE,
  approvalId: ApprovalId.make(id),
  approvalKind: "permission",
  phrase: "Waiting for your OK · Approve bun test",
});
const tool: LiveActivity = {
  kind: "tool",
  since: SINCE,
  activityId: ActivityId.make("a1"),
  activityKind: "command",
  phrase: "Running bun test",
};
const stopped: LiveActivity = { kind: "settled", since: SINCE, outcome: "stopped", workedMs: 9 };

const storeWith = (...events: ReadonlyArray<ServerPushEvent>) => {
  const store = createLiveStore(() => NOW);
  store.applyEvents(events);
  return store.getState();
};

const needsMe = (state: ReturnType<typeof storeWith>) =>
  filterTape(state.tape, ACTORS, state.byThread, "needs-me").map((entry) => entry.phrase);

const renderTape = (state: ReturnType<typeof storeWith>) =>
  renderToStaticMarkup(<CrewTape tape={state.tape} byThread={state.byThread} actors={ACTORS} />);

const needsMeButton = (html: string) => {
  const match = html.match(/<button[^>]*>Needs me<span[^>]*>(\d+)<\/span><\/button>/);
  if (match === null) throw new Error("No Needs me filter rendered");
  return { tag: match[0], count: Number(match[1]) };
};

describe("Activity Needs me", () => {
  test("counts an approval while it waits for an answer and shows it as an ask", () => {
    const state = storeWith(push(ask("p1")));
    expect(needsMe(state)).toHaveLength(1);
    const html = renderTape(state);
    expect(needsMeButton(html).count).toBe(1);
    expect(html).toContain('<span class="text-attention">waiting for your OK');
  });

  test.each([
    ["approved and back to work", [push(ask("p1")), push(tool)]],
    ["stopped mid-ask", [push(ask("p1")), push(stopped)]],
    ["stopped after it", [push(ask("p1")), push(tool), push(stopped)]],
    ["deleted", [push(ask("p1")), { kind: "thread.deleted", threadId: WORKER }]],
  ] as const)("drops an ask once its worker is %s and mutes it in All", (_, events) => {
    const state = storeWith(...events);
    expect(needsMe(state)).toEqual([]);
    const html = renderTape(state);
    expect(needsMeButton(html).count).toBe(0);
    expect(html).not.toContain("text-attention");
  });

  test("a second ask right after the first gets its own entry and only it stays open", () => {
    const state = storeWith(push(ask("p1")), push(ask("p2")));
    expect(state.tape.map((entry) => entry.kind)).toEqual(["blocked", "blocked"]);
    expect(filterTape(state.tape, ACTORS, state.byThread, "needs-me")).toEqual(state.tape.slice(1));
  });

  test("keeps the Activity list mounted beside the empty message when nothing is waiting", () => {
    const html = renderTape(storeWith());
    expect(html).toContain('aria-label="Activity"');
    expect(html).toContain("Activity shows here as it happens.");
  });
});
