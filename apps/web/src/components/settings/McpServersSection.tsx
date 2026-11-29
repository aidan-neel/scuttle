import {
  Plus as PlusIcon,
  CheckCircle as CheckCircleIcon,
  TrashTwo as TrashTwoIcon,
  Edit as EditIcon,
  Servers as ServersIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ExternalMcpServer, TestExternalMcpServerResult } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { getPlatformApi, usePlatformEvents } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { EditMcpServerDialog } from "./EditMcpServerDialog.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { upsertById } from "./schedulesModel.ts";
import { McpServersSkeleton } from "./SettingsSkeletons.tsx";

let cachedMcpServers: ReadonlyArray<ExternalMcpServer> | null = null;

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly servers: ReadonlyArray<ExternalMcpServer> };

const summaryLine = (server: ExternalMcpServer): string =>
  server.transport === "http"
    ? (server.url ?? "")
    : [server.command ?? "", ...server.args].filter(Boolean).join(" ");

function McpServerRow({
  server,
  projectName,
  onEdit,
  onDelete,
  onToggle,
}: {
  readonly server: ExternalMcpServer;
  readonly projectName: string | null;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
  readonly onToggle: (enabled: boolean) => Promise<void>;
}) {
  const [testing, setTesting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [testResult, setTestResult] = useState<TestExternalMcpServerResult | null>(null);

  const runTest = async () => {
    setTesting(true);
    try {
      const result = await (await getPlatformApi()).testMcpServer(server.id);
      setTestResult(result);
    } catch (cause) {
      setTestResult({
        ok: false,
        toolCount: 0,
        tools: [],
        latencyMs: 0,
        error: describeApiError(cause, "Connection test failed."),
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-1.5 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                server.enabled ? "bg-success" : "bg-fg-faint",
              )}
            />
            <span className="font-mono text-body font-medium text-fg">{server.name}</span>
            <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 font-mono text-[0.6875rem] uppercase text-fg-muted">
              {server.transport}
            </span>
            <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
              {projectName ?? "Global"}
            </span>
          </div>
          <p className="mt-0.5 truncate font-mono text-meta text-fg-muted">{summaryLine(server)}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button variant="secondary" size="sm" disabled={testing} onClick={() => void runTest()}>
            {testing ? <DotSpinner variant="working" label="Testing" /> : "Test"}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Edit ${server.name}`}
            onClick={onEdit}
          >
            <Icon icon={EditIcon} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Delete ${server.name}`}
            className="hover:text-danger"
            onClick={onDelete}
          >
            <Icon icon={TrashTwoIcon} />
          </Button>
          <Switch
            checked={server.enabled}
            disabled={toggling}
            aria-label={`Enable ${server.name}`}
            onCheckedChange={(checked) => {
              setToggling(true);
              void onToggle(checked).finally(() => setToggling(false));
            }}
          />
        </div>
      </div>

      {testResult !== null && (
        <div
          className={cn(
            "flex items-center gap-1.5 rounded-chip px-2 py-1 text-meta",
            testResult.ok ? "bg-success/10 text-success" : "bg-danger/10 text-danger",
          )}
        >
          {testResult.ok ? (
            <>
              <Icon icon={CheckCircleIcon} className="size-[0.9375rem] shrink-0" />
              <span className="truncate">
                Connected
                {testResult.serverName ? ` to ${testResult.serverName}` : ""} ·{" "}
                {testResult.toolCount} {testResult.toolCount === 1 ? "tool" : "tools"} ·{" "}
                {testResult.latencyMs}ms
              </span>
            </>
          ) : (
            <span className="break-words">{testResult.error ?? "Connection failed."}</span>
          )}
        </div>
      )}
    </div>
  );
}

export function McpServersSection() {
  const projects = useWorkspaceSelector((s) => s.projects);
  const [state, setState] = useState<LoadState>(() =>
    cachedMcpServers !== null ? { kind: "ready", servers: cachedMcpServers } : { kind: "loading" },
  );
  const [reloadKey, setReloadKey] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ExternalMcpServer | null>(null);
  const [deleting, setDeleting] = useState<ExternalMcpServer | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getPlatformApi()
      .then((api) => api.listMcpServers())
      .then((servers) => {
        cachedMcpServers = servers;
        if (!cancelled) setState({ kind: "ready", servers });
      })
      .catch((cause: unknown) => {
        if (!cancelled && cachedMcpServers === null) {
          setState({
            kind: "error",
            message: describeApiError(cause, "Could not load external MCP servers."),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  usePlatformEvents((event) => {
    if (event.kind === "mcpServer.upserted") {
      setState((prev) => {
        if (prev.kind !== "ready") return prev;
        const servers = upsertById(prev.servers, event.server);
        cachedMcpServers = servers;
        return { kind: "ready", servers };
      });
    } else if (event.kind === "mcpServer.deleted") {
      setState((prev) => {
        if (prev.kind !== "ready") return prev;
        const servers = prev.servers.filter((s) => s.id !== event.serverId);
        cachedMcpServers = servers;
        return { kind: "ready", servers };
      });
    }
  });

  const projectNames = new Map(projects.map((p) => [p.id, p.name] as const));

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const openEdit = (server: ExternalMcpServer) => {
    setEditing(server);
    setDialogOpen(true);
  };

  return (
    <>
      <SettingsGroup title="Built-in">
        <SettingsRow
          title="scuttle"
          description="Memory, issues, preview, canvas, PR watch, schedules"
          control={
            <span className="rounded-chip bg-primary/12 px-2 py-0.5 text-meta font-medium text-primary">
              Built-in
            </span>
          }
        />
      </SettingsGroup>

      <SettingsGroup
        title="External MCP servers"
        action={
          <Button variant="ghost" size="sm" onClick={openCreate}>
            <Icon icon={PlusIcon} />
            Add server
          </Button>
        }
      >
        {state.kind === "error" ? (
          <div className="flex items-center justify-between gap-3 px-4 py-4">
            <span className="text-label text-danger">{state.message}</span>
            <Button variant="secondary" size="sm" onClick={() => setReloadKey((k) => k + 1)}>
              Retry
            </Button>
          </div>
        ) : (
          <Skeleton
            loading={state.kind === "loading"}
            id="settings-mcp-servers"
            label="Loading MCP servers"
          >
            {state.kind === "loading" ? (
              <McpServersSkeleton />
            ) : state.servers.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
                <span className="grid size-9 place-items-center rounded-card bg-fg/6 text-fg-muted">
                  <Icon icon={ServersIcon} className="size-[1.0625rem]" />
                </span>
                <p className="text-label font-medium text-fg">No external MCP servers</p>
                <Button variant="secondary" size="md" className="mt-1" onClick={openCreate}>
                  <Icon icon={PlusIcon} />
                  Add server
                </Button>
              </div>
            ) : (
              <div className="divide-y divide-line">
                {state.servers.map((server) => (
                  <McpServerRow
                    key={server.id}
                    server={server}
                    projectName={
                      server.projectId ? (projectNames.get(server.projectId) ?? "Project") : null
                    }
                    onEdit={() => openEdit(server)}
                    onDelete={() => setDeleting(server)}
                    onToggle={async (enabled) => {
                      setState((prev) => {
                        if (prev.kind !== "ready") return prev;
                        const optimistic = upsertById(prev.servers, { ...server, enabled });
                        cachedMcpServers = optimistic;
                        return { kind: "ready", servers: optimistic };
                      });
                      try {
                        const updated = await (
                          await getPlatformApi()
                        ).updateMcpServer(server.id, { enabled });
                        setState((prev) => {
                          if (prev.kind !== "ready") return prev;
                          const servers = upsertById(prev.servers, updated);
                          cachedMcpServers = servers;
                          return { kind: "ready", servers };
                        });
                      } catch {
                        setState((prev) => {
                          if (prev.kind !== "ready") return prev;
                          const reverted = upsertById(prev.servers, server);
                          cachedMcpServers = reverted;
                          return { kind: "ready", servers: reverted };
                        });
                      }
                    }}
                  />
                ))}
              </div>
            )}
          </Skeleton>
        )}
      </SettingsGroup>

      <EditMcpServerDialog
        open={dialogOpen}
        server={editing}
        onOpenChange={setDialogOpen}
        onSaved={() => setReloadKey((k) => k + 1)}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={deleting ? `Remove ${deleting.name}?` : "Remove server?"}
        description="Agents will no longer receive this MCP server on new turns."
        confirmLabel="Remove"
        onConfirm={async () => {
          if (!deleting) return;
          await (await getPlatformApi()).deleteMcpServer(deleting.id);
          setDeleting(null);
        }}
      />
    </>
  );
}
