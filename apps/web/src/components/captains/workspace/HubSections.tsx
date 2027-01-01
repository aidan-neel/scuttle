import {
  ArrowUpRight as OpenIcon,
  CheckCircle as ReadyIcon,
  FileText as PageIcon,
  GitDiff as DiffIcon,
  GitMerge as MergedIcon,
  GitPullRequest as PullRequestIcon,
  Servers as ServersIcon,
  XCircle as FailedIcon,
} from "@mynaui/icons-react";
import { WorkerFace } from "@/components/agents/WorkerFace.tsx";
import { MeterBar, NeedsYouDiamond, WorkingDots } from "@/components/captains/primitives";
import { PROVIDER_META } from "@/components/settings/usage/usageFormat.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { cn } from "@/lib/utils";
import { HubCard, HubRow, HubSection, RowMeta, shownRows } from "./HubParts.tsx";
import {
  type HubData,
  type HubGoal,
  type HubLimit,
  type HubPullRequest,
  type HubService,
  sparkline,
} from "./hubModel.ts";
import type { CaptainTab } from "./tabModel.ts";

const SERVICE_ROWS = 3;

export interface HubSectionProps {
  readonly data: HubData;
  readonly searching: boolean;
  readonly onOpen: (tab: CaptainTab) => void;
}

export function NeedsYouSection({ data, searching, onOpen }: HubSectionProps) {
  const now = useMinuteNow();
  if (data.requests.length === 0) return null;
  return (
    <HubSection
      title="Needs you"
      trailing={
        <span className="text-meta font-bold text-attention tabular-nums">
          {data.requests.length}
        </span>
      }
      onOpen={() => onOpen({ kind: "needs-you", requestId: null })}
    >
      {shownRows(data.requests, searching).map((request) => (
        <HubRow
          key={request.id}
          glyph={<NeedsYouDiamond />}
          name={request.title}
          trailing={<RowMeta>{formatRelativeAge(request.createdAt, now)}</RowMeta>}
          onOpen={() => onOpen({ kind: "needs-you", requestId: request.id })}
        />
      ))}
    </HubSection>
  );
}

function GoalSparkline({ goal }: { readonly goal: HubGoal }) {
  const { line, targetY } = sparkline(goal.points, goal.targetValue);
  const end = line.at(-1);
  if (end === undefined) return null;
  return (
    <svg aria-hidden viewBox="0 0 192 69" fill="none" className="h-13 w-36 shrink-0">
      <path
        d={`M0 ${targetY}H192`}
        stroke="var(--chart-grid-base)"
        strokeWidth="1.5"
        strokeDasharray="5 5"
      />
      <polyline
        points={line.map((point) => `${point.x},${point.y}`).join(" ")}
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-chart"
      />
      <circle cx={end.x} cy={end.y} r="6" strokeWidth="3" className="fill-chart stroke-panel" />
    </svg>
  );
}

function GoalCard({ goal, onOpen }: { readonly goal: HubGoal; readonly onOpen: () => void }) {
  return (
    <HubCard
      title="Goals"
      meta={
        <span title={goal.name} className="type-mono-label min-w-0 truncate text-fg-muted">
          {goal.name}
        </span>
      }
      onOpen={onOpen}
      className="justify-between gap-1.5 pb-2.5"
    >
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-verdict font-semibold text-fg tabular-nums">{goal.value}</p>
          <p className="truncate text-meta text-fg-muted tabular-nums">Target {goal.target}</p>
        </div>
        <GoalSparkline goal={goal} />
      </div>
    </HubCard>
  );
}

function LimitsCard({
  limits,
  resetAt,
  onOpen,
}: {
  readonly limits: ReadonlyArray<HubLimit>;
  readonly resetAt: string | null;
  readonly onOpen: () => void;
}) {
  return (
    <HubCard
      title="Limits"
      meta={
        resetAt !== null && (
          <span className="truncate text-meta text-fg-muted tabular-nums">Resets {resetAt}</span>
        )
      }
      onOpen={onOpen}
      className="gap-2.5 pb-3"
    >
      {limits.map(({ provider, usedPercent }) => (
        <MeterBar
          key={provider}
          label={PROVIDER_META[provider].label}
          percent={usedPercent}
          leading={
            <span aria-hidden className="flex">
              <BrandLogo brand={provider} className="size-[0.8125rem]" />
            </span>
          }
          className="[&_.truncate]:text-button [&_.truncate]:text-fg"
        />
      ))}
    </HubCard>
  );
}

export function GoalsAndLimits({ data, searching, onOpen }: HubSectionProps) {
  const goal = data.goals[0];
  const limits = shownRows(data.limits, searching);
  if (goal === undefined && limits.length === 0) return null;
  return (
    <div className="grid gap-2.5 @md:auto-cols-fr @md:grid-flow-col">
      {goal !== undefined && (
        <GoalCard goal={goal} onOpen={() => onOpen({ kind: "goals", goalId: goal.id })} />
      )}
      {limits.length > 0 && (
        <LimitsCard
          limits={limits}
          resetAt={data.limitsResetAt}
          onOpen={() => onOpen({ kind: "limits" })}
        />
      )}
    </div>
  );
}

export function SubagentsSection({ data, searching, onOpen }: HubSectionProps) {
  if (data.subagents.length === 0) return null;
  const working = data.subagents.filter((item) => item.working).length;
  return (
    <HubSection
      title="Subagents"
      trailing={working > 0 && <RowMeta>{working} working</RowMeta>}
      onOpen={() => onOpen({ kind: "subagents", runId: null })}
    >
      {shownRows(data.subagents, searching).map((item) => (
        <HubRow
          key={item.id}
          glyph={
            <span
              className={cn(
                "[&>*]:size-[1.125rem]",
                item.look.kind !== "bot" && "[&>*]:bg-(--wash-strong)",
              )}
            >
              <WorkerFace look={item.look} size="sm" />
            </span>
          }
          name={item.name}
          trailing={
            <span className="flex shrink-0 items-center gap-2.5">
              <BrandLogo brand={item.provider} className="size-[0.8125rem]" />
              {item.working && <WorkingDots label="Working" />}
            </span>
          }
          onOpen={() => onOpen({ kind: "subagents", runId: item.id })}
        />
      ))}
    </HubSection>
  );
}

const PULL_REQUEST_LOOK: Record<
  HubPullRequest["state"],
  { readonly label: string; readonly tone: string }
> = {
  open: { label: "Open", tone: "text-success" },
  draft: { label: "Draft", tone: "text-fg-faint" },
  merged: { label: "Merged", tone: "text-merged" },
  closed: { label: "Closed", tone: "text-danger" },
};

export function PullRequestsSection({ data, searching, onOpen }: HubSectionProps) {
  if (data.pullRequests.length === 0) return null;
  return (
    <HubSection title="Pull requests" onOpen={() => onOpen({ kind: "pr", number: null })}>
      {shownRows(data.pullRequests, searching).map((pull) => (
        <HubRow
          key={pull.number}
          glyph={
            <Icon
              icon={pull.state === "merged" ? MergedIcon : PullRequestIcon}
              strokeWidth={2}
              label={PULL_REQUEST_LOOK[pull.state].label}
              className={cn("size-[0.9375rem]", PULL_REQUEST_LOOK[pull.state].tone)}
            />
          }
          name={pull.title}
          trailing={
            <span className="flex shrink-0 items-center gap-[0.5625rem] tabular-nums">
              <span className="text-fg-faint">#{pull.number}</span>
              {pull.changes !== null && (
                <>
                  <span className="text-meta text-(--diff-add-fg)">+{pull.changes.additions}</span>
                  <span className="text-meta text-(--diff-remove-fg)">
                    −{pull.changes.deletions}
                  </span>
                </>
              )}
            </span>
          }
          onOpen={() => onOpen({ kind: "pr", number: pull.number })}
        />
      ))}
    </HubSection>
  );
}

export function PagesAndDiffs({ data, searching, onOpen }: HubSectionProps) {
  const now = useMinuteNow();
  if (data.pages.length === 0 && data.diffs.length === 0) return null;
  return (
    <div className="grid gap-x-2.5 gap-y-3 @md:auto-cols-fr @md:grid-flow-col">
      {data.pages.length > 0 && (
        <HubSection
          title="Pages"
          onOpen={() => onOpen({ kind: "pages", pageId: null, title: null })}
        >
          {shownRows(data.pages, searching).map((page) => (
            <HubRow
              key={page.id}
              glyph={<Icon icon={PageIcon} className="size-4 text-fg-muted" />}
              name={page.title}
              trailing={<RowMeta>{formatRelativeAge(page.updatedAt, now)}</RowMeta>}
              onOpen={() => onOpen({ kind: "pages", pageId: page.id, title: page.title })}
            />
          ))}
        </HubSection>
      )}
      {data.diffs.length > 0 && (
        <HubSection title="Diffs" onOpen={() => onOpen({ kind: "diff", branch: null })}>
          {shownRows(data.diffs, searching).map((diff) => (
            <HubRow
              key={diff.branch}
              glyph={<Icon icon={DiffIcon} className="size-4 text-fg-muted" />}
              name={diff.branch}
              trailing={
                <RowMeta>
                  {diff.fileCount} {diff.fileCount === 1 ? "file" : "files"}
                </RowMeta>
              }
              onOpen={() => onOpen({ kind: "diff", branch: diff.branch })}
            />
          ))}
        </HubSection>
      )}
    </div>
  );
}

function ServiceGlyph({ status }: { readonly status: HubService["status"] }) {
  if (status === "starting") return <WorkingDots label="Starting" />;
  if (status === null)
    return <Icon icon={ServersIcon} className="size-[0.9375rem] text-fg-muted" />;
  const ready = status === "ready";
  return (
    <Icon
      icon={ready ? ReadyIcon : FailedIcon}
      strokeWidth={2}
      label={ready ? "Ready" : "Failed"}
      className={cn("size-[0.9375rem]", ready ? "text-success" : "text-danger")}
    />
  );
}

export function ServicesSection({
  data,
  searching,
  onOpen,
  onOpenService,
  keepAwake,
  onKeepAwakeChange,
}: HubSectionProps & {
  readonly onOpenService: (service: HubService) => void;
  readonly keepAwake: boolean;
  readonly onKeepAwakeChange: (keepAwake: boolean) => void;
}) {
  if (data.services.length === 0 && searching) return null;
  return (
    <HubSection
      title="Services"
      trailing={
        <span className="flex items-center gap-2 text-button text-fg-secondary">
          <span aria-hidden>Keep awake</span>
          <Switch
            aria-label="Keep awake"
            checked={keepAwake}
            onCheckedChange={onKeepAwakeChange}
            className="h-[1.125rem] w-[1.875rem] bg-track [&>span]:size-3.5 [&>span[data-checked]]:translate-x-3"
          />
        </span>
      }
      onOpen={() => onOpen({ kind: "services", serviceId: null })}
    >
      {shownRows(data.services, searching, SERVICE_ROWS).map((service) => (
        <HubRow
          key={service.id}
          glyph={<ServiceGlyph status={service.status} />}
          name={service.name}
          detail={service.slot}
          trailing={
            <span className="flex shrink-0 items-center gap-[0.5625rem]">
              <span className="type-mono-label text-fg-secondary">:{service.port}</span>
              <Icon icon={OpenIcon} className="size-[0.9375rem] text-fg-muted" />
            </span>
          }
          onOpen={() => onOpenService(service)}
        />
      ))}
    </HubSection>
  );
}
