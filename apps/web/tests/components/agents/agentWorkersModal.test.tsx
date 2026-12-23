import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId, ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import {
  type AgentWorker,
  collectAgentWorkers,
  collectThreadWorkers,
  countWorkersByParent,
  formatWorkerCost,
} from "../../../src/components/agents/agentWorkers.ts";
import {
  linkOf,
  makeAgent,
  makeDelegation,
  makeThread,
  TEST_MODEL,
} from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type ModalModule = typeof import("../../../src/components/agents/AgentWorkersModal.tsx");

const PROVIDER: ProviderSnapshot = {
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "Claude",
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [
    { slug: "claude-opus-5-5", name: "Opus 5.5", efforts: ["high"], defaultEffort: "high" },
    { slug: "claude-haiku-5-5", name: "Haiku 5.5", efforts: ["low"], defaultEffort: "low" },
  ],
  checkedAt: "2026-12-03T00:00:00.000Z",
};

const SIVI = makeAgent("sivi", "t-sivi", { name: "Sivi" });

const worker = (n: number, overrides: Partial<AgentWorker> = {}): AgentWorker => ({
  threadId: `worker-${n}`,
  key: `SIVI-${n}`,
  title: `Task ${n}`,
  status: "completed",
  model: "claude-opus-5-5",
  modelLabel: "Opus 5.5",
  costUsd: 0,
  ...overrides,
});

describe("collectAgentWorkers", () => {
  test("lists the bot's own workers active first, with model labels and thread cost", () => {
    const done = makeDelegation("d1", {
      parentThreadId: SIVI.primaryThreadId,
      childThreadId: ThreadId.make("worker-1"),
      title: "Ship docs",
      status: "completed",
    });
    const busy = makeDelegation("d2", {
      parentThreadId: SIVI.primaryThreadId,
      childThreadId: ThreadId.make("worker-2"),
      title: "Fix tests",
      key: "SIVI-52",
      status: "running",
      modelSelection: { ...TEST_MODEL, model: "claude-haiku-5-5" },
    });
    const elsewhere = makeDelegation("d3", { childThreadId: ThreadId.make("worker-3") });
    const workers = collectAgentWorkers(SIVI, {
      links: [linkOf(done), { ...linkOf(busy), key: "SIVI-52" }, linkOf(elsewhere)],
      work: {},
      threads: [makeThread("worker-1", { costUsd: 1.234 }), makeThread("worker-2")],
      providers: [PROVIDER],
    });
    expect(workers).toEqual([
      {
        threadId: "worker-2",
        key: "SIVI-52",
        title: "Fix tests",
        status: "running",
        model: "claude-haiku-5-5",
        modelLabel: "Haiku 5.5",
        costUsd: 0,
      },
      {
        threadId: "worker-1",
        key: null,
        title: "Ship docs",
        status: "completed",
        model: "claude-opus-5-5",
        modelLabel: "Opus 5.5",
        costUsd: 1.234,
      },
    ]);
  });

  test("adds loaded bot work without duplicating linked workers and spells out unknown model slugs", () => {
    const linked = makeDelegation("d1", {
      parentThreadId: SIVI.primaryThreadId,
      childThreadId: ThreadId.make("worker-1"),
    });
    const loaded = makeDelegation("d4", {
      childThreadId: ThreadId.make("worker-4"),
      status: "canceled",
      modelSelection: { ...TEST_MODEL, model: "gpt-9" },
    });
    const workers = collectAgentWorkers(SIVI, {
      links: [linkOf(linked)],
      work: { [SIVI.id]: { delegations: [linked, loaded] } },
      threads: [],
      providers: [PROVIDER],
    });
    expect(workers.map((w) => [w.threadId, w.modelLabel])).toEqual([
      ["worker-1", "Opus 5.5"],
      ["worker-4", "GPT-9"],
    ]);
  });

  test("formats cost as dollars, or a dash when nothing was spent", () => {
    expect(formatWorkerCost(1.234)).toBe("$1.23");
    expect(formatWorkerCost(0.003)).toBe("<$0.01");
    expect(formatWorkerCost(0.01)).toBe("$0.01");
    expect(formatWorkerCost(0)).toBe("—");
  });
});

describe("collectThreadWorkers", () => {
  const parent = "t-plain";
  const linked = makeDelegation("d1", {
    parentThreadId: ThreadId.make(parent),
    childThreadId: ThreadId.make("worker-1"),
    status: "completed",
  });
  const loaded = makeDelegation("d2", {
    parentThreadId: ThreadId.make(parent),
    childThreadId: ThreadId.make("worker-2"),
    status: "running",
  });
  const other = makeDelegation("d3", { childThreadId: ThreadId.make("worker-3") });
  const sources = {
    links: [linkOf(linked), linkOf(other)],
    threadDelegations: { [parent]: [linked, loaded] },
    threads: [],
    providers: [PROVIDER],
  };

  test("lists a plain thread's linked and loaded workers once each, active first", () => {
    expect(collectThreadWorkers(parent, sources).map((w) => [w.threadId, w.status])).toEqual([
      ["worker-2", "running"],
      ["worker-1", "completed"],
    ]);
  });

  test("counts the same workers per parent that the modal lists", () => {
    const counts = countWorkersByParent(sources.links, sources.threadDelegations);

    expect(counts.get(parent)).toBe(collectThreadWorkers(parent, sources).length);
    expect(counts.get(other.parentThreadId)).toBe(1);
    expect(counts.get("t-none")).toBeUndefined();
  });
});

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let modal: ModalModule;
let motion: typeof import("motion/react");
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  modal = await import("../../../src/components/agents/AgentWorkersModal.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderDialog = async (workers: ReadonlyArray<AgentWorker>) => {
  const onOpenChange = mock((_open: boolean) => undefined);
  const onOpenWorker = mock((_threadId: string) => undefined);
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <modal.AgentWorkersDialog
        ownerName="Sivi"
        workers={workers}
        open
        onOpenChange={onOpenChange}
        onOpenWorker={onOpenWorker}
      />,
    );
  });
  await act(async () => {});
  return { onOpenChange, onOpenWorker };
};

const workerRows = () => [...document.body.querySelectorAll("button[data-worker-thread-id]")];

describe("AgentWorkersDialog", () => {
  test("shows queued positions without counting queued workers as active", async () => {
    await renderDialog([
      worker(1, { status: "running" }),
      worker(2, { status: "queued", queue: { reason: "cap", position: 3 } }),
    ]);
    expect(document.body.textContent).toContain("Queued #3");
    expect(document.body.textContent).toContain("1 active");
  });
  test("shows each worker's title, status, model, and cost", async () => {
    await renderDialog([
      worker(52, { status: "running", costUsd: 1.234 }),
      worker(7, { key: null, title: "Draft notes", status: "failed", modelLabel: "Haiku 5.5" }),
    ]);
    expect(document.body.textContent).toContain("Sivi workers");
    expect(document.body.textContent).toContain("2 workers · 1 active");
    const [first, second] = workerRows();
    expect(first?.textContent).toBe("SIVI-52Task 52Opus 5.5$1.23Running");
    expect(second?.textContent).toBe("Draft notesHaiku 5.5—Failed");
  });

  test("shows an empty state for a bot without workers", async () => {
    await renderDialog([]);
    expect(workerRows()).toHaveLength(0);
    expect(document.body.textContent).toContain("Sivi has not started any workers yet.");
  });

  test("scrolls a long crew inside the viewport-capped dialog", async () => {
    await renderDialog(Array.from({ length: 40 }, (_, i) => worker(i + 1)));
    expect(workerRows()).toHaveLength(40);
    const body = document.body.querySelector("ul")?.parentElement;
    expect(body?.className).toContain("overflow-y-auto");
    expect(document.body.querySelector('[role="dialog"]')?.className).toContain("max-h-");
  });

  test("opens the clicked worker thread and closes the dialog", async () => {
    const { onOpenChange, onOpenWorker } = await renderDialog([worker(1), worker(2)]);
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-worker-thread-id="worker-2"]')?.click();
    });
    expect(onOpenWorker).toHaveBeenCalledWith("worker-2");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
