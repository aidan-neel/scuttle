import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import { Skeleton } from "skullet/react";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { loadUsageLimits, type UsageLimitsState, useUsageLimits } from "@/lib/usageLimits.ts";
import { ProviderLimitsList } from "./limits/ProviderLimits.tsx";
import { SAMPLE_LIMITS_NOW_MS, SAMPLE_PROVIDER_LIMITS } from "./limits/sampleLimits.ts";
import { SETTINGS_STACK, SettingsGroup } from "./primitives.tsx";

export function LimitsSection() {
  const limits = useUsageLimits();
  const nowMs = useLiveNow(limits.kind === "ready");

  return <LimitsView state={limits} nowMs={nowMs} onRefresh={() => void loadUsageLimits(true)} />;
}

export function LimitsView({
  state,
  nowMs,
  onRefresh,
}: {
  readonly state: UsageLimitsState;
  readonly nowMs: number;
  readonly onRefresh: () => void;
}) {
  const checking =
    state.kind === "loading" || (state.kind === "ready" && state.refresh.kind === "refreshing");

  return (
    <div className={SETTINGS_STACK}>
      <div className="flex min-h-7 items-center justify-between gap-3">
        <p aria-live="polite" className="min-w-0 truncate text-label text-fg-muted">
          {checking ? "Checking providers…" : ""}
        </p>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Refresh plan limits"
          aria-busy={checking}
          onClick={onRefresh}
        >
          <Icon icon={RefreshIcon} />
          Refresh
        </Button>
      </div>
      <LimitsBody state={state} nowMs={nowMs} onRetry={onRefresh} />
    </div>
  );
}

function LimitsBody({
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
          <div className={SETTINGS_STACK}>
            <ProviderLimitsList providers={SAMPLE_PROVIDER_LIMITS} nowMs={SAMPLE_LIMITS_NOW_MS} />
          </div>
        </Skeleton>
      );
    case "error":
      return <LimitsNotice message={state.message} onRetry={onRetry} />;
    case "ready":
      return (
        <>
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
        </>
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
      className="flex items-center justify-between gap-3 rounded-card bg-danger/10 px-4 py-3 text-label text-danger shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-danger)_25%,transparent)]"
    >
      <span className="min-w-0">{message}</span>
      <Button variant="ghost" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

function NoProviders() {
  return (
    <SettingsGroup>
      <div className="flex flex-col items-start gap-2 px-4 py-6">
        <p className="text-body font-medium text-fg">No providers to check</p>
        <p className="text-label text-fg-muted">
          Add a provider such as Claude Code, Codex, or Antigravity to see how much of its plan is
          left and when it resets.
        </p>
        <Link
          tabIndex={0}
          to="/settings/$section"
          params={{ section: "providers" }}
          className={buttonClass("secondary", "sm", "mt-1")}
        >
          Open Providers
        </Link>
      </div>
    </SettingsGroup>
  );
}
