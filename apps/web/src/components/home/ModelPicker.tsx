import { Popover } from "@base-ui/react/popover";
import { closedMenu, reduceMenu } from "@scuttle/client-runtime";
import type { ModelSelection, ProviderSnapshot, RuntimeMode } from "@scuttle/contracts";
import { useEffect, useReducer, useState } from "react";
import { ProviderMarkLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyBoundary } from "@/components/ui/LazyMount.tsx";
import { PillChevron, pillTriggerClass } from "@/components/ui/Picker.tsx";
import { preloadableLazy } from "@/components/ui/preloadableLazy.ts";
import { useDisabledModels } from "@/lib/disabledModels.ts";
import { EFFORT_LABELS, RUNTIME_MODE_LABELS } from "@/lib/format.ts";
import { modelFavoriteKey } from "@/lib/modelFavorites.ts";
import { ALL_FILTER as ALL, displayModelName, upstreamOf } from "@/lib/modelGrouping.ts";
import { cn } from "@/lib/utils";
import { RUNTIME_MODE_ICONS } from "./ApprovalModeControl.tsx";
import { providerTitle, resolveEffort } from "./modelEntrySelection.ts";

const LazyModelPickerPopup = preloadableLazy(() =>
  import("./ModelPickerPopup.tsx").then((m) => m.ModelPickerPopup),
);

const warmPopup = () => void LazyModelPickerPopup.preload();

interface ModelPickerProps {
  readonly label?: string;
  readonly showEffort?: boolean;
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

export function ModelPicker({
  providers,
  selection,
  onChange,
  align = "end",
  side = "top",
  placeholder = "Session default",
  variant = "ghost",
  label,
  showEffort = true,
  runtimeMode,
  onRuntimeModeChange,
}: ModelPickerProps) {
  const [menu, dispatchMenu] = useReducer(reduceMenu, closedMenu);
  const open = menu.kind === "open";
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
  const triggerTitle =
    triggerDisplayName !== undefined && currentProvider !== null
      ? providerTitle(triggerDisplayName, currentProvider, providers)
      : undefined;
  const activeEffort = currentModel ? resolveEffort(currentModel, selection?.effort) : undefined;
  const pill = variant !== "field";

  useEffect(() => {
    warmPopup();
  }, []);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => dispatchMenu({ kind: "openChange", open: next })}
    >
      <Popover.Trigger
        aria-label={label ? label + ", " + (triggerDisplayName ?? placeholder) : undefined}
        title={triggerTitle}
        onPointerEnter={warmPopup}
        onPointerDown={warmPopup}
        onFocus={warmPopup}
        className={pillTriggerClass(cn("max-w-full", pill && "gap-1.5"), variant)}
      >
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
            {showEffort && activeEffort && (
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
        <LazyBoundary active onDismiss={() => dispatchMenu({ kind: "dismiss" })}>
          <LazyModelPickerPopup
            providers={providers}
            selection={selection}
            currentKey={currentKey}
            harnessFilter={harnessFilter}
            upstreamFilter={upstreamFilter}
            onHarnessFilterChange={setHarnessFilter}
            onUpstreamFilterChange={setUpstreamFilter}
            onPick={(next) => {
              onChange(next);
              dispatchMenu({ kind: "select" });
            }}
            onChangeEffort={onChange}
            align={align}
            side={side}
            runtimeMode={runtimeMode}
            onRuntimeModeChange={onRuntimeModeChange}
          />
        </LazyBoundary>
      )}
    </Popover.Root>
  );
}
