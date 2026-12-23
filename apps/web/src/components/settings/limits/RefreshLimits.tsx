import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { loadUsageLimits, type UsageLimitsState, useUsageLimits } from "@/lib/usageLimits.ts";

export function RefreshLimits() {
  return (
    <RefreshLimitsView state={useUsageLimits()} onRefresh={() => void loadUsageLimits(true)} />
  );
}

export function RefreshLimitsView({
  state,
  onRefresh,
}: {
  readonly state: UsageLimitsState;
  readonly onRefresh: () => void;
}) {
  const checking =
    state.kind === "loading" || (state.kind === "ready" && state.refresh.kind === "refreshing");

  return (
    <div className="flex min-w-0 items-center gap-2">
      <p aria-live="polite" className="min-w-0 truncate text-label text-fg-muted">
        {checking ? "Checking providers…" : ""}
      </p>
      <Button
        tabIndex={0}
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
  );
}
