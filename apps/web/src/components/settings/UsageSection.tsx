import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import type {
  ProviderKind,
  UsageProviderFilter,
  UsageRange,
  UsageReport,
} from "@scuttle/contracts";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { SegmentedControl, type SegmentOption } from "@/components/ui/SegmentedControl.tsx";
import { easeOut } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { SETTINGS_STACK, SettingsGroup } from "./primitives.tsx";
import { SAMPLE_USAGE_REPORT } from "./usage/sampleUsage.ts";
import { UsageChart } from "./usage/UsageChart.tsx";
import { formatSessions, PROVIDER_META, PROVIDER_ORDER } from "./usage/usageFormat.ts";
import { METRIC_VIEW, type UsageMetric } from "./usage/usageMetric.ts";
import { UsageBreakdown, UsageProviders } from "./usage/UsageRows.tsx";
import { UsageTokenTypes } from "./usage/UsageTokenTypes.tsx";
import { useUsageReport } from "./usage/useUsageReport.ts";

const SPIN_MS = 550;

const RANGES: ReadonlyArray<SegmentOption<UsageRange>> = [
  { value: "24h", label: "24h", hint: "Last 24 hours" },
  { value: "7d", label: "7d", hint: "Last 7 days" },
  { value: "30d", label: "30d", hint: "Last 30 days" },
  { value: "90d", label: "90d", hint: "Last 90 days" },
];

const RANGE_DAYS: Record<UsageRange, number> = { "24h": 1, "7d": 7, "30d": 30, "90d": 90 };

const METRICS: ReadonlyArray<SegmentOption<UsageMetric>> = [
  { value: "cost", label: "Cost" },
  { value: "tokens", label: "Tokens" },
];

const PROVIDERS: ReadonlyArray<PickerOption<UsageProviderFilter>> = [
  { value: "all", label: "All providers" },
  ...PROVIDER_ORDER.map((kind) => ({
    value: kind,
    label: PROVIDER_META[kind].label,
    icon: <BrandLogo brand={kind} className="size-4 shrink-0" />,
  })),
];

export function UsageSection() {
  const [range, setRange] = useState<UsageRange>("7d");
  const [metric, setMetric] = useState<UsageMetric>("cost");
  const [provider, setProvider] = useState<UsageProviderFilter>("all");
  const { report, error, switching, refreshing, refresh } = useUsageReport(range, provider);
  const loading =
    error === null && (report === null || (report.indexing && report.totals.processedTokens === 0));

  return (
    <div className={SETTINGS_STACK}>
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          label="Time range"
          size="lg"
          value={range}
          options={RANGES}
          onValueChange={setRange}
        />
        <SegmentedControl
          label="Measure"
          size="lg"
          value={metric}
          options={METRICS}
          onValueChange={setMetric}
        />
        <div className="ml-auto flex items-center gap-1">
          <RefreshButton refreshing={refreshing} onRefresh={refresh} />
          <Picker
            label="Provider"
            variant="field"
            value={provider}
            options={PROVIDERS}
            onValueChange={setProvider}
          />
        </div>
      </div>

      {error !== null && (
        <div
          role="alert"
          className="flex min-h-11 items-center justify-between gap-3 rounded-card bg-danger/10 py-2 pr-2 pl-4 text-body text-danger"
        >
          {error}
          <Button variant="ghost" onClick={refresh}>
            Retry
          </Button>
        </div>
      )}

      <Skeleton
        data={loading ? null : report}
        sample={SAMPLE_USAGE_REPORT}
        loading={loading}
        id="settings-usage"
        label="Loading usage"
        error={error !== null && report === null ? <div /> : undefined}
      >
        {(shown) =>
          shown.totals.processedTokens === 0 ? (
            <NoUsage
              days={RANGE_DAYS[shown.range]}
              provider={provider}
              onShowAll={() => setProvider("all")}
              onWiden={() => setRange("90d")}
            />
          ) : (
            <UsageReportView
              report={shown}
              metric={metric}
              stale={switching}
              onSelectProvider={setProvider}
            />
          )
        }
      </Skeleton>
    </div>
  );
}

function RefreshButton({
  refreshing,
  onRefresh,
}: {
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  const [turns, setTurns] = useState(0);

  useEffect(() => {
    if (!refreshing) return;
    setTurns((count) => count + 1);
    const timer = window.setInterval(() => setTurns((count) => count + 1), SPIN_MS);
    return () => window.clearInterval(timer);
  }, [refreshing]);

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Refresh usage"
      aria-busy={refreshing}
      onClick={onRefresh}
      className="size-8"
    >
      <motion.span
        animate={{ rotate: turns * 360 }}
        transition={{ duration: SPIN_MS / 1000, ease: easeOut }}
        className="inline-flex"
      >
        <Icon icon={RefreshIcon} />
      </motion.span>
    </Button>
  );
}

function UsageReportView({
  report,
  metric,
  stale,
  onSelectProvider,
}: {
  readonly report: UsageReport;
  readonly metric: UsageMetric;
  readonly stale: boolean;
  readonly onSelectProvider: (provider: ProviderKind) => void;
}) {
  const only = report.provider === "all" ? null : report.provider;

  return (
    <div
      aria-busy={stale}
      className={cn(
        SETTINGS_STACK,
        "transition-opacity duration-150 motion-reduce:transition-none",
        stale && "opacity-60",
      )}
    >
      <section className="rounded-card bg-panel shadow-raised px-5 pt-5 pb-4">
        <UsageTotal report={report} metric={metric} />
        <div skullet-block="" className="mt-6">
          <UsageChart
            label={metric === "cost" ? "Cost over time" : "Tokens over time"}
            series={report.series}
            metric={metric}
            only={only}
          />
        </div>
      </section>

      {only === null && (
        <UsageProviders providers={report.providers} metric={metric} onSelect={onSelectProvider} />
      )}
      <UsageBreakdown
        models={report.models}
        series={report.series}
        granularity={report.granularity}
        metric={metric}
      />
      <UsageTokenTypes totals={report.totals} />

      {report.indexing && (
        <p role="status" className="text-label text-fg-muted">
          Still reading older history. Totals may go up.
        </p>
      )}
    </div>
  );
}

function UsageTotal({
  report,
  metric,
}: {
  readonly report: UsageReport;
  readonly metric: UsageMetric;
}) {
  const { amountOf, format } = METRIC_VIEW[metric];
  const sessions = formatSessions(report.sessions);

  return (
    <div>
      <p className="font-display text-[2rem] leading-9 font-medium tracking-tight text-fg">
        {format(amountOf(report.totals))}
      </p>
      <p className="mt-1 text-body text-fg-muted">
        {metric === "cost" ? `Estimated cost of ${sessions}` : `Tokens across ${sessions}`}
      </p>
    </div>
  );
}

function NoUsage({
  days,
  provider,
  onShowAll,
  onWiden,
}: {
  readonly days: number;
  readonly provider: UsageProviderFilter;
  readonly onShowAll: () => void;
  readonly onWiden: () => void;
}) {
  const who = provider === "all" ? "" : `${PROVIDER_META[provider].label} `;

  return (
    <SettingsGroup>
      <div className="flex flex-col items-center gap-4 px-4 py-14">
        <p className="text-body text-fg-secondary">
          No {who}usage in the last {days === 1 ? "24 hours" : `${days} days`}
        </p>
        <div className="flex gap-2">
          {provider !== "all" && (
            <Button variant="secondary" onClick={onShowAll}>
              Show all providers
            </Button>
          )}
          {days < RANGE_DAYS["90d"] && (
            <Button variant="secondary" onClick={onWiden}>
              Show 90 days
            </Button>
          )}
        </div>
      </div>
    </SettingsGroup>
  );
}
