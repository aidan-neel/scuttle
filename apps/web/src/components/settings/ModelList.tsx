import { StarSolid as StarSolidIcon, Star as StarIcon } from "@mynaui/icons-react";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { useListWindow } from "@/components/shell/useListWindow.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { useDisabledModels } from "@/lib/disabledModels.ts";
import { modelFavoriteKey, useFavoriteModels } from "@/lib/modelFavorites.ts";
import { remToPx } from "@/lib/uiScale.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  ALL_UPSTREAMS,
  filterIndexedModels,
  type IndexedCatalogModel,
  indexModelCatalog,
  type UpstreamGroup,
  upstreamLabel,
} from "./modelCatalog.ts";
import { SearchField } from "./primitives.tsx";

const SINGLE_LINE_ROW_REM = 2.5;
const TWO_LINE_ROW_REM = 3.5;
const SEARCH_THRESHOLD = 8;

function UpstreamPill({
  label,
  count,
  active,
  onSelect,
}: {
  readonly label: string;
  readonly count: number;
  readonly active: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      aria-pressed={active}
      onClick={onSelect}
      className={cn(
        "relative inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-label outline-none transition-colors duration-(--dur-hover) ease-hover active:scale-[0.98] focus-visible:shadow-focus",
        active
          ? "bg-fg/10 text-fg not-focus-visible:shadow-[inset_0_0_0_1px_var(--color-edge)]"
          : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
      )}
    >
      <span className="relative z-10 inline-flex items-center gap-1.5">
        {label}
        <span className={cn("font-mono text-meta", active ? "text-fg-muted" : "text-fg-faint")}>
          {count}
        </span>
      </span>
    </button>
  );
}

function UpstreamPills({
  groups,
  total,
  active,
  onSelect,
}: {
  readonly groups: ReadonlyArray<UpstreamGroup>;
  readonly total: number;
  readonly active: string;
  readonly onSelect: (id: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Filter by upstream provider"
      className="scrollbar-none relative -mx-1 flex gap-1 overflow-x-auto py-0.5 pr-8 pl-1 [mask-image:linear-gradient(to_right,black_calc(100%-32px),transparent)]"
    >
      <UpstreamPill
        label="All"
        count={total}
        active={active === ALL_UPSTREAMS}
        onSelect={() => onSelect(ALL_UPSTREAMS)}
      />
      {groups.map((group) => (
        <UpstreamPill
          key={group.id}
          label={group.label}
          count={group.count}
          active={active === group.id}
          onSelect={() => onSelect(group.id)}
        />
      ))}
    </div>
  );
}

function ModelRow({
  entry,
  showUpstream,
  enabled,
  canMakeDefault,
  starred,
  isDefault,
  onToggleEnabled,
  onToggleFavorite,
  onMakeDefault,
}: {
  readonly entry: IndexedCatalogModel;
  readonly showUpstream: boolean;
  readonly enabled: boolean;
  readonly canMakeDefault: boolean;
  readonly starred: boolean;
  readonly isDefault: boolean;
  readonly onToggleEnabled: (enabled: boolean) => void;
  readonly onToggleFavorite: () => void;
  readonly onMakeDefault: () => void;
}) {
  const { model, displayName, upstreamLabel: upstreamName } = entry;

  return (
    <div
      className={cn(
        "group flex items-center gap-2.5 px-4",
        showUpstream ? "h-14" : "h-10",
        !enabled && "opacity-50",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-h-6 items-center gap-2">
          <span className="truncate text-body text-fg" title={model.slug}>
            {displayName}
          </span>
          {isDefault && enabled && (
            <span className="shrink-0 rounded-chip bg-fg/7 px-1.5 py-0.5 text-meta text-fg-secondary">
              Default
            </span>
          )}
        </div>
        {showUpstream && <div className="truncate text-meta text-fg-muted">{upstreamName}</div>}
      </div>
      {canMakeDefault && !isDefault && (
        <Button
          variant="ghost"
          size="sm"
          morphWidth={false}
          onClick={onMakeDefault}
          className="cursor-pointer opacity-0 transition-opacity duration-(--dur-hover) group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        >
          Make default
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={!enabled}
        aria-pressed={starred}
        aria-label={starred ? `Remove ${displayName} from favorites` : `Favorite ${displayName}`}
        onClick={onToggleFavorite}
        className={cn(
          starred
            ? "text-fg"
            : "text-fg-faint opacity-0 transition-opacity duration-(--dur-hover) group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
        )}
      >
        <Icon icon={starred ? StarSolidIcon : StarIcon} />
      </Button>
      <Switch
        checked={enabled}
        aria-label={enabled ? `Disable ${displayName}` : `Enable ${displayName}`}
        onCheckedChange={onToggleEnabled}
      />
    </div>
  );
}

export function ModelList({ provider }: { readonly provider: ProviderSnapshot }) {
  const defaultModelSelection = useWorkspaceSelector((s) => s.defaultModelSelection);
  const { setDefaultModelSelection, reconcileDefaultModelSelection } = useWorkspaceActions();
  const { isFavorite, toggle } = useFavoriteModels();
  const { isDisabled, setDisabled, setManyDisabled } = useDisabledModels();
  const [query, setQuery] = useState("");
  const [upstream, setUpstream] = useState<string>(ALL_UPSTREAMS);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const catalog = indexModelCatalog(provider.id, provider.models);
  const { groups } = catalog;
  const activeUpstream = groups.some((group) => group.id === upstream) ? upstream : ALL_UPSTREAMS;
  const visible = filterIndexedModels(catalog.entries, { query, upstream: activeUpstream });
  const showUpstream = groups.length > 0 && activeUpstream === ALL_UPSTREAMS;

  let enabledVisibleCount = 0;
  for (let i = 0; i < visible.length; i += 1) {
    if (!isDisabled(visible[i]!.key)) enabledVisibleCount += 1;
  }

  const allVisibleDisabled = visible.length > 0 && enabledVisibleCount === 0;
  const providerReady = provider.enabled && provider.status === "ready";
  const currentDefaultKey = modelFavoriteKey(
    defaultModelSelection.providerId,
    defaultModelSelection.model,
  );

  const rowStride = remToPx(showUpstream ? TWO_LINE_ROW_REM : SINGLE_LINE_ROW_REM);
  const { startIndex, endIndex, paddingTop, paddingBottom } = useListWindow({
    count: visible.length,
    rowStride,
    scrollRef,
    listRef,
    overscan: 6,
    enabled: visible.length > 0,
  });
  const windowed = visible.slice(startIndex, endIndex);

  const resetScroll = () => {
    if (scrollRef.current !== null) scrollRef.current.scrollTop = 0;
  };

  if (provider.models.length === 0) {
    return (
      <section className="mt-5">
        <h3 className="flex h-8 items-center px-4 text-body font-medium text-fg">Models</h3>
        <p className="px-4 py-1.5 text-body text-fg-muted">
          {provider.status === "ready"
            ? `${provider.name} did not report any models.`
            : `Models appear once ${provider.name} is ready.`}
        </p>
      </section>
    );
  }

  return (
    <section className="mt-5">
      <div className="flex h-8 items-center gap-2 pr-2.5 pl-4">
        <h3 className="text-body font-medium text-fg">Models</h3>
        <span className="mr-auto text-label text-fg-muted tabular-nums" aria-live="polite">
          {enabledVisibleCount === visible.length
            ? `${visible.length}`
            : `${enabledVisibleCount} of ${visible.length} on`}
        </span>
        {visible.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const disableAll = !allVisibleDisabled;
              const keys = visible.map((entry) => entry.key);
              setManyDisabled(keys, disableAll);
              if (disableAll && keys.includes(currentDefaultKey)) {
                reconcileDefaultModelSelection();
              }
            }}
          >
            {allVisibleDisabled ? "Enable all" : "Disable all"}
          </Button>
        )}
      </div>
      <div className="space-y-2 px-4 pt-1 pb-1 empty:hidden">
        {provider.models.length > SEARCH_THRESHOLD && (
          <SearchField
            value={query}
            onChange={(next) => {
              setQuery(next);
              resetScroll();
            }}
            placeholder={`Search ${provider.models.length} models`}
          />
        )}
        {groups.length > 0 && (
          <UpstreamPills
            groups={groups}
            total={provider.models.length}
            active={activeUpstream}
            onSelect={(next) => {
              setUpstream(next);
              resetScroll();
            }}
          />
        )}
      </div>
      <div
        ref={scrollRef}
        className="scrollbar-none max-h-[27.5rem] overflow-y-auto overscroll-contain"
      >
        {visible.length === 0 ? (
          <div className="px-4 py-5 text-label text-fg-muted">
            No models match “{query.trim()}”
            {activeUpstream === ALL_UPSTREAMS ? "" : ` in ${upstreamLabel(activeUpstream)}`}.
          </div>
        ) : (
          <div ref={listRef} style={{ paddingTop, paddingBottom }}>
            {windowed.map((entry) => {
              const { model, key } = entry;
              const enabled = !isDisabled(key);
              const isDefault = key === currentDefaultKey;
              const effort = model.defaultEffort ?? model.efforts[0];
              return (
                <ModelRow
                  key={model.slug}
                  entry={entry}
                  showUpstream={showUpstream}
                  enabled={enabled}
                  canMakeDefault={enabled && providerReady}
                  starred={isFavorite(key)}
                  isDefault={isDefault}
                  onToggleEnabled={(nextEnabled) => {
                    setDisabled(key, !nextEnabled);
                    if (!nextEnabled && isDefault) {
                      reconcileDefaultModelSelection();
                    }
                  }}
                  onToggleFavorite={() => toggle(key)}
                  onMakeDefault={() =>
                    setDefaultModelSelection({
                      providerId: provider.id,
                      providerKind: provider.kind,
                      model: model.slug,
                      ...(effort !== undefined ? { effort } : {}),
                    })
                  }
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
