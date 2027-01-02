import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type {
  AnswerThreadAskRequest,
  CaptainFacet,
  CaptainQuietRun,
  ServerPushEvent,
  Thread,
  ThreadAsk,
} from "@scuttle/contracts";
import { ThreadAskId, ThreadId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect, useState } from "react";
import type { SidebarActions } from "../src/components/captains/sidebar/sidebarContext.ts";
import type { SidebarInput } from "../src/components/captains/sidebar/sidebarModel.ts";
import { resetRenderModeCache } from "../src/lib/renderMode.ts";
import { makeThread, TEST_TIME } from "./support/workspaceFixtures.ts";

let stream: typeof import("../src/components/captains/stream/index.ts");
let sidebar: typeof import("../src/components/captains/sidebar/index.ts");
let counts: typeof import("../src/components/shell/useNeedsYouCount.ts");
let events: typeof import("../src/lib/platformEvents.ts");
let router: typeof import("@tanstack/react-router");
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let root: import("react-dom/client").Root | null = null;

const realFetch = globalThis.fetch;
// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  router = await import("@tanstack/react-router");
  stream = await import("../src/components/captains/stream/index.ts");
  sidebar = await import("../src/components/captains/sidebar/index.ts");
  counts = await import("../src/components/shell/useNeedsYouCount.ts");
  events = await import("../src/lib/platformEvents.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
  globalThis.fetch = realFetch;
});

const show = async (children: ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  const page = router.createRouter({
    routeTree: router.createRootRoute({ component: () => children }),
    history: router.createMemoryHistory({ initialEntries: ["/"] }),
  });
  await page.load();
  root = client.createRoot(host);
  await act(async () => root?.render(<router.RouterProvider router={page} />));
};

const all = (selector: string) => [...document.body.querySelectorAll<HTMLElement>(selector)];
const nameOf = (item: HTMLElement) => item.getAttribute("aria-label") ?? item.textContent;
const findButton = (name: string) => all("button").find((item) => nameOf(item) === name);
const button = (name: string): HTMLElement => {
  const found = findButton(name);
  if (found === undefined) throw new Error(`No button named ${name}`);
  return found;
};
const click = (target: HTMLElement, init: MouseEventInit = {}) =>
  act(async () => {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
  });
const press = (key: string) =>
  act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });

const makeAsk = (id: string, overrides: Partial<ThreadAsk> = {}): ThreadAsk => ({
  id: ThreadAskId.make(id),
  threadId: ThreadId.make("rook"),
  sourceTurnId: null,
  crewThreadId: null,
  kind: "decision",
  title: `Question ${id}`,
  summaryBullets: ["Support asked for replay 31 times."],
  options: [
    { id: "both", label: "Support and admins" },
    { id: "admins", label: "Admins only" },
    { id: "anyone", label: "Anyone" },
  ],
  recommendedOptionId: "both",
  recommendationReason: "Every replay is logged.",
  allowFreeText: true,
  status: "pending",
  selectedOptionId: null,
  freeTextAnswer: null,
  metadataJson: null,
  createdAt: TEST_TIME,
  resolvedAt: null,
  ...overrides,
});

describe("NeedsYouDock", () => {
  type Answer = readonly [string, AnswerThreadAskRequest];

  function Dock({
    asks,
    resolve,
    open = null,
  }: {
    readonly asks: ReadonlyArray<ThreadAsk>;
    readonly resolve: (...answer: Answer) => Promise<unknown>;
    readonly open?: ThreadAskId | null;
  }) {
    const [openAskId, setOpenAskId] = useState(open);
    return (
      <stream.NeedsYouDock
        asks={asks}
        openAskId={openAskId}
        onOpenAskChange={setOpenAskId}
        onResolve={resolve}
        composer={(answer) => (
          <textarea
            placeholder={answer?.placeholder ?? "Message Rook"}
            value={answer?.value ?? ""}
            onChange={(event) => answer?.onValueChange(event.currentTarget.value)}
          />
        )}
      />
    );
  }

  const showDock = async (
    asks: ReadonlyArray<ThreadAsk>,
    {
      open = null,
      fails = () => false,
    }: { open?: ThreadAskId | null; fails?: (askId: string) => boolean } = {},
  ) => {
    const answers: Answer[] = [];
    const resolve = async (...answer: Answer) => {
      if (fails(answer[0])) throw new Error("offline");
      answers.push(answer);
    };
    await show(<Dock asks={asks} resolve={resolve} open={open} />);
    return answers;
  };
  const composer = () => {
    const found = document.body.querySelector("textarea");
    if (found === null) throw new Error("No composer");
    return found;
  };
  const type = (text: string) =>
    act(async () => {
      const field = composer();
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        field,
        text,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const picked = () => all('[role="radio"][aria-checked="true"]').map((item) => item.textContent);
  const three = [makeAsk("a"), makeAsk("b"), makeAsk("c")];

  test("opens from its collapsed row and takes focus so the number keys work", async () => {
    await showDock(three);
    expect(composer().placeholder).toBe("Message Rook");
    await click(button("Needs you · 3"));

    expect(document.body.textContent).toContain("Needs you · 1 of 3");
    expect(composer().placeholder).toBe("Or type your own answer");
    expect(picked()).toEqual(["1Support and adminsRecommended"]);
    await press("3");
    expect(picked()).toEqual(["3Anyone"]);
    await press("ArrowUp");
    expect(picked()).toEqual(["2Admins only"]);
  });

  test("Enter saves each draft and steps, and the last question sends them all", async () => {
    const answers = await showDock(three, { open: three[0]?.id ?? null });
    await act(async () => composer().focus());
    await press("2");
    await press("Enter");
    expect(document.body.textContent).toContain("Needs you · 2 of 3");
    await type("Ask 2 people first");
    await press("1");
    expect(picked()).toEqual([]);
    await press("Enter");
    expect(document.body.textContent).toContain("Needs you · 3 of 3");
    expect(answers).toEqual([]);

    await click(button("Previous"));
    expect(composer().value).toBe("Ask 2 people first");
    await click(button("Next"));
    await click(button("Send answers"));
    expect(answers).toEqual([
      ["a", { action: "answer", selectedOptionId: "admins" }],
      ["b", { action: "answer", freeTextAnswer: "Ask 2 people first" }],
      ["c", { action: "answer", selectedOptionId: "both" }],
    ]);
  });

  test("sending from the last question leaves skipped questions open", async () => {
    const answers = await showDock(three, { open: three[0]?.id ?? null });
    await click(button("Next"));
    await click(button("Next"));
    await click(button("Send answers"));
    expect(answers.map(([id]) => id)).toEqual(["c"]);
    expect(document.body.textContent).toContain("of 2");
  });

  test("sends one now, dismisses, and keeps the composer mounted to the end", async () => {
    const answers = await showDock(three.slice(0, 2), { open: three[0]?.id ?? null });
    const field = composer();
    await click(button("Send this one now"));
    expect(answers).toEqual([["a", { action: "answer", selectedOptionId: "both" }]]);
    expect(findButton("Send this one now")).toBeUndefined();
    expect(findButton("Send answer")).toBeDefined();

    await click(button("Dismiss"));
    expect(answers[1]).toEqual(["b", { action: "dismiss" }]);
    expect(document.body.textContent).not.toContain("Needs you");
    expect(composer()).toBe(field);
    expect(field.placeholder).toBe("Message Rook");
  });

  test("a failed send says so and keeps the draft", async () => {
    await showDock([makeAsk("a")], { open: ThreadAskId.make("a"), fails: () => true });
    await type("Only leads");
    await click(button("Send answer"));
    expect(document.body.textContent).toContain("Couldn't send. Try again.");
    expect(composer().value).toBe("Only leads");
  });
});

describe("InlineAskPills", () => {
  test("pending asks open the dock; settled ones are plain text", async () => {
    const opened: string[] = [];
    await show(
      <stream.InlineAskPills
        asks={[
          makeAsk("a"),
          makeAsk("b", { status: "answered" }),
          makeAsk("c", { status: "dismissed" }),
        ]}
        onOpen={(id) => opened.push(id)}
      />,
    );
    expect(all("button").map(nameOf)).toEqual(["Question a"]);
    await click(button("Question a"));
    expect(opened).toEqual(["a"]);
    expect(all("[role=img]").map(nameOf)).toEqual(["Answered", "Dismissed"]);
  });
});

describe("QuietRunsDivider", () => {
  const run = (id: string, source = "Nightly audit"): CaptainQuietRun => ({
    id,
    threadId: ThreadId.make("rook"),
    source,
    summary: `Summary ${id}`,
    eventCount: 1,
    createdAt: TEST_TIME,
  });

  test("expands to one line per run and folds again", async () => {
    await show(<stream.QuietRunsDivider runs={[run("1"), run("2")]} />);
    const toggle = button("2 quiet runsNightly audit");
    expect(document.body.textContent).not.toContain("Summary 1");
    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(all("li")).toHaveLength(2);
    await click(toggle);
    expect(all("li")).toHaveLength(0);
  });

  test("names each source when runs differ", async () => {
    await show(<stream.QuietRunsDivider runs={[run("1"), run("2", "Deploys")]} />);
    await click(button("2 quiet runs"));
    expect(all("li").map((item) => item.textContent)[1]).toContain("DeploysSummary 2");
  });
});

describe("CaptainsSidebar", () => {
  const facet = (name: string, pinned = false, status: string | null = null): CaptainFacet => ({
    name,
    avatar: { kind: "preset", shape: "pebble", color: "orange" },
    description: null,
    alias: null,
    visibility: "private",
    drivePath: "/",
    limits: { maxBudgetUsd: null, maxTurns: null, maxConcurrentCrew: 6, allowedModels: [] },
    defaultModelStack: {},
    checkInIntervalMinutes: 30,
    pinned,
    legacyAgentId: null,
    status,
  });
  const threads: ReadonlyArray<Thread> = [
    makeThread("rook", { captain: facet("Rook") }),
    makeThread("crew", { captainThreadId: ThreadId.make("rook"), status: { kind: "idle" } }),
    makeThread("pinned", { pinned: true }),
    makeThread("one"),
    makeThread("two", { tags: ["ios"] }),
    makeThread("three"),
    makeThread("old", { settledAt: TEST_TIME }),
  ];
  const input: SidebarInput = {
    threads,
    captains: undefined,
    spawned: { agentThreadIds: new Set(), delegatedThreadIds: new Set() },
    unreadThreadIds: new Set(),
    asksByThreadId: new Map(),
    needsYouByCaptainId: { rook: 12 },
  };

  const showSidebar = async (
    saves = true,
    shown: SidebarInput = input,
    onNewThread: () => unknown = () => undefined,
  ) => {
    const calls: unknown[][] = [];
    const record =
      (name: string) =>
      async (...args: ReadonlyArray<unknown>) => {
        calls.push([name, ...args]);
        return saves;
      };
    const actions: SidebarActions = {
      changeThreads: record("change"),
      deleteThreads: record("delete"),
      settleThread: record("settle"),
      reopenThread: record("reopen"),
      changeRemote: record("remote"),
      archiveSettled: record("archiveSettled"),
      promote: record("promote"),
      demote: record("demote"),
    };
    await show(
      <sidebar.SidebarView
        input={shown}
        loading={false}
        activeThreadId="rook"
        actions={actions}
        failed={false}
        onSearch={() => undefined}
        onNewThread={onNewThread}
        onCollapse={() => undefined}
      />,
    );
    return calls;
  };
  const row = (id: string): HTMLElement => {
    const found = all(`[data-sidebar-target="thread:${id}"]`)[0];
    if (found === undefined) throw new Error(`No row for ${id}`);
    return found;
  };
  const rowsIn = (section: string) =>
    all(`section[aria-label="${section}"] [data-sidebar-target]`).map(
      (item) => item.dataset.sidebarTarget,
    );
  const toolbar = () => all('[role="toolbar"]')[0];

  test("keeps the four tiers in order and hides Crew under Captains", async () => {
    await showSidebar();
    expect(all("section[aria-label]").map(nameOf)).toEqual([
      "Captains",
      "Pinned",
      "Threads",
      "Settled",
    ]);
    expect(rowsIn("Captains")).toEqual(["captain:rook"]);
    expect(rowsIn("Pinned")).toEqual(["thread:pinned"]);
    expect(rowsIn("Threads")).toEqual(["thread:one", "thread:two", "thread:three"]);
    expect(rowsIn("Settled")).toEqual([]);
    await click(button("Settled"));
    expect(rowsIn("Settled")).toEqual(["thread:old"]);
  });

  test("shows the captain's status when idle and prioritizes requests for input", async () => {
    const captainRow = () => all('[data-sidebar-target="captain:rook"]').at(-1)?.textContent;
    const rook = makeThread("rook", { captain: facet("Rook", false, "Fixing the tabs") });
    const shown = { ...input, threads: [rook] };
    await showSidebar(true, shown);
    expect(captainRow()).toContain("RookWaiting for input");
    await showSidebar(true, { ...shown, needsYouByCaptainId: {} });
    expect(captainRow()).toContain("RookFixing the tabs");
  });

  test("selects a range and settles it", async () => {
    const calls = await showSidebar();
    expect(toolbar()).toBeUndefined();
    await click(row("one"), { ctrlKey: true });
    await click(row("three"), { shiftKey: true });
    expect(toolbar()?.textContent).toContain("3 selected");
    await click(button("Settle"));
    expect(calls).toEqual([["change", ["one", "two", "three"], { action: "settle" }]]);
    expect(toolbar()).toBeUndefined();
  });

  test("an empty list starts a thread, and a filtered one clears its filters", async () => {
    const empty = () => all("[data-threads-empty]");
    await showSidebar();
    await click(button("View"));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
    await click(all('[role="menuitemcheckbox"]').find((item) => nameOf(item) === "Unread")!);
    expect(empty().map((item) => item.textContent)).toEqual(["No matchesClear filters"]);
    await click(empty()[0]!);
    expect(empty()).toHaveLength(0);

    let started = 0;
    await showSidebar(true, { ...input, threads: [] }, () => (started += 1));
    expect(empty().map((item) => item.textContent)).toEqual(["No threadsNew thread"]);
    await click(empty()[0]!);
    expect(started).toBe(1);
  });

  test("keeps the selection when a bulk change fails", async () => {
    await showSidebar(false);
    await click(row("one"), { ctrlKey: true });
    await click(button("Archive"));
    expect(toolbar()?.textContent).toContain("1 selected");
  });

  test("asks before deleting", async () => {
    const calls = await showSidebar();
    await click(row("one"), { ctrlKey: true });
    await click(row("two"), { ctrlKey: true });
    await click(button("Delete"));
    expect(calls).toEqual([]);
    const confirm = all('[role="alertdialog"] button, [role="dialog"] button').find((item) =>
      item.textContent?.startsWith("Delete"),
    );
    if (confirm === undefined) throw new Error("No confirmation");
    await click(confirm);
    expect(calls).toEqual([["delete", ["one", "two"]]]);
  });
});

describe("useNeedsYouCount", () => {
  test("is the server's total of asks, approvals, pull requests and findings", async () => {
    let body = {
      total: 12,
      asks: 3,
      approvals: 2,
      openPrs: 4,
      reviewFindings: 3,
      byCaptainThreadId: { rook: 12 },
    };
    const requests: string[] = [];
    const reply = async (request: string | URL | Request) => {
      requests.push(request instanceof Request ? request.url : String(request));
      return Response.json(body);
    };
    globalThis.fetch = Object.assign(reply, { preconnect: realFetch.preconnect });

    function Count() {
      return <output>{counts.useNeedsYouCount()}</output>;
    }
    const count = () => all("output")[0]?.textContent;
    const until = async (text: string) => {
      for (let tries = 0; tries < 50 && count() !== text; tries++) {
        await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
      }
      expect(count()).toBe(text);
    };

    await show(<Count />);
    await until("12");
    expect(requests.every((url) => url.endsWith("/api/needs-you/counts"))).toBe(true);

    body = { ...body, total: 11, asks: 2, byCaptainThreadId: { rook: 11 } };
    const changed: ServerPushEvent = {
      kind: "thread.asks.changed",
      threadId: ThreadId.make("rook"),
    };
    await act(async () => events.emitPlatformEvents([changed]));
    await until("11");
  });
});
