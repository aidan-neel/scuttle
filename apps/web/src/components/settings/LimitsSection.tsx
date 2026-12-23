import { ChartPie as ChartPieIcon } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import { Skeleton } from "skullet/react";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { loadUsageLimits, type UsageLimitsState, useUsageLimits } from "@/lib/usageLimits.ts";
import { ProviderLimitsList } from "./limits/ProviderLimits.tsx";
import { SAMPLE_LIMITS_NOW_MS, SAMPLE_PROVIDER_LIMITS } from "./limits/sampleLimits.ts";
import { SettingsEmpty, SettingsGroup } from "./primitives.tsx";

export function LimitsSection() {
  const limits = useUsageLimits();
  const nowMs = useLiveNow(limits.kind === "ready");

  return <LimitsView state={limits} nowMs={nowMs} onRetry={() => void loadUsageLimits(true)} />;
}

export function LimitsView({
  state,
  nowMs,
  onRetry,
}: {
  readonly state: UsageLimitsState;
  readonly nowMs: number;
  readonly onRetry: () => void;
}) {
  switch (state.kind) {
    case "loading":
      return (
        <Skeleton loading id="settings-limits" label="Loading plan limits">
          <ProviderLimitsList providers={SAMPLE_PROVIDER_LIMITS} nowMs={SAMPLE_LIMITS_NOW_MS} />
        </Skeleton>
      );
    case "error":
      return <LimitsNotice message={state.message} onRetry={onRetry} />;
    case "ready":
      return (
        <div className="flex flex-col gap-3">
          {state.refresh.kind === "failed" && (
            <LimitsNotice
              message={`Refresh failed, showing the last report: ${state.refresh.message}`}
              onRetry={onRetry}
            />
          )}
          {state.report.providers.length === 0 ? (
            <NoProviders />
          ) : (
            <ProviderLimitsList providers={state.report.providers} nowMs={nowMs} />
          )}
        </div>
      );
  }
}

function LimitsNotice({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex min-h-11 items-center justify-between gap-3 rounded-card bg-danger/10 py-2 pr-2 pl-4 text-body text-danger"
    >
      <span className="min-w-0 text-pretty">{message}</span>
      <Button tabIndex={0} variant="ghost" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

function NoProviders() {
  return (
    <SettingsGroup>
      <SettingsEmpty
        icon={ChartPieIcon}
        title="No providers to check"
        description="Add a provider to see how much of its plan is left."
        action={
          <Link
            tabIndex={0}
            to="/settings/$section"
            params={{ section: "providers" }}
            className={buttonClass("secondary", "md")}
          >
            Open Providers
          </Link>
        }
      />
    </SettingsGroup>
  );
}
