import type { Agent, Thread } from "@scuttle/contracts";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { requestDesignPane } from "@/components/design/designPaneRequest.ts";
import { useLens } from "@/lens/LensProvider.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { threadDestination } from "@/lib/workspaceScope.ts";
import type { SearchPage } from "./searchPages.ts";

const THREAD_PATH = /\/threads\/([^/]+)$/;
const BOT_PATH = /^\/bots\/([^/]+)$/;

/** The thread on screen, which the design canvas opens beside. */
export const threadIdOnPage = (pathname: string, agents: ReadonlyArray<Agent>): string | null => {
  const threadId = THREAD_PATH.exec(pathname)?.[1];
  if (threadId !== undefined) return threadId === "new" ? null : threadId;
  const agentId = BOT_PATH.exec(pathname)?.[1];
  return agents.find((agent) => agent.id === agentId)?.primaryThreadId ?? null;
};

export const latestThread = (threads: ReadonlyArray<Thread>): Thread | undefined =>
  threads.reduce<Thread | undefined>(
    (latest, thread) =>
      latest === undefined || Date.parse(thread.updatedAt) > Date.parse(latest.updatedAt)
        ? thread
        : latest,
    undefined,
  );

export function useOpenSearchPage() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const agents = useWorkspaceSelector((s) => s.agents);
  const threads = useWorkspaceSelector((s) => s.threads);
  const { triggerWebCapture } = useLens();
  const shown = threadIdOnPage(pathname, agents);
  const fallback = shown === null ? latestThread(threads) : undefined;

  const openDesignCanvas = () => {
    if (shown !== null) {
      requestDesignPane(shown);
      return;
    }
    if (fallback === undefined) return;
    const owner = agents.find((agent) => agent.primaryThreadId === fallback.id);
    requestDesignPane(fallback.id);
    void navigate(
      owner === undefined
        ? threadDestination(fallback)
        : { to: "/bots/$agentId", params: { agentId: owner.id } },
    );
  };

  return {
    canOpen: (page: SearchPage) =>
      page.target.kind !== "design-canvas" || shown !== null || fallback !== undefined,
    open: ({ target }: SearchPage) => {
      if (target.kind === "page") void navigate({ to: target.to });
      else if (target.kind === "agent-stack") {
        void navigate({ to: "/skills", search: target.search });
      } else if (target.kind === "settings") {
        void navigate({ to: "/settings/$section", params: { section: target.section } });
      } else if (target.kind === "lens-capture") void triggerWebCapture();
      else openDesignCanvas();
    },
  };
}
