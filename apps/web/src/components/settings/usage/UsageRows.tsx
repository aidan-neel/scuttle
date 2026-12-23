import type {
  ProviderKind,
  UsageGranularity,
  UsageModelSummary,
  UsageProviderSummary,
  UsageTimePoint,
} from "@scuttle/contracts";
import { useState } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { formatModelSlug } from "@/lib/modelName.ts";
import { ExpandableRows } from "../ExpandableRows.tsx";
import { SettingsGroup } from "../primitives.tsx";
import { formatSessions, formatShare, PROVIDER_META } from "./usageFormat.ts";
import {
  type Measured,
  METRIC_VIEW,
  OTHER_METRIC,
  TOTAL_COLOR,
  type UsageMetric,
} from "./usageMetric.ts";

const ROW_CLASS =
  "grid min-h-11 w-full grid-cols-[minmax(0,1fr)_3.25rem_4.75rem] items-center gap-x-4 px-4 py-2 text-left text-body sm:grid-cols-[minmax(0,1fr)_6rem_3.25rem_4.5rem_4.75rem]";

export function UsageProviders({
  providers,
  metric,
  onSelect,
}: {
  readonly providers: ReadonlyArray<UsageProviderSummary>;
  readonly metric: UsageMetric;
  readonly onSelect: (provider: ProviderKind) => void;
}) {
  const { amountOf } = METRIC_VIEW[metric];
  const total = sumOf(providers, amountOf);

  return (
    <SettingsGroup title="Providers">
      {providers
        .toSorted((a, b) => amountOf(b) - amountOf(a))
        .map((entry) => {
          const { label, color } = PROVIDER_META[entry.providerKind];
          return (
            <button
              key={entry.providerKind}
              type="button"
              tabIndex={0}
              aria-label={`Show only ${label}`}
              onClick={() => onSelect(entry.providerKind)}
              className={`${ROW_CLASS} cursor-pointer outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)]`}
            >
              <UsageCells
                name={label}
                logo={entry.providerKind}
                detail={formatSessions(entry.sessions)}
                entry={entry}
                metric={metric}
                total={total}
                color={color}
              />
            </button>
          );
        })}
    </SettingsGroup>
  );
}

type BreakdownView = "models" | "time";

export function UsageBreakdown({
  models,
  series,
  granularity,
  metric,
}: {
  readonly models: ReadonlyArray<UsageModelSummary>;
  readonly series: ReadonlyArray<UsageTimePoint>;
  readonly granularity: UsageGranularity;
  readonly metric: UsageMetric;
}) {
  const [view, setView] = useState<BreakdownView>("models");

  return (
    <SettingsGroup
      title="Breakdown"
      action={
        <SegmentedControl
          label="Break down by"
          value={view}
          options={[
            { value: "models", label: "Models" },
            { value: "time", label: granularity === "hour" ? "Hours" : "Days" },
          ]}
          onValueChange={setView}
        />
      }
    >
      {view === "models" ? (
        <ModelRows models={models} metric={metric} />
      ) : (
        <TimeRows series={series} metric={metric} />
      )}
    </SettingsGroup>
  );
}

function ModelRows({
  models,
  metric,
}: {
  readonly models: ReadonlyArray<UsageModelSummary>;
  readonly metric: UsageMetric;
}) {
  const { amountOf } = METRIC_VIEW[metric];
  const total = sumOf(models, amountOf);
  const ranked = models.toSorted((a, b) => amountOf(b) - amountOf(a));

  return (
    <ExpandableRows label="Models">
      {ranked.map((entry) => (
        <li key={`${entry.providerKind}:${entry.model}`} title={entry.model} className={ROW_CLASS}>
          <UsageCells
            name={formatModelSlug(entry.model)}
            logo={entry.providerKind}
            detail={formatSessions(entry.sessions)}
            entry={entry}
            metric={metric}
            total={total}
            color={PROVIDER_META[entry.providerKind].color}
          />
        </li>
      ))}
    </ExpandableRows>
  );
}

function TimeRows({
  series,
  metric,
}: {
  readonly series: ReadonlyArray<UsageTimePoint>;
  readonly metric: UsageMetric;
}) {
  const newestFirst = series.filter((point) => point.processedTokens > 0).toReversed();
  const total = sumOf(series, METRIC_VIEW[metric].amountOf);

  return (
    <ExpandableRows label="Time">
      {newestFirst.map((point) => (
        <li key={point.bucket} className={ROW_CLASS}>
          <UsageCells
            name={point.label}
            detail={formatSessions(point.sessions)}
            entry={point}
            metric={metric}
            total={total}
            color={TOTAL_COLOR}
          />
        </li>
      ))}
    </ExpandableRows>
  );
}

function UsageCells({
  name,
  logo,
  detail,
  entry,
  metric,
  total,
  color,
}: {
  readonly name: string;
  readonly logo?: ProviderKind;
  readonly detail: string;
  readonly entry: Measured;
  readonly metric: UsageMetric;
  readonly total: number;
  readonly color: string;
}) {
  const main = METRIC_VIEW[metric];
  const other = METRIC_VIEW[OTHER_METRIC[metric]];
  const share = total > 0 ? main.amountOf(entry) / total : 0;

  return (
    <>
      <span className="flex min-w-0 items-center gap-2.5">
        {logo !== undefined && (
          <span skullet-block="" className="inline-flex size-4 shrink-0 rounded-[4px]">
            <BrandLogo brand={logo} className="size-4" />
          </span>
        )}
        <span className="truncate text-fg">{name}</span>
        <span className="hidden shrink-0 text-label text-fg-muted tabular-nums sm:inline">
          {detail}
        </span>
      </span>
      <span
        skullet-block=""
        aria-hidden
        className="hidden h-1 overflow-hidden rounded-full bg-fg/8 sm:block"
      >
        <span
          style={{ width: `${share * 100}%`, backgroundColor: color }}
          className="block h-full rounded-full transition-[width] duration-200 ease-out-quint motion-reduce:transition-none"
        />
      </span>
      <span className="text-right text-label text-fg-muted tabular-nums">{formatShare(share)}</span>
      <span className="hidden text-right text-label text-fg-muted tabular-nums sm:inline">
        {other.format(other.amountOf(entry))}
      </span>
      <span className="text-right text-fg tabular-nums">{main.format(main.amountOf(entry))}</span>
    </>
  );
}

const sumOf = <Entry,>(entries: ReadonlyArray<Entry>, amountOf: (entry: Entry) => number): number =>
  entries.reduce((sum, entry) => sum + amountOf(entry), 0);
