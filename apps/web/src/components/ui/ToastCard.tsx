import { X as XIcon } from "@mynaui/icons-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { spring } from "@/lib/motion";

interface ToastCardProps {
  readonly mark: ReactNode;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly action?: ReactNode;
  readonly dismissLabel: string;
  readonly onDismiss: () => void;
}

export function ToastCard({
  mark,
  title,
  detail,
  action,
  dismissLabel,
  onDismiss,
}: ToastCardProps) {
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 16, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: spring.gentle }}
      exit={{ opacity: 0, y: 8, transition: { duration: 0.15 } }}
      className="pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-card border border-line bg-menu py-2.5 pr-1.5 pl-3 shadow-menu"
    >
      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">{mark}</span>
      <div className="min-w-0 flex-1">
        <p className="text-label font-medium wrap-anywhere text-fg">{title}</p>
        {detail !== undefined && <p className="text-meta wrap-anywhere text-fg-muted">{detail}</p>}
      </div>
      {action}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={dismissLabel}
        tooltip={false}
        onClick={onDismiss}
      >
        <Icon icon={XIcon} className="size-3.5" />
      </Button>
    </motion.div>
  );
}
