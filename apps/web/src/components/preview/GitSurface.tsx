import { GitBranch as GitBranchIcon, Refresh as RefreshIcon } from "@mynaui/icons-react";
import type { GitTargetRef } from "@scuttle/client-runtime";
import type { GitRepoStatus } from "@scuttle/contracts";
import { useEffect } from "react";
import { Skeleton } from "skullet/react";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { ForgeLogo } from "@/components/git/ForgeLogo.tsx";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { GitChangesPanel } from "@/components/git/GitChangesPanel.tsx";
import { GitPullRequestsPanel } from "@/components/git/GitPullRequestsPanel.tsx";
import type { GitStatusState } from "@/components/git/useGitStatus.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

interface GitSurfaceProps {
  readonly kind: "changes" | "requests";
  readonly target: GitTargetRef;
  readonly git: GitStatusState;
}

export function GitSurface({ kind, target, git }: GitSurfaceProps) {
  const { status, error, loading, refresh, replace } = git;

  useEffect(() => {
    void refresh();
  }, [kind]);

  if (status === null && error !== null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <FeedbackLine feedback={{ tone: "error", text: error }} />
        <Button variant="outline" size="md" onClick={() => void refresh()}>
          Try again
        </Button>
      </div>
    );
  }

  if (status === null) {
    return (
      <Skeleton loading label="Reading Git status" className="skullet-fill">
        <div className="flex min-h-0 flex-1 flex-col">
          <span skullet-own="" hidden />
          <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-3.5 pt-0.5 pb-2.5">
            <span skullet-block="" className="size-4 shrink-0 rounded-[4px]" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-mono text-label text-fg">main</div>
              <div className="text-meta text-fg-muted">origin/main · ↑1 ↓0</div>
            </div>
          </div>
          <div className="space-y-1.5 p-3">
            {[
              "apps/web/src/components/shell/SearchDialog.tsx",
              "apps/web/src/components/ui/SkeletonSamples.tsx",
              "apps/web/src/lib/workspace.tsx",
            ].map((file) => (
              <div key={file} className="flex h-7 items-center gap-2 font-mono text-label text-fg">
                <span className="w-3 text-meta">M</span>
                <span className="truncate">{file}</span>
              </div>
            ))}
          </div>
        </div>
      </Skeleton>
    );
  }

  if (status.kind === "not-a-repo") {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
        <p className="text-label text-fg">This folder isn't a Git repository.</p>
        <p className="font-mono text-meta break-all text-fg-muted">{status.path}</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RepoBar status={status} loading={loading} onRefresh={() => void refresh()} />
      {kind === "changes" ? (
        <div className="flex min-h-0 flex-1 flex-col p-1.5 [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col [&_ul]:max-h-none [&_ul]:min-h-0 [&_ul]:flex-1">
          <GitChangesPanel target={target} status={status} onStatus={replace} />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5 [&_ul]:max-h-none">
          <GitPullRequestsPanel target={target} status={status} />
        </div>
      )}
    </div>
  );
}

function RepoBar({
  status,
  loading,
  onRefresh,
}: {
  readonly status: GitRepoStatus;
  readonly loading: boolean;
  readonly onRefresh: () => void;
}) {
  const remote = status.remote;
  const webUrl = remote?.webUrl ?? null;
  const changed = status.summary.changed;
  return (
    <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-3.5 pt-0.5 pb-2.5">
      <Icon icon={GitBranchIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate font-mono text-label text-fg">
            {status.branch ?? "detached HEAD"}
          </span>
          {changed > 0 && (
            <span className="flex shrink-0 items-center gap-1 text-meta text-fg-muted tabular-nums">
              <span aria-hidden className="size-1.5 rounded-full bg-warning" />
              {changed} changed
            </span>
          )}
        </div>
        <div className="truncate text-meta text-fg-muted tabular-nums">
          {status.upstream === null
            ? "Not published"
            : `${status.upstream} · ↑${status.ahead} ↓${status.behind}`}
        </div>
      </div>
      {webUrl !== null && (status.forge === "github" || status.forge === "gitlab") && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Open ${remote?.owner}/${remote?.repo}`}
          onClick={() => openExternalUrl(webUrl)}
        >
          <ForgeLogo forge={status.forge} className="size-[0.9375rem] text-fg-secondary" />
        </Button>
      )}
      <Button variant="ghost" size="icon-sm" aria-label="Refresh Git status" onClick={onRefresh}>
        <Icon icon={RefreshIcon} className={cn(loading && "animate-spin")} />
      </Button>
    </div>
  );
}
