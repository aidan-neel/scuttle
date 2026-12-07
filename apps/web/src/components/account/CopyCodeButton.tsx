import { Check as CheckIcon, Copy as CopyIcon, X as XIcon } from "@mynaui/icons-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { crossfade } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";

type CopyState = "idle" | "copied" | "failed";

const FEEDBACK_MS = 1600;

const LOOK = {
  idle: { icon: CopyIcon, label: "Copy", tone: "text-fg-muted" },
  copied: { icon: CheckIcon, label: "Copied", tone: "text-success" },
  failed: { icon: XIcon, label: "Copy failed", tone: "text-danger" },
} as const;

export function CopyCodeButton({ code }: { readonly code: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const look = LOOK[state];

  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setState("copied");
    } catch {
      setState("failed");
    }
  };

  return (
    <button
      type="button"
      aria-label="Copy code"
      onClick={() => void copy()}
      className={cn(
        "-mr-1.5 flex h-6 cursor-pointer items-center gap-1 rounded-chip px-1.5 text-meta outline-none transition-[color,background-color,box-shadow] duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus active:scale-[0.96]",
        look.tone,
      )}
    >
      <span className="relative grid size-3.5 place-items-center">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={state}
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={crossfade}
            className="grid place-items-center"
          >
            <Icon icon={look.icon} className="size-3.5" />
          </motion.span>
        </AnimatePresence>
      </span>
      <span aria-hidden>{look.label}</span>
      <span role="status" className="sr-only">
        {state === "idle" ? "" : look.label}
      </span>
    </button>
  );
}
