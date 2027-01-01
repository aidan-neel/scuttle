import { Book as BookIcon } from "@mynaui/icons-react";
import type { ModelInstructionsList } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { type InstructionDocumentId, type InstructionDrafts, MODEL_PROFILES } from "./documents.ts";

interface InstructionsNavProps {
  readonly selected: InstructionDocumentId;
  readonly profiles: ModelInstructionsList;
  readonly drafts: InstructionDrafts;
  readonly onSelect: (id: InstructionDocumentId) => void;
}

export function InstructionsNav({ selected, profiles, drafts, onSelect }: InstructionsNavProps) {
  const enabledProviders = new Set(
    profiles.filter((profile) => profile.enabled).map((profile) => profile.provider),
  );

  return (
    <nav
      aria-label="Instructions"
      className="scrollbar-none shrink-0 px-2 max-md:flex max-md:gap-0.5 max-md:overflow-x-auto max-md:pt-1 md:w-52 md:overflow-y-auto md:pt-2 md:pb-6 lg:w-64"
    >
      <NavItem
        label="Standards"
        mark={<Icon icon={BookIcon} className="size-4 shrink-0 text-fg-muted" />}
        selected={selected === "standards"}
        edited={drafts.standards !== undefined}
        onSelect={() => onSelect("standards")}
      />

      <h2 className="px-2.5 pt-5 pb-1 text-meta font-medium text-fg-muted max-md:sr-only">
        Models
      </h2>
      <div className="flex gap-0.5 md:flex-col">
        {MODEL_PROFILES.map(({ provider, name, family }) => (
          <NavItem
            key={provider}
            label={name}
            detail={family}
            mark={<BrandLogo brand={provider} className="size-4" />}
            selected={selected === provider}
            edited={drafts[provider] !== undefined}
            state={enabledProviders.has(provider) ? "On" : "Off"}
            onSelect={() => onSelect(provider)}
          />
        ))}
      </div>
    </nav>
  );
}

function NavItem({
  label,
  detail = null,
  mark,
  selected,
  edited,
  state,
  onSelect,
}: {
  readonly label: string;
  readonly detail?: string | null;
  readonly mark: ReactNode;
  readonly selected: boolean;
  readonly edited: boolean;
  readonly state?: "On" | "Off";
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className={cn(
        "flex h-8 cursor-pointer max-md:shrink-0 md:w-full items-center gap-2.5 rounded-control px-2.5 text-left text-label outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
        selected ? "bg-selected text-fg" : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
      )}
    >
      {mark}
      <span className="truncate">{label}</span>
      {detail !== null && <span className="hidden truncate text-fg-faint lg:inline">{detail}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {edited && (
          <span className="size-[0.3125rem] rounded-full bg-input">
            <span className="sr-only">Unsaved changes</span>
          </span>
        )}
        {state !== undefined && (
          <span className={cn("text-meta", state === "On" ? "text-fg" : "text-fg-faint")}>
            {state}
          </span>
        )}
      </span>
    </button>
  );
}
