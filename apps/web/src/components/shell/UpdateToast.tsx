import {
  Check as CheckIcon,
  DangerTriangle as DangerTriangleIcon,
  Refresh as RefreshIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { installDesktopUpdate, useUpdateSnapshot } from "@/lib/appUpdate.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { dismissUpdateToast, useUpdateToast } from "@/lib/fleetUpdateStore.ts";
import type { FleetUpdateToast } from "@/lib/fleetUpdates.ts";
import { spring } from "@/lib/motion";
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
    <div role="status" className="pointer-events-none fixed right-4 bottom-4 z-50">
      <AnimatePresence>
        {toast !== null && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: spring.gentle }}
            exit={{ opacity: 0, y: 8, transition: { duration: 0.15 } }}
            className="pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-card border border-line bg-menu py-2.5 pr-1.5 pl-3 shadow-menu"
          >
            <Icon
              icon={TONE_ICON[toast.tone]}
              className={cn("mt-0.5 size-4 shrink-0", TONE_COLOR[toast.tone])}
            />
            <div className="min-w-0 flex-1">
              <p className="text-label font-medium text-fg">{toast.title}</p>
              {toast.detail !== undefined && (
                <p className="text-meta wrap-anywhere text-fg-muted">{toast.detail}</p>
              )}
            </div>
            {toast.tone === "restart" && (
              <Button variant="primary" size="sm" onClick={restart}>
                Restart
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Dismiss update notification"
              tooltip={false}
              onClick={() => dismissUpdateToast()}
            >
              <Icon icon={XIcon} className="size-3.5" />
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
