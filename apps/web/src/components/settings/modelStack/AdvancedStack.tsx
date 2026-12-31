import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type {
  ModelTierConfig,
  ModelTierScope,
  ProviderSnapshot,
  ScopedModelTierConfigs,
} from "@scuttle/contracts";
import { useId, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { MorphHeight } from "@/components/ui/MorphHeight.tsx";
import { cn } from "@/lib/utils.ts";
import { SETTINGS_STACK } from "../primitives.tsx";
import { StackMatrix } from "./StackMatrix.tsx";

export interface StackEditorProps {
  readonly tiers: ScopedModelTierConfigs;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly onSave: (scope: ModelTierScope, config: ModelTierConfig) => Promise<void>;
}

export function AdvancedStack(props: StackEditorProps) {
  const [open, setOpen] = useState(false);
  const contentId = useId();

  return (
    <section>
      <button
        type="button"
        tabIndex={0}
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen(!open)}
        className="group -ml-2 flex h-8 cursor-pointer items-center gap-1.5 rounded-control px-2 text-body font-medium text-fg outline-none focus-visible:shadow-focus"
      >
        Advanced
        <Icon
          icon={ChevronRightIcon}
          className={cn(
            "size-3.5 text-fg-muted transition-[rotate,color] duration-150 ease-out group-hover:text-fg",
            open && "rotate-90",
          )}
        />
      </button>
      <MorphHeight>
        <div id={contentId}>
          {open && (
            <div className={cn(SETTINGS_STACK, "pt-3")}>
              <StackMatrix {...props} />
            </div>
          )}
        </div>
      </MorphHeight>
    </section>
  );
}
