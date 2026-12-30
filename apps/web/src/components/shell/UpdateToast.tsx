import {
  Check as CheckIcon,
  DangerTriangle as DangerTriangleIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import { AnimatePresence } from "motion/react";
import { useEffect } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { ToastCard } from "@/components/ui/ToastCard.tsx";
import { installDesktopUpdate, useUpdateSnapshot } from "@/lib/appUpdate.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { dismissUpdateToast, useUpdateToast } from "@/lib/fleetUpdateStore.ts";
import type { FleetUpdateToast } from "@/lib/fleetUpdates.ts";
import { cn } from "@/lib/utils";

const SUCCESS_MS = 6000;
const ERROR_MS = 8000;

const TONE_ICON: Record<FleetUpdateToast["tone"], UiIcon> = {
  success: CheckIcon,
  restart: RefreshIcon,
  error: DangerTriangleIcon,
};

const TONE_COLOR: Record<FleetUpdateToast["tone"], string> = {
  success: "text-success",
  restart: "text-primary",
  error: "text-danger",
};

export function UpdateToast() {
  const toast = useUpdateToast();
  const desktopReady = useUpdateSnapshot().desktopState?.status === "ready";

  useEffect(() => {
    if (toast === null || toast.tone === "restart") return;
    const timer = setTimeout(dismissUpdateToast, toast.tone === "success" ? SUCCESS_MS : ERROR_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const restart = () => {
    dismissUpdateToast();
    if (getDesktopBridge() !== null && desktopReady) {
      void installDesktopUpdate().catch(() => undefined);
      return;
    }
    window.location.reload();
  };

  return (
    <AnimatePresence>
      {toast !== null && (
        <ToastCard
          key={toast.id}
          mark={
            <Icon icon={TONE_ICON[toast.tone]} className={cn("size-4", TONE_COLOR[toast.tone])} />
          }
          title={toast.title}
          detail={toast.detail}
          action={
            toast.tone === "restart" && (
              <Button variant="primary" size="sm" onClick={restart}>
                Restart
              </Button>
            )
          }
          dismissLabel="Dismiss update notification"
          onDismiss={dismissUpdateToast}
        />
      )}
    </AnimatePresence>
  );
}
