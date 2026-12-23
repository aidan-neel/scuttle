import {
  Check as CheckIcon,
  Star as StarIcon,
  StarSolid as StarSolidIcon,
} from "@mynaui/icons-react";
import { contextWindowFor } from "@scuttle/contracts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { ModelEntry } from "@/lib/modelGrouping.ts";
import { cn } from "@/lib/utils";
import { formatTokens } from "./contextUsage.ts";

interface ModelPickerRowProps {
  readonly id: string;
  readonly entry: ModelEntry;
  readonly title: string | undefined;
  readonly active: boolean;
  readonly current: boolean;
  readonly favorited: boolean;
  /** Keeps the star in view at rest; an active row always shows it. */
  readonly starPinned: boolean;
  readonly onActivate: () => void;
  readonly onPick: () => void;
  readonly onToggleFavorite: () => void;
}

export function ModelPickerRow({
  id,
  entry,
  title,
  active,
  current,
  favorited,
  starPinned,
  onActivate,
  onPick,
  onToggleFavorite,
}: ModelPickerRowProps) {
  return (
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      title={title}
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={() => !active && onActivate()}
      onClick={onPick}
      className={cn(
        "flex h-8 cursor-pointer items-center rounded-chip px-2 text-label outline-none transition-colors duration-100 select-none",
        active && "bg-(--wash)",
        active || current ? "text-fg" : "text-fg-secondary",
      )}
    >
      <BrandLogo brand={entry.provider.kind} className="size-[0.9375rem] shrink-0" />
      <span data-model-name className="ml-2.5 min-w-0 truncate">
        {entry.displayName}
      </span>
      {current && <Icon icon={CheckIcon} className="ml-1.5 size-[0.9375rem] shrink-0 text-fg" />}
      <button
        type="button"
        tabIndex={-1}
        aria-pressed={favorited}
        aria-label={
          favorited
            ? `Remove ${entry.displayName} from favorites`
            : `Add ${entry.displayName} to favorites`
        }
        onClick={(event) => {
          event.stopPropagation();
          onToggleFavorite();
        }}
        className={cn(
          "-mr-1 ml-auto flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-chip text-fg-muted outline-none transition-[color,opacity] duration-100 hover:text-fg",
          !active && !starPinned && "pointer-events-none opacity-0",
        )}
      >
        <Icon icon={favorited ? StarSolidIcon : StarIcon} className="size-3.5" />
      </button>
      <span className="ml-2 min-w-8 shrink-0 text-right text-meta text-fg-faint tabular-nums">
        {formatTokens(contextWindowFor(entry.model.slug))}
      </span>
    </div>
  );
}
