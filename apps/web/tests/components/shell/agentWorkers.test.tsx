import { describe, expect, mock, test } from "bun:test";
import type { AgentDelegation, DelegationLink } from "@scuttle/contracts";
import { AgentDelegationId, AgentId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentWorkerList, workerListId } from "../../../src/components/shell/AgentWorkerList.tsx";
import {
  collectAgentWorkers,
  isWorkerListExpanded,
  type SidebarWorker,
  visibleWorkerCount,
  WORKER_PREVIEW_LIMIT,
} from "../../../src/components/shell/agentWorkers.ts";

const AGENT = { id: AgentId.make("agent-sivi"), primaryThreadId: ThreadId.make("thread-sivi") };

const link = (
  n: number,
  status: DelegationLink["status"],
  parent: string = AGENT.primaryThreadId,
): DelegationLink => ({
  delegationId: AgentDelegationId.make(`del-${n}`),
  parentThreadId: ThreadId.make(parent),
  childThreadId: ThreadId.make(`worker-${n}`),
  status,
  key: `SIVI-${n}`,
  title: `Task ${n}`,
  role: "workhorse",
  providerId: ProviderId.make("claude"),
  model: "claude-opus-5-5",
});

const delegation = (n: number, status: AgentDelegation["status"]): AgentDelegation => ({
  id: AgentDelegationId.make(`del-${n}`),
  agentId: AGENT.id,
  parentThreadId: ThreadId.make("thread-other"),
  childThreadId: ThreadId.make(`worker-${n}`),
  role: "workhorse",
  kind: "task",
  title: `Detail ${n}`,
  brief: "Do it",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
    effort: "high",
  },
  status,
  bounceCount: 0,
  maxBounces: 3,
  createdAt: "2026-12-01T00:00:00.000Z",
});

const worker = (n: number, status: SidebarWorker["status"]): SidebarWorker => ({
  threadId: `worker-${n}`,
  key: `SIVI-${n}`,
  title: `Task ${n}`,
  status,
});

const noop = () => undefined;

const listProps = (overrides: Partial<Parameters<typeof AgentWorkerList>[0]> = {}) => ({
  agentId: AGENT.id,
  agentName: "Sivi",
  workers: [worker(1, "running"), worker(2, "waiting_parent"), worker(3, "completed")],
  expanded: true,
  showAll: false,
  currentThreadId: null,
  onToggle: noop,
  onShowAll: noop,
  onOpen: noop,
  onPrefetch: noop,
  ...overrides,
});

interface ButtonProps {
  readonly children?: ReactNode;
  readonly onClick?: () => void;
  readonly "aria-expanded"?: boolean;
  readonly "data-worker-thread-id"?: string;
}

const findButtons = (node: ReactNode, out: Array<ButtonProps> = []): Array<ButtonProps> => {
  if (Array.isArray(node)) {
    for (const child of node) findButtons(child, out);
  } else if (isValidElement<ButtonProps>(node)) {
    if (node.type === "button") out.push(node.props);
    findButtons(node.props.children, out);
  }
  return out;
};

describe("collectAgentWorkers", () => {
  test("lists only the bot's own workers, active ones first in server order", () => {
    const workers = collectAgentWorkers(
      AGENT,
      [
        link(3, "completed"),
        link(2, "running"),
        link(9, "running", "thread-else"),
        link(1, "failed"),
      ],
      {},
    );
    expect(workers.map((w) => w.key)).toEqual(["SIVI-2", "SIVI-3", "SIVI-1"]);
  });

  test("adds loaded agent work without duplicating linked workers", () => {
    const workers = collectAgentWorkers(AGENT, [link(1, "running")], {
      [AGENT.id]: { delegations: [delegation(1, "running"), delegation(4, "canceled")] },
    });
    expect(workers).toEqual([
      { threadId: "worker-1", key: "SIVI-1", title: "Task 1", status: "running" },
      { threadId: "worker-4", key: null, title: "Detail 4", status: "canceled" },
    ]);
  });
});

describe("worker list defaults", () => {
  test("starts expanded while a worker is active or open, collapsed otherwise", () => {
    expect(isWorkerListExpanded(undefined, [worker(1, "running")], null)).toBe(true);
    expect(isWorkerListExpanded(undefined, [worker(1, "completed")], null)).toBe(false);
    expect(isWorkerListExpanded(undefined, [worker(1, "completed")], "worker-1")).toBe(true);
  });

  test("respects the user's toggle over the default", () => {
    expect(isWorkerListExpanded(false, [worker(1, "running")], null)).toBe(false);
    expect(isWorkerListExpanded(true, [worker(1, "failed")], null)).toBe(true);
  });

  test("caps a noisy crew but never hides active or open workers", () => {
    const finished = Array.from({ length: 9 }, (_, i) => worker(i + 1, "completed"));
    expect(visibleWorkerCount(finished, false, null)).toBe(WORKER_PREVIEW_LIMIT);
    expect(visibleWorkerCount(finished, true, null)).toBe(9);
    expect(visibleWorkerCount(finished, false, "worker-8")).toBe(8);
    const busy = Array.from({ length: 7 }, (_, i) => worker(i + 1, "running"));
    expect(visibleWorkerCount(busy, false, null)).toBe(7);
  });
});

describe("AgentWorkerList", () => {
  test("renders each worker's key, title, and status under the bot", () => {
    const markup = renderToStaticMarkup(<AgentWorkerList {...listProps()} />);
    expect(markup).toContain(`id="${workerListId(AGENT.id)}"`);
    expect(markup).toContain('aria-label="Sivi workers"');
    expect(markup).toContain("3 workers");
    expect(markup).toContain("· 2 active");
    for (const text of ["SIVI-1", "Task 1", "Running", "SIVI-2", "Waiting", "SIVI-3", "Done"]) {
      expect(markup).toContain(text);
    }
  });

  test("hides the nested list when collapsed and reports it on the toggle", () => {
    const markup = renderToStaticMarkup(<AgentWorkerList {...listProps({ expanded: false })} />);
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain(`aria-controls="${workerListId(AGENT.id)}"`);
    expect(markup).not.toContain("SIVI-1");
  });

  test("marks the open worker as the current page", () => {
    const markup = renderToStaticMarkup(
      <AgentWorkerList {...listProps({ currentThreadId: "worker-2" })} />,
    );
    const current = markup.match(/<button[^>]*data-worker-thread-id="worker-2"[^>]*>/)?.[0];
    expect(current).toContain('aria-current="page"');
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
  });

  test("offers to show the rest of a long finished crew", () => {
    const workers = Array.from({ length: 8 }, (_, i) => worker(i + 1, "completed"));
    const onShowAll = mock(noop);
    const tree = AgentWorkerList(listProps({ workers, onShowAll }));
    expect(renderToStaticMarkup(tree)).toContain("Show 3 more");
    expect(findButtons(tree).filter((b) => b["data-worker-thread-id"])).toHaveLength(5);
    findButtons(tree).at(-1)?.onClick?.();
    expect(onShowAll).toHaveBeenCalledTimes(1);
  });

  test("toggles the list and opens the clicked worker thread", () => {
    const onToggle = mock(noop);
    const onOpen = mock((_threadId: string) => undefined);
    const buttons = findButtons(AgentWorkerList(listProps({ onToggle, onOpen })));
    buttons.find((b) => b["aria-expanded"] !== undefined)?.onClick?.();
    expect(onToggle).toHaveBeenCalledTimes(1);
    buttons.find((b) => b["data-worker-thread-id"] === "worker-2")?.onClick?.();
    expect(onOpen).toHaveBeenCalledWith("worker-2");
  });
});
