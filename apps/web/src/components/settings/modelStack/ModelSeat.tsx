import type { ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { providerTitle } from "@/components/home/modelEntrySelection.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { EFFORT_LABELS } from "@/lib/format.ts";
import { modelLabel } from "@/lib/modelName.ts";
import { cn } from "@/lib/utils.ts";

export function ModelSeat({
  seat,
  providers,
  className,
}: {
  readonly seat: ModelSelection;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly className?: string;
}) {
  const name = modelLabel(providers, seat.model);
  const provider = providers.find((item) => item.id === seat.providerId);

  return (
    <span
      title={provider === undefined ? undefined : providerTitle(name, provider, providers)}
      className={cn("inline-flex min-w-0 items-center gap-1.5", className)}
    >
      <BrandLogo brand={seat.providerKind} className="size-3.5 shrink-0" />
      <span className="truncate">{name}</span>
      {seat.effort !== undefined && (
        <span className="shrink-0 text-fg-muted">{EFFORT_LABELS[seat.effort]}</span>
      )}
    </span>
  );
}
