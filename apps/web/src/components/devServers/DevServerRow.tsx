import {
  ArrowLeftRight as TunnelIcon,
  ExternalLink as ExternalLinkIcon,
  FileText as LogsIcon,
  Refresh as RefreshIcon,
  StopSolid as StopIcon,
} from "@mynaui/icons-react";
import type { DevServerSnapshot } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { getDevServerApi } from "./devServerClient.ts";
import { DevServerLogView } from "./DevServerLogView.tsx";
import { isLive } from "./devServerState.ts";
import { dispatchDevServerEvent } from "./devServerStore.ts";
import {
  CopyAction,
  RowAction,
  ServiceLink,
  ServiceRow,
  type ServiceStatus,
} from "./ServiceRow.tsx";
import { usePendingAction } from "./usePendingAction.ts";

const STATUS: Record<DevServerSnapshot["status"], ServiceStatus> = {
  starting: { tone: "pending", label: "Starting" },
  running: { tone: "live", label: "Running" },
  crashed: { tone: "failed", label: "Crashed" },
  stopped: { tone: "idle", label: "Stopped" },
};

const statusText = (server: Exclude<DevServerSnapshot, { readonly status: "running" }>) => {
  switch (server.status) {
    case "starting":
      return server.port === null ? "Starting…" : `Starting on port ${server.port}…`;
    case "stopped":
      return server.exitCode === null ? "Stopped" : `Exited with code ${server.exitCode}`;
    case "crashed":
      return "Crashed";
  }
};

const failureOf = (server: DevServerSnapshot): string | null => {
  if (server.status === "crashed") return server.error;
  return server.status === "starting" ? (server.notice ?? null) : null;
};

export function DevServerRow({ server }: { readonly server: DevServerSnapshot }) {
  const [logsOpen, setLogsOpen] = useState(false);
  const { busy, error, run } = usePendingAction();
  const managed = server.origin === "managed";
  const url = server.status === "running" ? server.url : null;

  const stop = () =>
    run(`Couldn’t stop ${server.name}.`, async () => {
      const api = await getDevServerApi();
      const stopped = await api.stopDevServer(server.id);
      dispatchDevServerEvent({ kind: "devServer.updated", server: stopped });
    });

  const restart = () =>
    run(`Couldn’t restart ${server.name}.`, async () => {
      const api = await getDevServerApi();
      const restarted = await api.restartDevServer(server.id);
      dispatchDevServerEvent({ kind: "devServer.updated", server: restarted });
    });

  const openTunnel = () =>
    run(`Couldn’t open a tunnel to ${server.name}.`, async () => {
      const api = await getDevServerApi();
      const { tunnel } = await api.openTunnel({ devServerId: server.id, label: server.name });
      dispatchDevServerEvent({ kind: "tunnel.updated", tunnel });
    });

  return (
    <ServiceRow
      status={STATUS[server.status]}
      name={server.name}
      nameTitle={server.command}
      detail={
        <>
          {server.status === "running" ? <ServiceLink url={server.url} /> : statusText(server)}
          {!managed && <span className="shrink-0 text-fg-faint">external</span>}
        </>
      }
      actions={
        <>
          {url !== null && (
            <>
              <RowAction
                icon={ExternalLinkIcon}
                label={`Open ${server.name}`}
                onClick={() => openExternalUrl(url)}
              />
              <CopyAction text={url} label={`Copy ${server.name} URL`} />
              <RowAction
                icon={TunnelIcon}
                label={`Tunnel ${server.name}`}
                disabled={busy}
                onClick={() => void openTunnel()}
              />
            </>
          )}
          {managed && (
            <>
              <RowAction
                icon={LogsIcon}
                label={logsOpen ? `Hide ${server.name} logs` : `Show ${server.name} logs`}
                pressed={logsOpen}
                onClick={() => setLogsOpen((open) => !open)}
              />
              <RowAction
                icon={RefreshIcon}
                label={`Restart ${server.name}`}
                disabled={busy}
                onClick={() => void restart()}
              />
            </>
          )}
          {managed && isLive(server) && (
            <RowAction
              icon={StopIcon}
              label={`Stop ${server.name}`}
              disabled={busy}
              onClick={() => void stop()}
            />
          )}
        </>
      }
      failure={failureOf(server)}
      actionError={error}
    >
      <AnimatePresence initial={false}>
        {logsOpen && (
          <HeightReveal key="logs">
            <DevServerLogView server={server} />
          </HeightReveal>
        )}
      </AnimatePresence>
    </ServiceRow>
  );
}
