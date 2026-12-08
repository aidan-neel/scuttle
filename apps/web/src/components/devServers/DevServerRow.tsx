import {
  ArrowLeftRight as TunnelIcon,
  ExternalLink as ExternalLinkIcon,
  FileText as LogsIcon,
  Refresh as RefreshIcon,
  Stop as StopIcon,
} from "@mynaui/icons-react";
import type { DevServerSnapshot } from "@scuttle/contracts";
import { useState } from "react";
import { openExternalLinkClick, openExternalUrl } from "@/components/git/gitApi.ts";
import { getDevServerApi } from "./devServerClient.ts";
import { isLive } from "./devServerState.ts";
import { dispatchDevServerEvent } from "./devServerStore.ts";
import { DevServerLogView } from "./DevServerLogView.tsx";
import {
  CopyAction,
  RowAction,
  StatusDot,
  type StatusTone,
  usePendingAction,
} from "./RowParts.tsx";

const TONE: Record<DevServerSnapshot["status"], StatusTone> = {
  starting: "pending",
  running: "live",
  crashed: "failed",
  stopped: "idle",
};

const STATUS_LABEL: Record<DevServerSnapshot["status"], string> = {
  starting: "Starting",
  running: "Running",
  crashed: "Crashed",
  stopped: "Stopped",
};

const detail = (server: DevServerSnapshot) => {
  switch (server.status) {
    case "running":
      return `:${server.port}`;
    case "starting":
      return server.port === null ? "starting…" : `:${server.port} · starting…`;
    case "stopped":
      return server.exitCode === null ? "stopped" : `exited ${server.exitCode}`;
    case "crashed":
      return server.exitCode === null ? "crashed" : `crashed · exit ${server.exitCode}`;
  }
};

export function DevServerRow({ server }: { readonly server: DevServerSnapshot }) {
  const [logsOpen, setLogsOpen] = useState(false);
  const { busy, error, run } = usePendingAction();
  const managed = server.origin === "managed";
  const url = server.status === "running" ? server.url : null;

  const control = (verb: "stop" | "restart") =>
    run(`Couldn’t ${verb} ${server.name}.`, async () => {
      const api = await getDevServerApi();
      const next =
        verb === "stop"
          ? await api.stopDevServer(server.id)
          : await api.restartDevServer(server.id);
      dispatchDevServerEvent({ kind: "devServer.updated", server: next });
    });

  const tunnel = () =>
    run(`Couldn’t open a tunnel to ${server.name}.`, async () => {
      const api = await getDevServerApi();
      const { tunnel: opened } = await api.openTunnel({
        devServerId: server.id,
        label: server.name,
      });
      dispatchDevServerEvent({ kind: "tunnel.updated", tunnel: opened });
    });

  return (
    <li className="rounded-row px-1.5 py-1">
      <div className="flex min-h-7 items-center gap-2">
        <StatusDot tone={TONE[server.status]} label={STATUS_LABEL[server.status]} />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="truncate text-label text-fg" title={server.command}>
            {server.name}
          </span>
          {url !== null ? (
            <a
              href={url}
              tabIndex={0}
              title={url}
              target="_blank"
              rel="noreferrer"
              onClick={openExternalLinkClick}
              className="shrink-0 rounded-chip font-mono text-meta text-fg-muted tabular-nums outline-none hover:text-fg hover:underline focus-visible:shadow-focus"
            >
              {detail(server)}
            </a>
          ) : (
            <span className="shrink-0 text-meta text-fg-faint tabular-nums">{detail(server)}</span>
          )}
          {!managed && (
            <span className="shrink-0 rounded-chip bg-fg/6 px-1 text-[0.6875rem] text-fg-muted">
              external
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center">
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
                onClick={() => void tunnel()}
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
                onClick={() => void control("restart")}
              />
              {isLive(server) && (
                <RowAction
                  icon={StopIcon}
                  label={`Stop ${server.name}`}
                  disabled={busy}
                  onClick={() => void control("stop")}
                />
              )}
            </>
          )}
        </span>
      </div>
      {server.status === "crashed" && (
        <p className="mt-0.5 pl-5 text-meta break-words text-danger">{server.error}</p>
      )}
      {error !== null && (
        <p role="alert" className="mt-0.5 pl-5 text-meta text-danger">
          {error}
        </p>
      )}
      {logsOpen && <DevServerLogView server={server} />}
    </li>
  );
}
