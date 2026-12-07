import { Popover } from "@base-ui/react/popover";
import type {
  ModelSelection,
  ProviderKind,
  ProviderSnapshot,
  RuntimeMode,
} from "@scuttle/contracts";
import { useState } from "react";
import { ProviderMarkLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { PillChevron, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { useDisabledModels } from "@/lib/disabledModels.ts";
import { EFFORT_LABELS, RUNTIME_MODE_LABELS } from "@/lib/format.ts";
import { modelFavoriteKey } from "@/lib/modelFavorites.ts";
import { ALL_FILTER as ALL, displayModelName, upstreamOf } from "@/lib/modelGrouping.ts";
import { cn } from "@/lib/utils";
import { RUNTIME_MODE_ICONS } from "./ApprovalModeControl.tsx";
import { resolveEffort } from "./modelEntrySelection.ts";
import { ModelPickerPopup } from "./ModelPickerPopup.tsx";

interface ModelPickerProps {
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly selection: ModelSelection | null;
  readonly onChange: (next: ModelSelection) => void;
  readonly align?: "start" | "end";
  readonly side?: "top" | "bottom";
  readonly placeholder?: string;
  readonly variant?: "ghost" | "bare" | "field";
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly onRuntimeModeChange?: ((mode: RuntimeMode) => void) | undefined;
}

const hasMultipleOfKind = (
  providers: ReadonlyArray<ProviderSnapshot>,
  kind: ProviderKind,
): boolean => {
  let count = 0;
  for (const provider of providers) {
    if (provider.kind !== kind) continue;
    count += 1;
    if (count > 1) return true;
  }
  return false;
};

export function ModelPicker({
  providers,
  selection,
  onChange,
  align = "end",
  side = "top",
  placeholder = "Session default",
  variant = "ghost",
  runtimeMode,
  onRuntimeModeChange,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [harnessFilter, setHarnessFilter] = useState<string>(ALL);
  const [upstreamFilter, setUpstreamFilter] = useState<string>(ALL);
  const { isDisabled } = useDisabledModels();

  const currentKey = selection ? modelFavoriteKey(selection.providerId, selection.model) : "";
  const currentProvider = selection
    ? (providers.find((p) => p.id === selection.providerId) ?? null)
    : null;
  const currentModel =
    selection !== null &&
    currentProvider !== null &&
    currentProvider.enabled &&
    currentProvider.status === "ready" &&
    !isDisabled(currentKey)
      ? (currentProvider.models.find((m) => m.slug === selection.model) ?? null)
      : null;
  const triggerDisplayName = currentModel
    ? displayModelName(currentModel, upstreamOf(currentModel.slug))
    : selection?.model;
  const showTriggerAccount =
    selection !== null &&
    currentProvider !== null &&
    (hasMultipleOfKind(providers, selection.providerKind) ||
      selection.providerKind === "acp-registry");
  const activeEffort = currentModel ? resolveEffort(currentModel, selection?.effort) : undefined;
  const pill = variant !== "field";

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={pillTriggerClass(cn("max-w-full", pill && "gap-1.5"), variant)}>
        {selection ? (
          <>
            <ProviderMarkLogo
              kind={selection.providerKind}
              acpAgentId={currentProvider?.acpAgentId}
              {...(currentProvider?.name ? { name: currentProvider.name } : {})}
              className={cn(
                "shrink-0",
                variant === "field" ? "size-[0.9375rem]" : "size-[0.8125rem]",
              )}
            />
            <span
              className={cn(
                "truncate whitespace-nowrap",
                pill &&
                  "font-medium text-fg-secondary transition-colors duration-(--dur-hover) group-hover/pill:text-fg group-data-popup-open/pill:text-fg",
              )}
            >
              {triggerDisplayName}
            </span>
            {showTriggerAccount && currentProvider && (
              <span
                data-model-account=""
                className="max-w-28 shrink-0 truncate text-meta text-fg-muted"
              >
                · {currentProvider.name}
              </span>
            )}
            {activeEffort && (
              <span className="shrink-0 whitespace-nowrap text-fg-muted">
                {EFFORT_LABELS[activeEffort]}
              </span>
            )}
          </>
        ) : (
          <span className="truncate whitespace-nowrap text-fg-muted transition-colors duration-(--dur-hover) group-hover/pill:text-fg">
            {placeholder}
          </span>
        )}
        {runtimeMode === "full-access" ? (
          <span
            data-full-access=""
            className="flex shrink-0 items-center gap-0.5 whitespace-nowrap text-warning"
          >
            <Icon icon={RUNTIME_MODE_ICONS[runtimeMode]} className="size-[0.8125rem]" />
            <span className="sr-only">, approvals</span>
            {RUNTIME_MODE_LABELS[runtimeMode]}
          </span>
        ) : (
          runtimeMode !== undefined && (
            <span className="sr-only">, approvals {RUNTIME_MODE_LABELS[runtimeMode]}</span>
          )
        )}
        <PillChevron />
      </Popover.Trigger>

      {open && (
        <ModelPickerPopup
          providers={providers}
          selection={selection}
          currentKey={currentKey}
          harnessFilter={harnessFilter}
          upstreamFilter={upstreamFilter}
          onHarnessFilterChange={setHarnessFilter}
          onUpstreamFilterChange={setUpstreamFilter}
          onPick={(next) => {
            onChange(next);
            setOpen(false);
          }}
          onChangeEffort={onChange}
          align={align}
          side={side}
          runtimeMode={runtimeMode}
          onRuntimeModeChange={onRuntimeModeChange}
        />
      )}
    </Popover.Root>
  );
}
