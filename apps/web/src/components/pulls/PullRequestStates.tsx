import {
  DangerTriangle as DangerTriangleIcon,
  GitPullRequest as GitPullRequestIcon,
} from "@mynaui/icons-react";
import { Skeleton } from "skullet/react";
import { InlineCodeText } from "@/components/ui/CodePill.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  PIXEL_MERGE_SYMBOL,
  PixelArtBoard,
  PixelArtEmptyState,
} from "@/components/ui/PixelArtEmpty.tsx";
import { SkulletSampleMarker } from "@/components/ui/SkeletonSamples.tsx";
import { type ProjectFailure, PULL_REQUEST_PAGE_SIZE } from "./pullRequestLoad.ts";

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
            <span className="w-28 shrink-0 font-mono text-meta">{row.repo}</span>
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
      title: "No repository connected",
      body: "Connect where your code lives to review and merge pull requests here.",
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

  return {
    title: "No open pull requests",
    body: "New ones show up here, from you and your agents.",
  };
};

function EmptyFrame({
  title,
  children,
}: {
  readonly title: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <Icon icon={GitPullRequestIcon} className="size-5 text-fg-muted" />
      <p className="text-body font-medium text-fg">{title}</p>
      {children}
    </div>
  );
}

export function PullRequestsEmpty({
  tab,
  filtered,
  hasProjects,
}: {
  readonly tab: "open" | "watching";
  readonly filtered: boolean;
  readonly hasProjects: boolean;
}) {
  const copy = emptyCopy(tab, filtered, hasProjects);

  return (
    <div className="grid min-h-full place-items-center pb-16">
      <PixelArtEmptyState
        art={<PixelArtBoard symbol={PIXEL_MERGE_SYMBOL} tone={hasProjects ? "stone" : "blue"} />}
        title={copy.title}
        description={copy.body}
      />
    </div>
  );
}

function FailureLines({ failures }: { readonly failures: ReadonlyArray<ProjectFailure> }) {
  return failures.map((failure) => (
    <p key={failure.projectName} className="text-pretty">
      <span className="font-medium text-fg-secondary">{failure.projectName}</span>:{" "}
      <InlineCodeText text={failure.message} />
    </p>
  ));
}

export function PullRequestsLoadError({
  failures,
}: {
  readonly failures: ReadonlyArray<ProjectFailure>;
}) {
  return (
    <EmptyFrame title="Could not load pull requests">
      <div className="flex max-w-96 flex-col gap-1 text-meta text-fg-muted">
        <FailureLines failures={failures} />
      </div>
    </EmptyFrame>
  );
}

export function PullRequestsNotice({
  failures,
  capped,
}: {
  readonly failures: ReadonlyArray<ProjectFailure>;
  readonly capped: ReadonlyArray<string>;
}) {
  if (failures.length === 0 && capped.length === 0) return null;

  return (
    <div className="flex flex-col gap-1 px-4 pt-3 text-meta text-fg-muted">
      {failures.length > 0 && (
        <div
          role="status"
          className="flex gap-2 rounded-control border border-edge bg-panel px-3 py-2"
        >
          <Icon icon={DangerTriangleIcon} className="mt-px size-3.5 shrink-0 text-warning" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <FailureLines failures={failures} />
          </div>
        </div>
      )}
      {capped.length > 0 && (
        <p className="text-pretty">
          Showing at most {PULL_REQUEST_PAGE_SIZE} open pull requests from {capped.join(", ")}.
        </p>
      )}
    </div>
  );
}
