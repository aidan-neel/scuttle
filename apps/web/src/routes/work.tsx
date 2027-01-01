import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { InboxSourcesProvider } from "@/components/inbox/InboxSourcesProvider.tsx";
import { issueSearchParam } from "@/components/issues/issueSheetModel.ts";
import { PageHeader } from "@/components/shell/PageHeader.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  PIXEL_OPEN_SYMBOL,
  PixelArtBoard,
  PixelArtEmptyState,
} from "@/components/ui/PixelArtEmpty.tsx";
import { ToolbarSearch } from "@/components/ui/ToolbarSearch.tsx";
import { WorkBoard } from "@/components/work/WorkBoard.tsx";
import { useWorkDecisions } from "@/components/work/useWorkDecisions.tsx";
import { buildWorkBoard, type WorkCard } from "@/components/work/workBoardModel.ts";
import { WorkSourcesProvider } from "@/components/work/WorkSourcesProvider.tsx";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { homeLocation, threadDestination } from "@/lib/workspaceScope.ts";

export const Route = createFileRoute("/work")({ component: WorkRoute });

function WorkRoute() {
  return (
    <InboxSourcesProvider>
      <WorkPage />
    </InboxSourcesProvider>
  );
}

function WorkPage() {
  const navigate = useNavigate();
  const agents = useWorkspaceSelector((s) => s.agents);
  const issues = useWorkspaceSelector((s) => s.issues);
  const threads = useWorkspaceSelector((s) => s.threads);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const loading = useWorkspaceSelector((s) => s.loading);
  const nowMs = useMinuteNow();
  const [query, setQuery] = useState("");
  const { decisions, review, status, dialog } = useWorkDecisions();
  const lanes = buildWorkBoard({ agents, issues, threads, links, decisions, nowMs }, query);
  const empty = Object.values(lanes).every((cards) => cards.length === 0);
  const searching = query.trim().length > 0;

  const open = (card: WorkCard) => {
    const [decision] = card.decisions;
    if (decision !== undefined) {
      review(decision.id);
      return;
    }
    if (card.kind === "decision") return;
    if (card.kind === "issue") {
      void navigate({ to: "/issues", search: { issue: issueSearchParam(card.issue, issues) } });
      return;
    }
    void navigate(
      card.owner === null
        ? threadDestination(card.thread)
        : { to: "/bots/$agentId", params: { agentId: card.owner.id } },
    );
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PageHeader title="Work">
        {status}
        <ToolbarSearch label="Search work" value={query} onChange={setQuery} />
        <Button
          variant="ghost"
          className="desktop-no-drag"
          onClick={() => void navigate({ to: "/issues" })}
        >
          Issues
        </Button>
      </PageHeader>
      {empty && !searching && !loading ? (
        <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 pb-20">
          <PixelArtEmptyState
            art={<PixelArtBoard symbol={PIXEL_OPEN_SYMBOL} tone="blue" />}
            title="No work yet"
          >
            <Button variant="keycap" size="lg" onClick={() => void navigate(homeLocation())}>
              New thread
            </Button>
          </PixelArtEmptyState>
        </div>
      ) : empty && searching ? (
        <p className="grid min-h-0 flex-1 place-items-center px-6 pb-20 text-label text-fg-muted">
          Nothing matches “{query.trim()}”.
        </p>
      ) : (
        <WorkSourcesProvider>
          <WorkBoard lanes={lanes} onOpen={open} />
        </WorkSourcesProvider>
      )}
      {dialog}
    </section>
  );
}
