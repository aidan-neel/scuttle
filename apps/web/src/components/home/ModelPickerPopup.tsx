import { Popover } from "@base-ui/react/popover";
import { Search as SearchIcon } from "@mynaui/icons-react";
import type { EffortLevel, ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { useComposerReturnFocus } from "@/lib/composerFocus.ts";
import { useDisabledModels } from "@/lib/disabledModels.ts";
import { useFavoriteModels } from "@/lib/modelFavorites.ts";
import {
  ALL_FILTER as ALL,
  buildModelEntries,
  buildPickerView,
  type ModelEntry,
  type UpstreamGroup,
} from "@/lib/modelGrouping.ts";
import { useHeightReveal } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import {
  effortFor,
  providerTitle,
  selectionForEntry,
  steppedEffort,
} from "./modelEntrySelection.ts";
import {
  CollapsibleUpstream,
  EffortBar,
  ModelGroupLabel,
  ProviderTabs,
  UpstreamChips,
} from "./ModelPickerParts.tsx";
import { ModelPickerRow } from "./ModelPickerRow.tsx";
import { type ActiveRow, activeRowIndex, type PickerRow, pickerRows } from "./modelPickerRows.ts";

const centerActiveRow = (listbox: HTMLDivElement | null) => {
  listbox?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "center" });
};

/** A fixed height, so filtering the list never moves the edge on the trigger or the effort bar. */
const POPUP_BOX_CLASS = "h-[28rem] max-h-(--available-height) w-[19.5rem]";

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
}: ModelPickerPopupProps) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const keyboardRowIdRef = useRef<string | null>(null);
  const finalFocus = useComposerReturnFocus(popupRef);
  const [query, setQuery] = useState("");
  const [toggledGroups, setToggledGroups] = useState<ReadonlySet<string>>(new Set());
  const [activeRow, setActiveRow] = useState<ActiveRow | null>(null);
  const { favorites, isFavorite, toggle } = useFavoriteModels();
  const { isDisabled } = useDisabledModels();
  const reveal = useHeightReveal();

  const enabledProviders = providers.filter(
    (p) => p.enabled && p.status === "ready" && p.models.length > 0,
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

  const resetActiveRow = () => {
    keyboardRowIdRef.current = null;
    setActiveRow(null);
  };

  const resetFilterState = () => {
    resetActiveRow();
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

  const detailEffort = detailEntry ? effortFor(detailEntry, selection?.effort) : undefined;
  const effortControl =
    detailEntry !== null && detailEffort !== undefined && detailEntry.model.efforts.length > 0
      ? { entry: detailEntry, efforts: detailEntry.model.efforts, value: detailEffort }
      : null;

  const changeEffort = (entry: ModelEntry, effort: EffortLevel) => {
    onChangeEffort(selectionForEntry(entry, effort));
  };

  const stepEffort = (step: 1 | -1) => {
    if (effortControl === null) return;
    const next = steppedEffort(effortControl.efforts, effortControl.value, step);
    if (next !== undefined) changeEffort(effortControl.entry, next);
  };

  const revealKeyboardRow = () => {
    if (keyboardRowIdRef.current === null) return;
    document.getElementById(keyboardRowIdRef.current)?.scrollIntoView({ block: "nearest" });
  };

  const moveActive = (step: number) => {
    const index = (activeIndex + step + rows.length) % rows.length;
    const row = rows[index];
    if (row === undefined) return;
    activate(row);
    keyboardRowIdRef.current = optionId(index);
    revealKeyboardRow();
  };

  /** Left and Right belong to the caret as soon as there is text to move through. */
  const stepsEffort = (event: KeyboardEvent<HTMLInputElement>) =>
    query === "" &&
    (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
    !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey);

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length > 0) moveActive(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const row = rows[activeIndex];
      if (row !== undefined) pickEntry(row.entry);
    } else if (stepsEffort(event)) {
      event.preventDefault();
      stepEffort(event.key === "ArrowRight" ? 1 : -1);
    }
  };

  const renderRow = (zone: "favorite" | "list", entry: ModelEntry) => {
    const key = `${zone}|${entry.key}`;
    const index = rowIndex.get(key) ?? -1;
    const favorited = isFavorite(entry.key);
    const upstreamTitle =
      zone === "favorite" && entry.upstream !== null
        ? `${entry.displayName} · ${entry.upstream.label}`
        : undefined;
    return (
      <ModelPickerRow
        key={key}
        id={optionId(index)}
        entry={entry}
        title={providerTitle(entry.displayName, entry.provider, providers) ?? upstreamTitle}
        active={index === activeIndex}
        current={entry.key === currentKey}
        favorited={favorited}
        starPinned={favorited && zone === "list"}
        onActivate={() => {
          keyboardRowIdRef.current = null;
          activate({ key, entry });
        }}
        onPick={() => pickEntry(entry)}
        onToggleFavorite={() => toggle(entry.key)}
      />
    );
  };

  const renderGroup = (group: UpstreamGroup) => (
    <CollapsibleUpstream
      key={group.key}
      group={group}
      open={isGroupOpen(group)}
      onToggle={() => toggleGroup(group.key)}
    >
      {group.entries.map((entry) => renderRow("list", entry))}
    </CollapsibleUpstream>
  );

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
          className={cn(POPUP_SURFACE_CLASS, POPUP_BOX_CLASS, "flex flex-col overflow-hidden")}
        >
          <div className="shrink-0 border-b border-line">
            <label className="flex h-10 cursor-text items-center gap-2.5 px-3.5">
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
                className="min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-faint"
              />
            </label>
            {enabledProviders.length > 1 && (
              <ProviderTabs
                items={chips.harness}
                active={focusedProvider ? focusedProvider.id : ALL}
                onSelect={(key) => {
                  onHarnessFilterChange(key);
                  onUpstreamFilterChange(ALL);
                  resetFilterState();
                }}
              />
            )}
            <AnimatePresence initial={false}>
              {focusedUpstreams.length > 1 && (
                <motion.div {...reveal} className="overflow-hidden">
                  <UpstreamChips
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
          </div>

          {/* The pointer crosses other rows on its way to the effort bar; leaving the list hands
              the bar back to the current model instead of whichever row it crossed last. */}
          <div
            onMouseLeave={resetActiveRow}
            className="scrollbar-none scroll-fade-y min-h-0 flex-1 scroll-pt-1.5 scroll-pb-5 overflow-x-hidden overflow-y-auto overscroll-contain p-1.5 pb-5"
          >
            <div
              key={`${normalizedQuery}|${harnessFilter}|${activeUpstream}`}
              ref={centerActiveRow}
              id={listboxId}
              role="listbox"
              aria-label="Models"
              className="space-y-2"
            >
              {favoriteEntries.length > 0 && (
                <div role="group" aria-label="Favorites">
                  <ModelGroupLabel>Favorites</ModelGroupLabel>
                  {favoriteEntries.map((entry) => renderRow("favorite", entry))}
                </div>
              )}
              {sections.map((section) => (
                <div key={section.provider.id} role="group" aria-label={section.provider.name}>
                  {(!focusedProvider || favoriteEntries.length > 0) && (
                    <ModelGroupLabel>{section.provider.name}</ModelGroupLabel>
                  )}
                  {section.kind === "flat" ? (
                    section.entries.map((entry) => renderRow("list", entry))
                  ) : (
                    <>
                      {section.loose.map((entry) => renderRow("list", entry))}
                      {section.groups.map(renderGroup)}
                    </>
                  )}
                </div>
              ))}
            </div>
            {sections.length === 0 && favoriteEntries.length === 0 && (
              <div className="px-2 py-7 text-center text-label text-fg-muted">
                No matching models
              </div>
            )}
          </div>

          <AnimatePresence initial={false}>
            {effortControl !== null && (
              // The opening bar shortens the list and can cover the row the arrow keys just reached.
              <motion.div
                {...reveal}
                onAnimationComplete={revealKeyboardRow}
                className="shrink-0 overflow-hidden"
              >
                <EffortBar
                  efforts={effortControl.efforts}
                  value={effortControl.value}
                  onChange={(effort) => changeEffort(effortControl.entry, effort)}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}
