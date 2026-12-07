import {
  Download as DownloadIcon,
  Refresh as RefreshIcon,
  Check as CheckIcon,
} from "@mynaui/icons-react";
import { createScuttleApiClient, describeApiError } from "@scuttle/client-runtime";
import type { AcpRegistryAgentSummary, ProviderSnapshot } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { useListWindow } from "@/components/shell/useListWindow.ts";
import { AcpAgentLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { remToPx } from "@/lib/uiScale.ts";
import { cn } from "@/lib/utils";
import { SearchField, SettingsGroupHeading } from "./primitives.tsx";
import { AcpRegistrySkeleton } from "./SettingsSkeletons.tsx";

const apiClient = createScuttleApiClient();
const ACP_CACHE_TTL_MS = 60_000;
const AGENT_ROW_HEIGHT_REM = 5.25;

interface IndexedAcpAgent {
  readonly agent: AcpRegistryAgentSummary;
  readonly searchText: string;
}

interface AcpRegistryCache {
  readonly agents: ReadonlyArray<AcpRegistryAgentSummary>;
  readonly indexed: ReadonlyArray<IndexedAcpAgent>;
  readonly installedCount: number;
  readonly fetchedAt: number;
}

let cachedAcpRegistry: AcpRegistryCache | null = null;

const indexAcpAgents = (
  agents: ReadonlyArray<AcpRegistryAgentSummary>,
  fetchedAt: number,
): AcpRegistryCache => {
  let installedCount = 0;
  const indexed = agents.map((agent) => {
    if (agent.installed) installedCount += 1;
    return {
      agent,
      searchText: `${agent.name}\0${agent.id}\0${agent.description}`.toLowerCase(),
    };
  });
  return { agents, indexed, installedCount, fetchedAt };
};

interface AcpRegistryBrowserProps {
  readonly onInstalled: (snapshot: ProviderSnapshot) => void | Promise<void>;
}

export function AcpRegistryBrowser({ onInstalled }: AcpRegistryBrowserProps) {
  const [registry, setRegistry] = useState<AcpRegistryCache | null>(() => cachedAcpRegistry);
  const [loading, setLoading] = useState(() => cachedAcpRegistry === null);
  const [refreshing, setRefreshing] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "installed">("all");
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);

  const loadRegistry = async (refresh = false, silent = false) => {
    if (refresh) setRefreshing(true);
    else if (!silent) setLoading(true);
    setError(null);
    try {
      const list = await apiClient.listAcpRegistry(refresh ? { refresh: true } : undefined);
      const next = indexAcpAgents(list, Date.now());
      cachedAcpRegistry = next;
      if (mountedRef.current) setRegistry(next);
    } catch (err) {
      if (mountedRef.current && (cachedAcpRegistry === null || !silent)) {
        setError(describeApiError(err, "Failed to load ACP registry."));
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    const isFresh =
      cachedAcpRegistry !== null && Date.now() - cachedAcpRegistry.fetchedAt < ACP_CACHE_TTL_MS;
    if (!isFresh) {
      void loadRegistry(false, cachedAcpRegistry !== null);
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const install = async (agent: AcpRegistryAgentSummary) => {
    if (installingId !== null) return;
    setInstallingId(agent.id);
    setError(null);
    try {
      const snapshot = await apiClient.installAcpAgent({ agentId: agent.id });
      await onInstalled(snapshot);
      await loadRegistry(false, true);
    } catch (err) {
      if (mountedRef.current) {
        setError(describeApiError(err, "Failed to install ACP agent."));
      }
    } finally {
      if (mountedRef.current) setInstallingId(null);
    }
  };

  const agents = registry?.agents ?? [];
  const indexed = registry?.indexed ?? [];
  const installedCount = registry?.installedCount ?? 0;
  const effectiveFilter = installedCount > 0 ? filterMode : "all";
  const normalized = query.trim().toLowerCase();
  const visible =
    effectiveFilter === "all" && normalized.length === 0
      ? indexed
      : indexed.filter(
          (entry) =>
            (effectiveFilter !== "installed" || entry.agent.installed) &&
            (normalized.length === 0 || entry.searchText.includes(normalized)),
        );

  const rowStride = remToPx(AGENT_ROW_HEIGHT_REM);
  const { startIndex, endIndex, paddingTop, paddingBottom } = useListWindow({
    count: visible.length,
    rowStride,
    scrollRef,
    listRef,
    overscan: 4,
    enabled: !loading && visible.length > 0,
  });
  const windowed = visible.slice(startIndex, endIndex);

  const resetScroll = () => {
    if (scrollRef.current !== null) scrollRef.current.scrollTop = 0;
  };

  const showSkeleton = loading && agents.length === 0;

  return (
    <section className="space-y-2">
      <SettingsGroupHeading
        title="ACP Registry"
        action={
          <Button
            variant="ghost"
            size="sm"
            disabled={refreshing || loading}
            onClick={() => void loadRegistry(true)}
          >
            <Icon icon={RefreshIcon} className={cn(refreshing && "animate-spin")} />
            Refresh registry
          </Button>
        }
      />

      <div className="overflow-hidden rounded-card bg-panel shadow-raised">
        <div className="space-y-2 border-b border-line px-3 py-2.5">
          <div className="flex items-center gap-2">
            <SearchField
              value={query}
              onChange={(next) => {
                setQuery(next);
                resetScroll();
              }}
              placeholder={
                agents.length > 0
                  ? `Search ${agents.length} ACP agents (e.g. Cursor, Devin, Goose…)`
                  : "Search ACP agents (e.g. Cursor, Devin, Goose…)"
              }
              className="flex-1"
            />
            {installedCount > 0 && (
              <div className="flex shrink-0 items-center gap-1">
                {(["all", "installed"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    tabIndex={0}
                    aria-pressed={effectiveFilter === mode}
                    onClick={() => {
                      setFilterMode(mode);
                      resetScroll();
                    }}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-meta outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
                      effectiveFilter === mode
                        ? "bg-fg/10 text-fg shadow-[inset_0_0_0_1px_var(--color-edge)]"
                        : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
                    )}
                  >
                    {mode === "all" ? "All" : `Installed (${installedCount})`}
                  </button>
                ))}
              </div>
            )}
            {agents.length > 0 && (
              <span className="shrink-0 px-1 font-mono text-meta text-fg-muted" aria-live="polite">
                {visible.length === agents.length
                  ? `${agents.length}`
                  : `${visible.length}/${agents.length}`}
              </span>
            )}
          </div>
          {error && (
            <p role="alert" className="px-1 text-label text-danger">
              {error}
            </p>
          )}
        </div>

        <div ref={scrollRef} className="max-h-[26rem] overflow-y-auto overscroll-contain">
          {showSkeleton ? (
            <Skeleton loading id="acp-registry" label="Loading ACP Registry">
              <AcpRegistrySkeleton />
            </Skeleton>
          ) : visible.length === 0 ? (
            <div className="px-4 py-5 text-label text-fg-muted">
              {agents.length === 0
                ? "No ACP Registry agents available."
                : `No registry agents match “${query.trim()}”.`}
            </div>
          ) : (
            <div ref={listRef} style={{ paddingTop, paddingBottom }}>
              {windowed.map(({ agent }) => {
                const busy = installingId === agent.id;
                return (
                  <div
                    key={agent.id}
                    className="flex h-[5.25rem] items-start justify-between gap-3 border-b border-line px-4 py-3 transition-colors duration-(--dur-hover) last:border-b-0 hover:bg-fg/[0.02]"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-chip bg-fg/[0.06] shadow-[inset_0_0_0_1px_var(--color-edge)]">
                        <AcpAgentLogo
                          agentId={agent.id}
                          name={agent.name}
                          hasRemoteIcon={agent.icon !== undefined}
                          className="size-[1.1875rem]"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 overflow-hidden">
                          <span className="truncate text-body font-medium text-fg">
                            {agent.name}
                          </span>
                          <span className="shrink-0 font-mono text-meta text-fg-muted">
                            v{agent.version}
                          </span>
                          {agent.distributions.map((dist) => (
                            <span
                              key={dist}
                              className="shrink-0 rounded-chip bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted"
                            >
                              {dist}
                            </span>
                          ))}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-label text-fg-muted">
                          {agent.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {agent.installed && (
                        <span className="inline-flex items-center gap-1 rounded-chip bg-success/15 px-2 py-1 text-meta font-medium text-success">
                          <Icon icon={CheckIcon} className="size-[0.8125rem]" />
                          Installed
                        </span>
                      )}
                      <Button
                        variant={agent.installed ? "ghost" : "secondary"}
                        size="sm"
                        morphWidth={false}
                        disabled={installingId !== null || agent.distributions.length === 0}
                        onClick={() => void install(agent)}
                      >
                        {busy ? (
                          <DotSpinner variant="working" label={`Installing ${agent.name}`} />
                        ) : (
                          <Icon icon={DownloadIcon} />
                        )}
                        {agent.installed ? "Add account" : "Install"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
