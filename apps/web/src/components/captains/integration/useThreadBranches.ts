import type { Thread } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { threadLocation } from "@/lib/workspaceScope.ts";
import { useCaptainMutation } from "../api.ts";
import { useCaptainWorkbench } from "./captainWorkbench.tsx";

interface BranchInput {
  readonly prompt?: string;
  readonly selectedText?: string;
}

const bodyOf = ({ prompt = "", selectedText = "" }: BranchInput) => ({
  ...(prompt !== "" && { prompt }),
  ...(selectedText !== "" && { selectedText }),
});

/** Starts a side chat or a fork from this thread, then shows it. */
export function useThreadBranches(thread: Thread) {
  const mutate = useCaptainMutation();
  const { refreshWorkspace } = useWorkspaceActions();
  const navigate = useNavigate();
  const workbench = useCaptainWorkbench();
  // The new thread has to be in the list before its tab or page can find it.
  const syncThreads = () => refreshWorkspace().catch(() => undefined);

  return {
    openSideChat: async (input: BranchInput) => {
      const chat = await mutate((api) => api.createSideChat(thread.id, bodyOf(input)));
      await syncThreads();
      if (input.selectedText) workbench?.addQuote(chat.id, input.selectedText);
      workbench?.openTab({ kind: "side-chat", chatId: chat.id });
      return chat;
    },
    fork: async (summary: boolean, input: BranchInput) => {
      const child = await mutate((api) =>
        api.forkThread(thread.id, { kind: summary ? "fork_summary" : "fork", ...bodyOf(input) }),
      );
      await syncThreads();
      await navigate(threadLocation(child.id));
      return child;
    },
  };
}
