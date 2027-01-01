import type { Thread } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { collectThreadWorkers } from "@/components/agents/agentWorkers.ts";
import { LazyRenameThreadDialog, LazyThreadWorkersModal } from "@/components/shell/lazyDialogs.ts";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { ThreadRowExtras } from "../sidebar/index.ts";

const rowOf = (thread: Thread) =>
  document.querySelector<HTMLElement>(`[data-sidebar-target="thread:${CSS.escape(thread.id)}"]`);

/** The sidebar row menu's Rename and Workers, and the dialogs they open. */
export function useThreadRowDialogs(): { extras: ThreadRowExtras; dialogs: ReactNode } {
  const { renameThread } = useWorkspaceActions();
  const links = useWorkspaceSelector((state) => state.delegationLinks);
  const threadDelegations = useWorkspaceSelector((state) => state.threadDelegations);
  const threads = useWorkspaceSelector((state) => state.threads);
  const providers = useWorkspaceSelector((state) => state.providers);
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();
  const [renaming, setRenaming] = useState<Thread | null>(null);
  const [workersOf, setWorkersOf] = useState<Thread | null>(null);
  const [workersOpen, setWorkersOpen] = useState(false);

  return {
    extras: {
      onRename: (thread) => {
        rememberOpener(rowOf(thread));
        setRenaming(thread);
      },
      workerCount: (thread) =>
        collectThreadWorkers(thread.id, { links, threadDelegations, threads, providers }).length,
      onOpenWorkers: (thread) => {
        setWorkersOf(thread);
        setWorkersOpen(true);
      },
    },
    dialogs: (
      <>
        <LazyMount when={renaming !== null} onDismiss={() => setRenaming(null)}>
          <LazyRenameThreadDialog
            thread={renaming}
            onOpenChange={(next) => !next && setRenaming(null)}
            onRename={renameThread}
            returnFocus={returnFocus}
          />
        </LazyMount>
        {workersOf !== null && (
          <LazyMount when={workersOpen} onDismiss={() => setWorkersOpen(false)}>
            <LazyThreadWorkersModal
              thread={workersOf}
              open={workersOpen}
              onOpenChange={setWorkersOpen}
            />
          </LazyMount>
        )}
      </>
    ),
  };
}
