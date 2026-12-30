import type { WorkspaceTarget } from "@scuttle/client-runtime";
import type { Agent, DelegationLink, PreviewTab, Thread } from "@scuttle/contracts";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import { crewKeyLabel } from "@/components/agents/crewModel.ts";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { usePreviewTabs } from "@/lib/previewTabs.ts";

/** The picture's box in an agent row. The row keeps it free; the button sits over it. */
export const AGENT_VIEW_SLOT = "h-8.75 w-14 shrink-0";

export interface AgentView {
  readonly tab: PreviewTab;
  /** Whose page it is: the agent's, or one of its workers'. */
  readonly owner: string;
}

const isMidTurn = (thread: Pick<Thread, "status"> | undefined) =>
  thread !== undefined && isThreadBusy(thread.status);

/** The agent's own thread and its workers' threads that are mid-turn, one `id name` per line. */
export const watchedThreadsKey = (
  agent: Pick<Agent, "name" | "primaryThreadId">,
  links: ReadonlyArray<DelegationLink>,
  threads: ReadonlyMap<string, Pick<Thread, "status">>,
  agentsByThread: ReadonlyMap<string, Pick<Agent, "name">>,
): string => {
  const workers = links
    .filter((link) => link.parentThreadId === agent.primaryThreadId && isDelegationActive(link))
    .map((link) => ({
      id: link.childThreadId,
      name: agentsByThread.get(link.childThreadId)?.name ?? crewKeyLabel(link),
    }));

  return [{ id: agent.primaryThreadId, name: agent.name }, ...workers]
    .filter(({ id }) => isMidTurn(threads.get(id)))
    .map(({ id, name }) => `${id} ${name.replace(/\s+/g, " ")}`)
    .join("\n");
};

/** Open browser pages of the watched threads, the most recently changed first. */
export const agentViews = (
  watchedKey: string,
  tabs: ReadonlyArray<PreviewTab>,
): ReadonlyArray<AgentView> => {
  if (watchedKey === "" || tabs.length === 0) return [];
  const owners = new Map(
    watchedKey.split("\n").map((line) => {
      const gap = line.indexOf(" ");
      return [line.slice(0, gap), line.slice(gap + 1)] as const;
    }),
  );

  return tabs
    .flatMap((tab) => {
      const owner = tab.threadId === undefined ? undefined : owners.get(tab.threadId);
      return owner === undefined || tab.url === "about:blank" ? [] : [{ tab, owner }];
    })
    .toSorted((a, b) => b.tab.updatedAt.localeCompare(a.tab.updatedAt));
};

export const useAgentViews = (watchedKey: string, target: WorkspaceTarget) =>
  agentViews(watchedKey, usePreviewTabs(target));
