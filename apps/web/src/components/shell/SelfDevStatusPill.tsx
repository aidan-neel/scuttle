import { useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { restartSelfDevBackend, revertSelfDev, useSelfDevState } from "@/lib/selfDevRuntime.ts";
import { selfDevIndicatorLabel, shouldShowSelfDevIndicator } from "@/lib/selfDevRuntimeLogic.ts";
import { cn } from "@/lib/utils";

export function SelfDevStatusPill() {
  const navigate = useNavigate();
  const { status, busyAction } = useSelfDevState();
  if (!shouldShowSelfDevIndicator(status) || status === null) return null;

  const label = selfDevIndicatorLabel(status);
  const spinning = status.state === "building" || status.state === "verifying";
  const failed = status.state === "failed" || status.state === "rolled-back";
  let dotClass = "bg-warning";
  if (failed) {
    dotClass = "bg-danger";
  } else if (status.activeBuild !== null) {
    dotClass = "bg-success";
  }
  const busy = busyAction !== null;
  const showRestart = status.pendingServerBuild !== null && status.canLiveRestartServer;
  const showRestore = status.activeBuild !== null || status.pendingServerBuild !== null;

  const restartBackend = async () => {
    await restartSelfDevBackend();
  };

  const restoreInstalled = async () => {
    const hadServerOverride =
      status.activeBuild?.layers.includes("server") === true || status.pendingServerBuild !== null;
    const reverted = await revertSelfDev();
    if (!reverted) return;
    if (hadServerOverride && getDesktopBridge()?.restartBackend !== undefined) {
      await restartSelfDevBackend();
    }
  };

  const openDetails = () => {
    void navigate({ to: "/settings/$section", params: { section: "developer" } });
  };

  return (
    <div
      role="status"
      className="pointer-events-auto absolute bottom-3 left-3 z-30 flex max-w-[min(30rem,calc(100%-1.5rem))] items-center gap-1.5 rounded-full border border-line bg-menu py-1 pr-1 pl-2.5 shadow-menu"
    >
      {spinning ? (
        <DotSpinner variant="working" label={label} className="size-3.5 shrink-0 text-fg-muted" />
      ) : (
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dotClass)} />
      )}
      <span className="min-w-0 flex-1 truncate pl-0.5 text-label text-fg-secondary">{label}</span>
      {showRestore && (
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void restoreInstalled()}>
          {busyAction === "revert" ? "Restoring…" : "Restore"}
        </Button>
      )}
      {showRestart ? (
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void restartBackend()}>
          {busyAction === "restart" ? "Restarting…" : "Restart"}
        </Button>
      ) : (
        <Button variant="ghost" size="sm" onClick={openDetails}>
          Details
        </Button>
      )}
    </div>
  );
}
