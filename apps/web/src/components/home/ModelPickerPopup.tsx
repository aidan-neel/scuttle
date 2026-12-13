import { Popover } from "@base-ui/react/popover";
import {
  ChevronRight as ChevronRightIcon,
  Search as SearchIcon,
  Check as CheckIcon,
} from "@mynaui/icons-react";
import type {
  EffortLevel,
  ModelSelection,
  ProviderKind,
  ProviderSnapshot,
  ProviderStatusKind,
  RuntimeMode,
} from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { ProviderMarkLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useDisabledModels } from "@/lib/disabledModels.ts";
import { useFavoriteModels } from "@/lib/modelFavorites.ts";
import {
  ALL_FILTER as ALL,
  buildModelEntries,
  buildPickerView,
  type ModelEntry,
  type UpstreamGroup,
} from "@/lib/modelGrouping.ts";
import { heightReveal, spring } from "@/lib/motion.ts";
import { useComposerReturnFocus } from "@/lib/composerFocus.ts";
import { cn } from "@/lib/utils";
import { ApprovalModeControl } from "./ApprovalModeControl.tsx";
import { ModelDetailCard } from "./ModelDetailCard.tsx";
import { effortFor, providerTitle, selectionForEntry } from "./modelEntrySelection.ts";
import { FilterChips, MorphingModelList } from "./ModelPickerParts.tsx";
import { type ActiveRow, activeRowIndex, type PickerRow, pickerRows } from "./modelPickerRows.ts";

const STATUS_LABEL: Record<ProviderStatusKind, string> = {
  ready: "Ready",
  unauthenticated: "Sign in",
  unavailable: "Unavailable",
  probing: "Checking",
  disabled: "Disabled",
};

const revealActiveRow = (listbox: HTMLDivElement | null) => {
  listbox?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
};

interface ModelPickerPopupProps {
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly selection: ModelSelection | null;
  readonly currentKey: string;
  readonly harnessFilter: string;
  readonly upstreamFilter: string;
  readonly onHarnessFilterChange: (next: string) => void;
  readonly onUpstreamFilterChange: (next: string) => void;
  readonly onPick: (next: ModelSelection) => void;
  readonly onChangeEffort: (next: ModelSelection) => void;
  readonly align: "start" | "end";
  readonly side: "top" | "bottom";
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly onRuntimeModeChange?: ((mode: RuntimeMode) => void) | undefined;
}

export function ModelPickerPopup({
  providers,
  selection,
  currentKey,
  harnessFilter,
  upstreamFilter,
  onHarnessFilterChange,
  onUpstreamFilterChange,
  onPick,
  onChangeEffort,
  align,
  side,
  runtimeMode,
  onRuntimeModeChange,
}: ModelPickerPopupProps) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const finalFocus = useComposerReturnFocus(popupRef);
  const [query, setQuery] = useState("");
  const [toggledGroups, setToggledGroups] = useState<ReadonlySet<string>>(new Set());
  const [activeRow, setActiveRow] = useState<ActiveRow | null>(null);
  const { favorites, isFavorite, toggle } = useFavoriteModels();
  const { isDisabled } = useDisabledModels();

  const enabledProviders = providers.filter(
    (p) => p.enabled && p.status === "ready" && p.models.length > 0,
  );
  const multiAccountKinds = new Set<ProviderKind>(
    providers
      .filter((p, idx) => providers.findIndex((o) => o.kind === p.kind) !== idx)
      .map((p) => p.kind),
  );
  const allEntries = buildModelEntries(enabledProviders).filter((entry) => !isDisabled(entry.key));
  const currentEntry = selection ? (allEntries.find((e) => e.key === currentKey) ?? null) : null;
  const normalizedQuery = query.trim().toLowerCase();

  const { focusedProvider, focusedUpstreams, activeUpstream, favoriteEntries, sections, chips } =
    buildPickerView({
      providers: enabledProviders,
      entries: allEntries,
      favorites,
      harnessFilter,
      upstreamFilter,
      normalizedQuery,
    });

  const resetFilterState = () => {
    setActiveRow(null);
    setToggledGroups(new Set());
  };

  const groupOpenByDefault = (group: UpstreamGroup) =>
    normalizedQuery.length > 0 ||
    activeUpstream !== ALL ||
    group.entries.some((e) => e.key === currentKey);

  const isGroupOpen = (group: UpstreamGroup) =>
    groupOpenByDefault(group) !== toggledGroups.has(group.key);

  const toggleGroup = (key: string) =>
    setToggledGroups((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const baseId = useId();
  const listboxId = `${baseId}-models`;
  const optionId = (index: number) => `${baseId}-model-${index}`;
  const rows = pickerRows({ favoriteEntries, sections, isGroupOpen });
  const rowIndex = new Map(rows.map((row, index) => [row.key, index] as const));
  const activeIndex = activeRowIndex(rows, activeRow, currentKey, normalizedQuery.length > 0);
  const detailEntry = rows[activeIndex]?.entry ?? currentEntry ?? allEntries[0] ?? null;

  const activate = (row: PickerRow) => setActiveRow({ key: row.key, entryKey: row.entry.key });

  const pickEntry = (entry: ModelEntry) => {
    onPick(selectionForEntry(entry, effortFor(entry, selection?.effort)));
  };

  const changeEffort = (entry: ModelEntry, effort: EffortLevel) => {
    onChangeEffort(selectionForEntry(entry, effort));
  };

  const moveActive = (step: number) => {
    const index = (activeIndex + step + rows.length) % rows.length;
    const row = rows[index];
    if (row === undefined) return;
    activate(row);
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length > 0) moveActive(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const row = rows[activeIndex];
      if (row !== undefined) pickEntry(row.entry);
    }
  };

  const detailEffort = detailEntry ? effortFor(detailEntry, selection?.effort) : undefined;

  const renderRow = (zone: "favorite" | "list", entry: ModelEntry, showUpstream: boolean) => {
    const key = `${zone}|${entry.key}`;
    const index = rowIndex.get(key) ?? -1;
    const active = index === activeIndex;
    return (
      <div
        key={key}
        id={optionId(index)}
        role="option"
        aria-selected={active}
        title={providerTitle(entry.displayName, entry.provider, providers)}
        onMouseDown={(event) => event.preventDefault()}
        onMouseMove={() => !active && activate({ key, entry })}
        onClick={() => pickEntry(entry)}
        className={cn(
          "flex h-7 w-full cursor-pointer items-center gap-2 rounded-chip px-2 text-label transition-colors duration-100 select-none",
          active ? "bg-fg/[0.08] text-fg" : "text-fg-secondary",
        )}
      >
        <ProviderMarkLogo
          kind={entry.provider.kind}
          acpAgentId={entry.provider.acpAgentId}
          name={entry.provider.name}
          className="size-[0.9375rem] shrink-0"
        />
        <span className="min-w-0 flex-1 truncate">{entry.displayName}</span>
        {showUpstream && entry.upstream && (
          <span className="shrink-0 text-meta text-fg-faint">{entry.upstream.label}</span>
        )}
        {entry.key === currentKey && (
          <Icon icon={CheckIcon} className="size-[0.9375rem] shrink-0 text-fg" />
        )}
      </div>
    );
  };

  const renderGroup = (group: UpstreamGroup) => {
    const groupOpen = isGroupOpen(group);
    return (
      <div key={group.key} role="group" aria-label={group.upstream.label}>
        <button
          type="button"
          tabIndex={0}
          aria-expanded={groupOpen}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => toggleGroup(group.key)}
          className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-chip px-2 text-left text-meta font-medium text-fg-muted outline-none transition-colors duration-100 hover:bg-(--wash) hover:text-fg-secondary focus-visible:shadow-focus"
        >
          <Icon
            icon={ChevronRightIcon}
            className={`size-[0.8125rem] shrink-0 transition-transform duration-150 ease-out ${groupOpen ? "rotate-90" : ""}`}
          />
          <span className="min-w-0 flex-1 truncate">{group.upstream.label}</span>
          <span className="shrink-0 font-mono text-[0.6875rem] text-fg-faint">
            {group.entries.length}
          </span>
        </button>
        <AnimatePresence initial={false}>
          {groupOpen && (
            <motion.div {...heightReveal} className="overflow-hidden pl-2">
              {group.entries.map((entry) => renderRow("list", entry, false))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  return (
    <Popover.Portal>
      <Popover.Positioner
        side={side}
        align={align}
        sideOffset={8}
        positionMethod="fixed"
        collisionBoundary={typeof document === "undefined" ? undefined : document.documentElement}
        disableAnchorTracking
        className="z-50 outline-none"
      >
        <Popover.Popup
          ref={popupRef}
          initialFocus={searchInputRef}
          finalFocus={finalFocus}
          className="pointer-events-none outline-none"
        >
          <motion.div
            initial={{ opacity: 0, y: side === "bottom" ? -6 : 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={spring.snappy}
            className={cn(
              "pointer-events-none flex gap-2",
              side === "bottom" ? "items-start" : "items-end",
              align === "end" && "flex-row-reverse",
            )}
          >
            <div className="pointer-events-auto w-[19.25rem] overflow-hidden rounded-card bg-menu shadow-menu">
              <div className="flex items-center gap-1.5 border-b border-edge px-2.5 py-2">
                <Icon icon={SearchIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
                <input
                  ref={searchInputRef}
                  type="text"
                  role="combobox"
                  aria-label="Search models"
                  aria-expanded
                  aria-controls={listboxId}
                  aria-autocomplete="list"
                  aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    resetFilterState();
                  }}
                  onKeyDown={onSearchKeyDown}
                  placeholder="Search models"
                  className="min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-muted"
                />
              </div>
              {enabledProviders.length > 1 && (
                <div className="border-b border-edge">
                  <FilterChips
                    items={chips.harness}
                    active={focusedProvider ? focusedProvider.id : ALL}
                    onSelect={(key) => {
                      onHarnessFilterChange(key);
                      onUpstreamFilterChange(ALL);
                      resetFilterState();
                    }}
                  />
                </div>
              )}
              <AnimatePresence initial={false}>
                {focusedUpstreams.length > 1 && (
                  <motion.div {...heightReveal} className="overflow-hidden border-b border-edge">
                    <FilterChips
                      items={chips.upstream}
                      active={activeUpstream}
                      onSelect={(key) => {
                        onUpstreamFilterChange(key);
                        resetFilterState();
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
              <MorphingModelList>
                <div
                  key={`${normalizedQuery}|${harnessFilter}|${activeUpstream}`}
                  ref={revealActiveRow}
                  id={listboxId}
                  role="listbox"
                  aria-label="Models"
                >
                  {favoriteEntries.length > 0 && (
                    <div role="group" aria-label="Favorites" className="mb-1.5">
                      <div className="px-2 pt-1 pb-1 text-meta font-medium text-fg-muted">
                        Favorites
                      </div>
                      {favoriteEntries.map((entry) => renderRow("favorite", entry, true))}
                    </div>
                  )}
                  {sections.map((section, idx) => (
                    <div
                      key={section.provider.id}
                      role="group"
                      aria-label={section.provider.name}
                      className={idx > 0 ? "mt-1.5 border-t border-edge pt-1.5" : ""}
                    >
                      {(!focusedProvider ||
                        section.provider.status !== "ready" ||
                        multiAccountKinds.has(section.provider.kind)) && (
                        <div className="flex items-center justify-between gap-2 px-2 py-1 text-meta font-medium text-fg-muted">
                          <span className="truncate">{section.provider.name}</span>
                          {section.provider.status !== "ready" && (
                            <span className="text-[0.6875rem] font-normal text-warning">
                              {STATUS_LABEL[section.provider.status]}
                            </span>
                          )}
                        </div>
                      )}
                      {section.kind === "flat" ? (
                        section.entries.map((entry) => renderRow("list", entry, false))
                      ) : (
                        <>
                          {section.loose.map((entry) => renderRow("list", entry, false))}
                          {section.groups.map(renderGroup)}
                        </>
                      )}
                    </div>
                  ))}
                </div>
                {sections.length === 0 && favoriteEntries.length === 0 && (
                  <div className="px-2 py-5 text-center text-label text-fg-muted">
                    No matching models.
                  </div>
                )}
              </MorphingModelList>
              {runtimeMode !== undefined && onRuntimeModeChange !== undefined && (
                <ApprovalModeControl mode={runtimeMode} onChange={onRuntimeModeChange} />
              )}
            </div>
            {detailEntry && (
              <ModelDetailCard
                entry={detailEntry}
                effort={detailEffort}
                favorited={isFavorite(detailEntry.key)}
                onEffortChange={(effort) => changeEffort(detailEntry, effort)}
                onToggleFavorite={() => toggle(detailEntry.key)}
              />
            )}
          </motion.div>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}
