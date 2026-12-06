import {
  Download as DownloadIcon,
  Refresh as RefreshIcon,
  Check as CheckIcon,
} from "@mynaui/icons-react";
import { createScuttleApiClient, describeApiError } from "@scuttle/client-runtime";
import type { AcpRegistryAgentSummary, ProviderSnapshot } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { AcpAgentLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { SearchField, SettingsGroupHeading } from "./primitives.tsx";
import { AcpRegistrySkeleton } from "./SettingsSkeletons.tsx";

const apiClient = createScuttleApiClient();
let cachedAcpAgents: ReadonlyArray<AcpRegistryAgentSummary> | null = null;

interface AcpRegistryBrowserProps {
  readonly onInstalled: (snapshot: ProviderSnapshot) => void | Promise<void>;
}

export function AcpRegistryBrowser({ onInstalled }: AcpRegistryBrowserProps) {
  const [agents, setAgents] = useState<ReadonlyArray<AcpRegistryAgentSummary>>(
    () => cachedAcpAgents ?? [],
  );
  const [loading, setLoading] = useState(() => cachedAcpAgents === null);
  const [refreshing, setRefreshing] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "installed">("all");
  const [error, setError] = useState<string | null>(null);

  const loadRegistry = async (refresh = false, silent = false) => {
    if (refresh) setRefreshing(true);
    else if (!silent) setLoading(true);
    setError(null);
    try {
      const list = await apiClient.listAcpRegistry(refresh ? { refresh: true } : undefined);
      cachedAcpAgents = list;
      setAgents(list);
    } catch (err) {
      if (cachedAcpAgents === null || !silent) {
        setError(describeApiError(err, "Failed to load ACP registry."));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadRegistry(false, cachedAcpAgents !== null);
  }, []);

  const install = async (agent: AcpRegistryAgentSummary) => {
    if (installingId !== null) return;
    setInstallingId(agent.id);
    setError(null);
    try {
      const snapshot = await apiClient.installAcpAgent({ agentId: agent.id });
      await onInstalled(snapshot);
      await loadRegistry(false);
    } catch (err) {
      setError(describeApiError(err, "Failed to install ACP agent."));
    } finally {
      setInstallingId(null);
    }
  };

  const installedCount = agents.filter((agent) => agent.installed).length;
  const effectiveFilter = installedCount > 0 ? filterMode : "all";
  const normalized = query.trim().toLowerCase();
  const visible = agents.filter((agent) => {
    if (effectiveFilter === "installed" && !agent.installed) return false;
    return (
      normalized.length === 0 ||
      agent.name.toLowerCase().includes(normalized) ||
      agent.id.toLowerCase().includes(normalized) ||
      agent.description.toLowerCase().includes(normalized)
    );
  });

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
              onChange={setQuery}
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
                    onClick={() => setFilterMode(mode)}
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

        <div className="max-h-[26rem] overflow-y-auto overscroll-contain">
          <Skeleton
            loading={loading && agents.length === 0}
            id="acp-registry"
            label="Loading ACP Registry"
          >
            {loading && agents.length === 0 ? (
              <AcpRegistrySkeleton />
            ) : visible.length === 0 ? (
              <div className="px-4 py-5 text-label text-fg-muted">
                {agents.length === 0
                  ? "No ACP Registry agents available."
                  : `No registry agents match “${query.trim()}”.`}
              </div>
            ) : (
              <div className="divide-y divide-line">
                {visible.map((agent) => {
                  const busy = installingId === agent.id;
                  return (
                    <div
                      key={agent.id}
                      className="flex items-start justify-between gap-3 px-4 py-3 transition-colors duration-(--dur-hover) hover:bg-fg/[0.02]"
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
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-body font-medium text-fg">
                              {agent.name}
                            </span>
                            <span className="font-mono text-meta text-fg-muted">
                              v{agent.version}
                            </span>
                            {agent.distributions.map((dist) => (
                              <span
                                key={dist}
                                className="rounded-chip bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted"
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
          </Skeleton>
        </div>
      </div>
    </section>
  );
}
