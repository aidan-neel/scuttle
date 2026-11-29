import type { DelegationLink, Thread } from "@scuttle/contracts";

export type SidebarRow =
  | {
      readonly kind: "thread";
      readonly thread: Thread;
      readonly subagentCount: number;
      readonly subagentRunningCount: number;
      readonly expanded: boolean;
    }
  | {
      readonly kind: "child";
      readonly parentId: string;
      readonly link: DelegationLink;
      readonly thread: Thread;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    };

export interface SidebarThreadRows {
  readonly topLevel: ReadonlyArray<Thread>;
  readonly rows: ReadonlyArray<SidebarRow>;
}

const isRunningChild = (child: { readonly link: DelegationLink; readonly thread: Thread }) =>
  child.thread.status.kind === "running" ||
  child.link.status === "running" ||
  child.link.status === "waiting_parent";

export const isWorkerThread = (thread: Thread): boolean => thread.worker !== undefined;

export const buildSidebarThreadRows = (input: {
  readonly threads: ReadonlyArray<Thread>;
  readonly links: ReadonlyArray<DelegationLink>;
  readonly openTabThreadIds: ReadonlySet<string>;
  readonly collapsedParents: ReadonlySet<string>;
}): SidebarThreadRows => {
  const byId = new Map<string, Thread>();
  for (const thread of input.threads) byId.set(thread.id, thread);
  const linkedChildIds = new Set(input.links.map((link) => link.childThreadId));
  const topLevel = input.threads.filter(
    (thread) => !isWorkerThread(thread) && !linkedChildIds.has(thread.id),
  );
  const topLevelIds = new Set(topLevel.map((thread) => thread.id));

  const childrenByParent = new Map<string, { link: DelegationLink; thread: Thread }[]>();
  for (const link of input.links) {
    if (!topLevelIds.has(link.parentThreadId)) continue;
    if (!input.openTabThreadIds.has(link.childThreadId)) continue;
    const thread = byId.get(link.childThreadId);
    if (thread === undefined) continue;
    const group = childrenByParent.get(link.parentThreadId) ?? [];
    group.push({ link, thread });
    childrenByParent.set(link.parentThreadId, group);
  }

  const rows: SidebarRow[] = [];
  for (const thread of topLevel) {
    const children = childrenByParent.get(thread.id) ?? [];
    const expanded = children.length > 0 && !input.collapsedParents.has(thread.id);
    rows.push({
      kind: "thread",
      thread,
      subagentCount: children.length,
      subagentRunningCount: children.filter(isRunningChild).length,
      expanded,
    });
    if (!expanded) continue;
    children.forEach((child, index) => {
      rows.push({
        kind: "child",
        parentId: thread.id,
        link: child.link,
        thread: child.thread,
        isFirst: index === 0,
        isLast: index === children.length - 1,
      });
    });
  }
  return { topLevel, rows };
};
