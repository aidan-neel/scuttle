import { Plus as PlusIcon } from "@mynaui/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import {
  AgentDirectoryRow,
  ThreadDirectoryRow,
} from "@/components/agents/directory/AgentDirectory.tsx";
import { isOpenThread } from "@/components/inbox/buildInbox.ts";
import { orderAgents } from "@/components/shell/AgentList.tsx";
import { useOpenCreateAgent } from "@/components/shell/openCreateAgent.ts";
import { PageHeader } from "@/components/shell/PageHeader.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ToolbarSearch } from "@/components/ui/ToolbarSearch.tsx";
import { compareIsoDesc } from "@/lib/collections.ts";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useUnifiedAgents } from "@/lib/useFleetThreads.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

export const Route = createFileRoute("/agents/")({ component: AgentsPage });

const THREAD_PAGE = 12;

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title} className="mb-6">
      <h2 className="flex h-8 items-center px-3 text-label font-medium text-fg-muted">{title}</h2>
      {children}
    </section>
  );
}

function AgentsPage() {
  const { rows, loading } = useUnifiedAgents();
  const threads = useWorkspaceSelector((s) => s.threads);
  const agentThreadIds = useWorkspaceSelector((s) => s.agentThreadIds);
  const openCreateAgent = useOpenCreateAgent();
  const nowMs = useMinuteNow();
  const [query, setQuery] = useState("");
  const [threadLimit, setThreadLimit] = useState(THREAD_PAGE);
  const wanted = query.trim().toLowerCase();
  const matches = (...texts: ReadonlyArray<string>) =>
    wanted.length === 0 || texts.some((text) => text.toLowerCase().includes(wanted));

  const agents = orderAgents(rows, "recent").filter(({ agent }) =>
    matches(agent.name, agent.purpose, agent.projectName),
  );
  const openThreads = threads
    .filter(
      (thread) =>
        thread.worker === undefined &&
        thread.spawned !== true &&
        !agentThreadIds.has(thread.id) &&
        isOpenThread(thread, nowMs) &&
        matches(thread.title, thread.projectName),
    )
    .toSorted((a, b) => compareIsoDesc(a.updatedAt, b.updatedAt));
  const nothing = !loading && agents.length === 0 && openThreads.length === 0;
  const empty = nothing && wanted.length === 0;

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PageHeader title="Agents">
        <ToolbarSearch label="Search agents" value={query} onChange={setQuery} />
        {!empty && (
          <Button variant="primary" className="desktop-no-drag" onClick={openCreateAgent}>
            <Icon icon={PlusIcon} />
            New agent
          </Button>
        )}
      </PageHeader>
      {empty ? (
        <EmptyState mascot="agents" title="No agents yet">
          <EmptyStateAction onClick={openCreateAgent}>New agent</EmptyStateAction>
        </EmptyState>
      ) : (
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-3 pt-2 pb-10">
          <div className="mx-auto w-full max-w-[52rem]">
            {agents.length > 0 && (
              <Section title="Agents">
                <ul>
                  {agents.map((row) => (
                    <AgentDirectoryRow key={`${row.kind}:${row.agent.id}`} row={row} />
                  ))}
                </ul>
              </Section>
            )}
            {openThreads.length > 0 && (
              <Section title="Threads">
                <ul>
                  {openThreads.slice(0, threadLimit).map((thread) => (
                    <ThreadDirectoryRow key={thread.id} thread={thread} />
                  ))}
                </ul>
                {openThreads.length > threadLimit && (
                  <Button
                    variant="ghost"
                    className="mt-1 ml-1"
                    onClick={() => setThreadLimit(openThreads.length)}
                  >
                    Show {openThreads.length - threadLimit} more
                  </Button>
                )}
              </Section>
            )}
            {nothing && (
              <p className="py-20 text-center text-label text-fg-muted">
                Nothing matches “{query.trim()}”.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
