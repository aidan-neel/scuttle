import { ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import type {
  ProviderKind,
  UsageGranularity,
  UsageModelSummary,
  UsageProviderSummary,
  UsageTimePoint,
} from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ScrollFadeArea } from "@/components/ui/ScrollFadeArea.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { cn } from "@/lib/utils";
import { SettingsGroup } from "../primitives.tsx";
import {
  formatSessions,
  formatShare,
  formatTokens,
  formatUsd,
  PROVIDER_META,
} from "./usageFormat.ts";

export function UsageProvidersCard({
  providers,
  onSelectProvider,
}: {
  readonly providers: ReadonlyArray<UsageProviderSummary>;
  readonly onSelectProvider: (provider: ProviderKind) => void;
}) {
  if (providers.length === 0) return null;
  const maxTokens = Math.max(1, providers[0]?.processedTokens ?? 1);

  return (
    <SettingsGroup title="Providers">
      {providers.map((entry) => {
        const meta = PROVIDER_META[entry.providerKind];
        const barPct = Math.max(1, (entry.processedTokens / maxTokens) * 100);
        return (
          <button
            key={entry.providerKind}
            type="button"
            tabIndex={0}
            onClick={() => onSelectProvider(entry.providerKind)}
            className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left outline-none transition-colors duration-(--dur-hover) hover:bg-white/[0.03] active:bg-white/[0.05] focus-visible:shadow-[inset_0_0_0_2px_rgb(235_235_236/42%)]"
          >
            <span
              aria-hidden
              skullet-block=""
              style={{ backgroundColor: meta.color }}
              className="size-2 shrink-0 rounded-full"
            />
            <span
              skullet-block=""
              className="inline-flex size-4 shrink-0 items-center justify-center rounded-[4px]"
            >
              <BrandLogo brand={entry.providerKind} className="size-[1.0625rem] shrink-0" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-body font-medium text-fg">{meta.label}</span>
                <span className="shrink-0 text-meta text-fg-muted tabular-nums">
                  {formatSessions(entry.sessions)}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-meta text-fg-muted tabular-nums">
                <span>{formatShare(entry.share)}</span>
                <span aria-hidden className="text-fg-faint">
                  ·
                </span>
                <span>{formatUsd(entry.costUsd)}</span>
              </div>
              <div
                skullet-block=""
                className="mt-1.5 h-[2px] w-full overflow-hidden rounded-full bg-white/[0.05]"
              >
                <div
                  style={{ width: `${barPct}%`, backgroundColor: meta.color }}
                  className="h-full rounded-full opacity-80 transition-[width] duration-200 ease-out-quint"
                />
              </div>
            </div>
            <span className="shrink-0 text-right text-body font-semibold text-fg tabular-nums">
              {formatTokens(entry.processedTokens)}
            </span>
          </button>
        );
      })}
    </SettingsGroup>
  );
}

type BreakdownTab = "model" | "time";
type SortColumn = "name" | "cost" | "share" | "tokens";
type SortDirection = "asc" | "desc";

function SortHeaderButton({
  label,
  column,
  activeColumn,
  direction,
  align = "right",
  className,
  onToggle,
}: {
  readonly label: string;
  readonly column: SortColumn;
  readonly activeColumn: SortColumn;
  readonly direction: SortDirection;
  readonly align?: "left" | "right";
  readonly className?: string;
  readonly onToggle: (column: SortColumn) => void;
}) {
  const active = activeColumn === column;
  const chevron = (
    <Icon
      icon={ChevronDownIcon}
      className={cn(
        "size-[0.8125rem] shrink-0 transition-[transform,opacity] duration-150 ease-out",
        active ? "opacity-100" : "opacity-0 group-hover:opacity-45",
        active && direction === "asc" && "rotate-180",
      )}
    />
  );
  return (
    <button
      type="button"
      tabIndex={0}
      aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}
      onClick={() => onToggle(column)}
      className={cn(
        "group inline-flex cursor-pointer items-center gap-1 rounded-chip py-0.5 text-meta font-medium outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
        align === "right" ? "justify-end" : "justify-start",
        active ? "text-fg" : "text-fg-muted hover:text-fg-secondary",
        className,
      )}
    >
      {align === "right" && chevron}
      <span>{label}</span>
      {align === "left" && chevron}
    </button>
  );
}

const BREAKDOWN_GRID =
  "grid grid-cols-[1.25rem_minmax(0,1fr)_3.5rem_4.5rem] items-center gap-2 px-4 sm:grid-cols-[1.25rem_minmax(0,1fr)_4.75rem_3.5rem_4.5rem]";

function BreakdownRow({
  rank,
  label,
  barPct,
  barColor,
  costUsd,
  share,
  tokens,
}: {
  readonly rank: number;
  readonly label: ReactNode;
  readonly barPct: number;
  readonly barColor: string;
  readonly costUsd: number;
  readonly share: number;
  readonly tokens: number;
}) {
  return (
    <div
      className={cn(
        BREAKDOWN_GRID,
        "py-2.5 transition-colors duration-(--dur-hover) hover:bg-white/[0.02]",
      )}
    >
      <span className="text-meta text-fg-faint tabular-nums">{rank}</span>
      <div className="min-w-0">
        {label}
        <div
          skullet-block=""
          className="mt-1.5 h-[2px] w-full max-w-[13.75rem] overflow-hidden rounded-full bg-white/[0.05]"
        >
          <div
            style={{ width: `${barPct}%`, backgroundColor: barColor }}
            className="h-full rounded-full opacity-80 transition-[width] duration-200 ease-out-quint"
          />
        </div>
      </div>
      <span className="hidden text-right text-label text-fg-secondary tabular-nums sm:block">
        {formatUsd(costUsd)}
      </span>
      <span className="text-right text-meta text-fg-muted tabular-nums">{formatShare(share)}</span>
      <span className="text-right text-label font-medium text-fg tabular-nums">
        {formatTokens(tokens)}
      </span>
    </div>
  );
}

function EmptyBreakdown({ children }: { readonly children: string }) {
  return <div className="px-4 py-6 text-center text-label text-fg-muted">{children}</div>;
}

interface SortableRow {
  readonly costUsd: number;
  readonly processedTokens: number;
}

const compareBy =
  <Row extends SortableRow>(
    column: SortColumn,
    direction: SortDirection,
    nameOf: (row: Row) => string,
    shareOf: (row: Row) => number,
  ) =>
  (a: Row, b: Row): number => {
    const sign = direction === "asc" ? 1 : -1;
    switch (column) {
      case "name":
        return nameOf(a).localeCompare(nameOf(b)) * sign;
      case "cost":
        return (a.costUsd - b.costUsd) * sign || b.processedTokens - a.processedTokens;
      case "share":
        return (shareOf(a) - shareOf(b)) * sign;
      case "tokens":
        return (a.processedTokens - b.processedTokens) * sign;
    }
  };

export function UsageBreakdownCard({
  models,
  series,
  granularity,
  isSample = false,
}: {
  readonly models: ReadonlyArray<UsageModelSummary>;
  readonly series: ReadonlyArray<UsageTimePoint>;
  readonly granularity: UsageGranularity;
  readonly isSample?: boolean;
}) {
  const [tab, setTab] = useState<BreakdownTab>("model");
  const [sortColumn, setSortColumn] = useState<SortColumn>("tokens");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  const handleTabChange = (nextTab: BreakdownTab) => {
    setTab(nextTab);
    setSortColumn(nextTab === "time" ? "name" : "tokens");
    setSortDirection("desc");
  };

  const handleSort = (column: SortColumn) => {
    if (sortColumn === column) {
      setSortDirection((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortColumn(column);
      setSortDirection(column === "name" && tab === "model" ? "asc" : "desc");
    }
  };

  const sortedModels = models.toSorted(
    compareBy(
      sortColumn,
      sortDirection,
      (entry) => entry.model,
      (entry) => entry.share,
    ),
  );
  const maxModelTokens = Math.max(1, ...models.map((item) => item.processedTokens));

  const activeSeries = series.filter((point) => point.processedTokens > 0);
  const totalSeriesTokens = Math.max(
    1,
    activeSeries.reduce((sum, item) => sum + item.processedTokens, 0),
  );
  const maxSeriesTokens = Math.max(1, ...activeSeries.map((item) => item.processedTokens));
  const sortedSeries = activeSeries.toSorted(
    compareBy(
      sortColumn,
      sortDirection,
      (point) => point.bucket,
      (point) => point.processedTokens,
    ),
  );

  const timeLabel = granularity === "hour" ? "Hour" : "Day";

  return (
    <SettingsGroup
      title="Breakdown"
      action={
        <div
          role="tablist"
          aria-label="Breakdown view"
          className="relative inline-flex rounded-control bg-canvas p-0.5 shadow-[inset_0_0_0_1px_var(--color-line)]"
        >
          <HorizontalSlidingIndicator
            activeKey={tab}
            instant={isSample}
            className="rounded-[5px] bg-selected shadow-raised"
          />
          {(
            [
              { id: "model", label: "Model" },
              { id: "time", label: timeLabel },
            ] as const
          ).map((item) => {
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                tabIndex={0}
                role="tab"
                aria-selected={selected}
                onClick={() => handleTabChange(item.id)}
                className={cn(
                  "relative h-6 cursor-pointer rounded-[5px] px-2.5 text-meta font-medium outline-none transition-colors duration-(--dur-hover) active:scale-[0.98] focus-visible:shadow-focus",
                  selected ? "text-fg" : "text-fg-muted hover:text-fg",
                )}
              >
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      }
    >
      <div className={cn(BREAKDOWN_GRID, "bg-white/[0.02] py-2")}>
        <span className="text-meta font-medium text-fg-faint">#</span>
        {(
          [
            { column: "name", label: tab === "model" ? "Model" : timeLabel, align: "left" },
            { column: "cost", label: "Cost", className: "hidden sm:inline-flex" },
            { column: "share", label: "Share" },
            { column: "tokens", label: "Tokens" },
          ] as const
        ).map((header) => (
          <SortHeaderButton
            key={header.column}
            {...header}
            activeColumn={sortColumn}
            direction={sortDirection}
            onToggle={handleSort}
          />
        ))}
      </div>

      {tab === "model" ? (
        sortedModels.length === 0 ? (
          <EmptyBreakdown>No model activity in this period.</EmptyBreakdown>
        ) : (
          <ScrollFadeArea maxHeightClassName="max-h-[22rem]" className="divide-y divide-line">
            {sortedModels.map((entry, idx) => (
              <BreakdownRow
                key={`${entry.providerKind}:${entry.model}`}
                rank={idx + 1}
                label={
                  <div className="flex items-center gap-2">
                    <span
                      skullet-block=""
                      className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-[3px]"
                    >
                      <BrandLogo brand={entry.providerKind} className="size-[0.9375rem] shrink-0" />
                    </span>
                    <span title={entry.model} className="truncate font-mono text-label text-fg">
                      {entry.model}
                    </span>
                  </div>
                }
                barPct={Math.max(1, (entry.processedTokens / maxModelTokens) * 100)}
                barColor={PROVIDER_META[entry.providerKind].color}
                costUsd={entry.costUsd}
                share={entry.share}
                tokens={entry.processedTokens}
              />
            ))}
          </ScrollFadeArea>
        )
      ) : sortedSeries.length === 0 ? (
        <EmptyBreakdown>No activity in this period.</EmptyBreakdown>
      ) : (
        <ScrollFadeArea maxHeightClassName="max-h-[22rem]" className="divide-y divide-line">
          {sortedSeries.map((point, idx) => {
            const leadProvider = point.byProvider[0]?.providerKind;
            return (
              <BreakdownRow
                key={point.bucket}
                rank={idx + 1}
                label={
                  <div className="flex items-baseline gap-2">
                    <span className="text-label font-medium text-fg tabular-nums">
                      {point.label}
                    </span>
                    <span className="text-meta text-fg-faint tabular-nums">
                      {formatSessions(point.sessions)}
                    </span>
                  </div>
                }
                barPct={Math.max(1, (point.processedTokens / maxSeriesTokens) * 100)}
                barColor={leadProvider ? PROVIDER_META[leadProvider].color : "var(--usage-claude)"}
                costUsd={point.costUsd}
                share={point.processedTokens / totalSeriesTokens}
                tokens={point.processedTokens}
              />
            );
          })}
        </ScrollFadeArea>
      )}
    </SettingsGroup>
  );
}
