import { FileText as PageIcon } from "@mynaui/icons-react";
import { resourceValue } from "@scuttle/client-runtime";
import type { Thread } from "@scuttle/contracts";
import type { ThreadAskId } from "@scuttle/shared/ids";
import { useState } from "react";
import { useTask } from "@/components/agents/useTask.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { DriveMarkdown } from "../settings/DriveMarkdown.tsx";
import { NeedsYouDock } from "../stream/index.ts";
import { GoalsPane, ServicesPane } from "../swarms/index.ts";
import {
  type DriveRef,
  useCaptainGoals,
  useDriveEntries,
  useDriveFile,
  useGoalDetail,
  useWorkMutation,
} from "../workApi.ts";
import type { CaptainTab, CaptainTabOf } from "../workspace/index.ts";
import { PaneEmpty, PaneFailed, PaneLoading } from "../workspace/PaneNotice.tsx";
import { useResolveAsk } from "./CaptainComposerDock.tsx";
import { useCaptainWorkbench } from "./captainWorkbench.tsx";
import { crewWorktrees, mergeOverlaps, useCrewSlots } from "./crewWorktrees.ts";
import { isHtml, isPage, pageTitle } from "./drivePages.ts";
import { PaneBack, PaneList, PaneListRow } from "./PaneList.tsx";
import { useWorktreeOverlaps } from "./worktreeResources.ts";

function TaskError({ message }: { readonly message: string | null }) {
  if (message === null) return null;
  return (
    <p role="alert" className="shrink-0 px-5 pb-1.5 text-label text-danger">
      {message}
    </p>
  );
}

export function NeedsYouSlot({
  thread,
  requestId,
}: {
  readonly thread: Thread;
  readonly requestId: string | null;
}) {
  const asks = useCaptainWorkbench()?.pendingAsks ?? [];
  const resolve = useResolveAsk(thread);
  const [picked, setPicked] = useState<ThreadAskId | null | undefined>(undefined);
  const first = asks.find(({ id }) => id === requestId) ?? asks[0];
  const kept = picked === null || asks.some(({ id }) => id === picked);
  if (asks.length === 0) return <PaneEmpty label="Nothing needs you" className="flex-1" />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-1 pb-4">
      <NeedsYouDock
        asks={asks}
        openAskId={picked !== undefined && kept ? picked : (first?.id ?? null)}
        onOpenAskChange={setPicked}
        onResolve={resolve}
      />
    </div>
  );
}

export function GoalsSlot({
  thread,
  goalId,
  onOpen,
}: {
  readonly thread: Thread;
  readonly goalId: string | null;
  readonly onOpen: (tab: CaptainTabOf<"goals">) => void;
}) {
  const goals = useCaptainGoals(thread.id);
  const listed = goals.kind === "ready" ? goals.value : [];
  const goal = listed.find(({ id }) => id === goalId) ?? listed[0];
  const detail = useGoalDetail(goal?.id ?? null);
  const mutate = useWorkMutation(thread.id);
  const task = useTask();

  if (goals.kind === "loading") return <PaneLoading className="flex-1" />;
  if (goals.kind === "failed") return <PaneFailed onRetry={goals.onRetry} className="flex-1" />;
  if (goal === undefined) return <PaneEmpty label="No goals" className="flex-1" />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {listed.length > 1 && (
        <div
          role="group"
          aria-label="Goals"
          className="scrollbar-none flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto px-3"
        >
          {listed.map(({ id, key }) => (
            <Button
              key={id}
              variant="ghost"
              size="sm"
              aria-pressed={id === goal.id}
              onClick={() => onOpen({ kind: "goals", goalId: id })}
              className="shrink-0 aria-pressed:bg-selected aria-pressed:text-fg"
            >
              {key}
            </Button>
          ))}
        </div>
      )}
      <TaskError message={task.error} />
      <GoalsPane
        key={goal.id}
        goal={goal}
        points={detail.kind === "ready" ? detail.value.points : []}
        onStatusChange={(status) =>
          void task.run(
            () => mutate((api) => api.updateGoal(goal.id, { status })),
            "Couldn't update the goal.",
          )
        }
        onToggleCriterion={(criterionId) =>
          void task.run(
            () => mutate((api) => api.toggleGoalCriterion(goal.id, criterionId)),
            "Couldn't update the goal.",
          )
        }
      />
    </div>
  );
}

export function ServicesSlot({
  thread,
  keepAwake,
  onOpen,
}: {
  readonly thread: Thread;
  readonly keepAwake: {
    readonly on: boolean;
    readonly error: string | null;
    readonly set: (on: boolean) => void;
  };
  readonly onOpen: (tab: CaptainTab) => void;
}) {
  const slots = useCrewSlots(thread);
  const threads = useWorkspaceSelector((state) => state.threads);
  const report = resourceValue(useWorktreeOverlaps(thread.projectId));
  return (
    <>
      <TaskError message={keepAwake.error} />
      <ServicesPane
        showTab={false}
        slots={slots}
        keepAwake={keepAwake.on}
        overlaps={report === undefined ? [] : mergeOverlaps(report, crewWorktrees(threads, thread))}
        onKeepAwakeChange={keepAwake.set}
        onCompare={() => onOpen({ kind: "diff", branch: null })}
      />
    </>
  );
}

function OpenPage({ drive, path }: { readonly drive: DriveRef; readonly path: string }) {
  const file = useDriveFile(drive, path);
  if (file.kind === "loading") return <PaneLoading className="flex-1" />;
  if (file.kind === "failed") return <PaneFailed onRetry={file.onRetry} className="flex-1" />;
  if (isHtml(path)) {
    return (
      // An empty sandbox runs no scripts: a page is agent output, not part of the app.
      <iframe
        title={pageTitle(path)}
        sandbox=""
        srcDoc={file.value.content}
        className="min-h-0 w-full flex-1 bg-white"
      />
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1.5 pb-6">
      <DriveMarkdown text={file.value.content} />
    </div>
  );
}

/** Pages and reports from the Captain's Drive. */
export function PagesSlot({
  thread,
  pageId,
  onOpen,
}: {
  readonly thread: Thread;
  readonly pageId: string | null;
  readonly onOpen: (tab: CaptainTabOf<"pages">) => void;
}) {
  const now = useMinuteNow();
  const drive: DriveRef | null =
    thread.captain === undefined ? null : { scope: "captain", id: thread.id };
  const entries = useDriveEntries(drive);

  if (drive === null) return <PaneEmpty label="No pages" className="flex-1" />;
  if (pageId !== null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PaneBack
          label="All pages"
          title={pageTitle(pageId)}
          onBack={() => onOpen({ kind: "pages", pageId: null, title: null })}
        />
        <OpenPage drive={drive} path={pageId} />
      </div>
    );
  }
  if (entries.kind === "loading") return <PaneLoading className="flex-1" />;
  if (entries.kind === "failed") return <PaneFailed onRetry={entries.onRetry} className="flex-1" />;
  const pages = entries.value.filter(isPage);
  if (pages.length === 0) return <PaneEmpty label="No pages" className="flex-1" />;
  return (
    <PaneList label="Pages">
      {pages.map(({ path, updatedAt }) => (
        <PaneListRow
          key={path}
          name={pageTitle(path)}
          glyph={<Icon icon={PageIcon} className="size-4" />}
          trailing={
            <span className="shrink-0 text-meta text-fg-faint tabular-nums">
              {formatRelativeAge(updatedAt, now)}
            </span>
          }
          onOpen={() => onOpen({ kind: "pages", pageId: path, title: pageTitle(path) })}
        />
      ))}
    </PaneList>
  );
}
