import type { ProviderKind } from "@scuttle/contracts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { cn } from "@/lib/utils";
import { NeedsYouDiamond } from "./NeedsYouDiamond.tsx";
import { WorkingDots } from "./WorkingDots.tsx";

export interface RowSignals {
  readonly needsYou?: number;
  readonly working?: boolean;
  readonly brand?: ProviderKind | undefined;
  readonly count?: number | undefined;
}

export type RowTrailingSlot =
  | { readonly kind: "needs-you"; readonly count: number }
  | { readonly kind: "working" }
  | { readonly kind: "brand"; readonly brand: ProviderKind }
  | { readonly kind: "count"; readonly count: number }
  | { readonly kind: "none" };

export const resolveRowTrailing = (signals: RowSignals): RowTrailingSlot => {
  if (signals.needsYou !== undefined && signals.needsYou > 0) {
    return { kind: "needs-you", count: signals.needsYou };
  }
  if (signals.working === true) return { kind: "working" };
  if (signals.brand !== undefined) return { kind: "brand", brand: signals.brand };
  if (signals.count !== undefined) return { kind: "count", count: signals.count };
  return { kind: "none" };
};

export function NeedsYouBadge({
  count,
  className,
}: {
  readonly count: number;
  readonly className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[1.125rem] shrink-0 items-center gap-[0.1875rem] rounded-full bg-attention-wash pr-1.5 pl-[0.3125rem] text-micro font-bold text-attention tabular-nums",
        className,
      )}
    >
      <NeedsYouDiamond size={8} />
      {count}
      <span className="sr-only"> need you</span>
    </span>
  );
}

export function RowTrailing({ slot }: { readonly slot: RowTrailingSlot }) {
  switch (slot.kind) {
    case "needs-you":
      return <NeedsYouBadge count={slot.count} />;
    case "working":
      return <WorkingDots label="Working" />;
    case "brand":
      return <BrandLogo brand={slot.brand} className="size-[0.8125rem]" />;
    case "count":
      return <span className="shrink-0 text-meta text-fg-faint tabular-nums">{slot.count}</span>;
    case "none":
      return null;
  }
}
