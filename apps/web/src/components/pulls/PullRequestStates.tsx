import { GitPullRequest as GitPullRequestIcon } from "@mynaui/icons-react";
import { Skeleton } from "skullet/react";
import { Icon } from "@/components/ui/Icon.tsx";
import { SkulletSampleMarker } from "@/components/ui/SkeletonSamples.tsx";
import type { ProjectFailure } from "./usePullRequests.ts";

const SAMPLE_ROWS = [
  { repo: "scuttle#175", title: "Add a pull requests page grouped by next action" },
  { repo: "scuttle#172", title: "Keep thread panels steady across tab switches" },
  { repo: "recoder#88", title: "Stream review comments into the thread" },
  { repo: "scuttle#169", title: "Rename a thread from the sidebar menu" },
  { repo: "scuttle#166", title: "Redesign the composer as a recessed well" },
];

export function PullRequestListSkeleton() {
  return (
    <Skeleton loading label="Loading pull requests">
      <div className="flex flex-col gap-px px-2 py-3">
        <SkulletSampleMarker />
        <div className="flex h-7 items-center px-2.5">
          <span className="text-label font-medium">Ready to merge</span>
        </div>
        {SAMPLE_ROWS.map((row) => (
          <div key={row.repo} className="flex h-9 items-center gap-2.5 px-2.5">
            <span skullet-block="" className="size-4 shrink-0 rounded-full" />
            <span className="w-24 shrink-0 font-mono text-meta">{row.repo}</span>
            <span className="min-w-0 flex-1 truncate text-body">{row.title}</span>
            <span className="w-7 shrink-0 text-meta">2h</span>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

const emptyCopy = (
  tab: "open" | "watching",
  filtered: boolean,
  hasProjects: boolean,
): { readonly title: string; readonly body: string } => {
  if (!hasProjects) {
    return {
      title: "No git projects yet",
      body: "Add a project that lives in a git repository to see its pull requests here.",
    };
  }

  if (filtered) {
    return { title: "No matches", body: "No pull requests match this search or project." };
  }

  if (tab === "watching") {
    return {
      title: "Nothing watched",
      body: "Ask a thread to watch a pull request and it shows up here until it settles.",
    };
  }

  return { title: "No open pull requests", body: "Every repository is clear." };
};

export function PullRequestsEmpty({
  tab,
  filtered,
  failures,
  hasProjects,
}: {
  readonly tab: "open" | "watching";
  readonly filtered: boolean;
  readonly failures: ReadonlyArray<ProjectFailure>;
  readonly hasProjects: boolean;
}) {
  const allFailed = hasProjects && failures.length > 0 && !filtered && tab === "open";
  const copy = emptyCopy(tab, filtered, hasProjects);

  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <Icon icon={GitPullRequestIcon} className="size-5 text-fg-muted" />
      <p className="text-body font-medium text-fg">
        {allFailed ? "Could not load pull requests" : copy.title}
      </p>
      <p className="max-w-80 text-meta text-pretty text-fg-muted">
        {allFailed
          ? `${failures.map((failure) => failure.projectName).join(", ")}: ${failures[0]?.message ?? ""}`
          : copy.body}
      </p>
    </div>
  );
}
