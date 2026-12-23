import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function ResultGroup({
  label,
  spaced,
  children,
}: {
  readonly label: string;
  readonly spaced: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div role="group" aria-label={label} className={spaced ? "mt-1.5" : undefined}>
      <div className="flex h-7 items-center px-2 text-meta font-medium text-fg-muted">{label}</div>
      {children}
    </div>
  );
}

interface ResultRowProps {
  readonly id: string;
  readonly active: boolean;
  readonly tall?: boolean;
  readonly onHover: () => void;
  readonly onChoose: () => void;
  readonly children: ReactNode;
}

export function ResultRow({ id, active, tall, onHover, onChoose, children }: ResultRowProps) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={() => !active && onHover()}
      onClick={onChoose}
      className={cn(
        "flex cursor-pointer items-center gap-2.5 rounded-row px-2.5 transition-colors duration-(--dur-hover)",
        tall ? "py-1.5" : "h-8",
        active && "bg-selected",
      )}
    >
      {children}
    </div>
  );
}
