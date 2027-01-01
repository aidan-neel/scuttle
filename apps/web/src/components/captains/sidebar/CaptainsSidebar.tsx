import { resourceValue } from "@scuttle/client-runtime";
import { collectDelegatedThreadIds } from "@/lib/sidebarThreads.ts";
import { isThreadUnread, useSeenMarks } from "@/lib/threadSeen.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useCaptainsList, useFoldersList, useNeedsYouSummary, usePendingAsksList } from "../api.ts";
import type { SidebarInput } from "./sidebarModel.ts";
import { type SidebarShellProps, SidebarView } from "./SidebarView.tsx";
import { useSidebarActions } from "./useSidebarActions.ts";

export type CaptainsSidebarProps = SidebarShellProps;

export function CaptainsSidebar(props: CaptainsSidebarProps) {
  const threads = useWorkspaceSelector((state) => state.threads);
  const loading = useWorkspaceSelector((state) => state.loading);
  const activeThreadId = useWorkspaceSelector((state) => state.activeThreadId);
  const agentThreadIds = useWorkspaceSelector((state) => state.agentThreadIds);
  const links = useWorkspaceSelector((state) => state.delegationLinks);
  const agentWork = useWorkspaceSelector((state) => state.agentWork);
  const threadDelegations = useWorkspaceSelector((state) => state.threadDelegations);
  const captains = resourceValue(useCaptainsList());
  const folders = resourceValue(useFoldersList());
  const asks = resourceValue(usePendingAsksList());
  const needsYou = useNeedsYouSummary();
  const seen = useSeenMarks();
  const { actions, failed } = useSidebarActions();

  const asksByThreadId = new Map<string, number>();
  for (const { threadId } of asks ?? []) {
    asksByThreadId.set(threadId, (asksByThreadId.get(threadId) ?? 0) + 1);
  }

  const input: SidebarInput = {
    threads,
    captains,
    folders: folders ?? [],
    spawned: {
      agentThreadIds,
      delegatedThreadIds: collectDelegatedThreadIds(links, agentWork, threadDelegations),
    },
    unreadThreadIds: new Set(
      threads
        .filter(
          (thread) => thread.unreadAt !== undefined || isThreadUnread(thread, seen, activeThreadId),
        )
        .map((thread) => thread.id),
    ),
    asksByThreadId,
    needsYouByCaptainId: needsYou?.byCaptainThreadId ?? {},
  };

  return (
    <SidebarView
      {...props}
      input={input}
      loading={loading}
      activeThreadId={activeThreadId}
      actions={actions}
      failed={failed}
    />
  );
}
