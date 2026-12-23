import { X as XIcon } from "@mynaui/icons-react";
import type { TunnelSnapshot } from "@scuttle/contracts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { getDevServerApi } from "./devServerClient.ts";
import { displayUrl, tunnelHref } from "./devServerState.ts";
import { dispatchDevServerEvent } from "./devServerStore.ts";
import {
  CopyAction,
  RowAction,
  ServiceLink,
  ServiceRow,
  type ServiceStatus,
} from "./ServiceRow.tsx";
import { usePendingAction } from "./usePendingAction.ts";

const STATUS: Record<TunnelSnapshot["status"], ServiceStatus> = {
  connecting: { tone: "pending", label: "Connecting" },
  open: { tone: "live", label: "Open" },
  error: { tone: "failed", label: "Failed" },
};

const targetText = (tunnel: TunnelSnapshot) =>
  tunnel.environmentId === null
    ? `to port ${tunnel.remotePort}`
    : `to ${tunnel.environmentName}:${tunnel.remotePort}`;

const pageLocation = () => ({
  hostname: window.location.hostname,
  origin: window.location.origin,
  desktop: getDesktopBridge() !== null,
});

export function TunnelRow({ tunnel }: { readonly tunnel: TunnelSnapshot }) {
  const { busy, error, run } = usePendingAction();
  const href = tunnelHref(tunnel, pageLocation());

  const close = () =>
    run(`Couldn’t close ${tunnel.label}.`, async () => {
      const api = await getDevServerApi();
      await api.closeTunnel(tunnel.id);
      dispatchDevServerEvent({ kind: "tunnel.closed", tunnelId: tunnel.id });
    });

  return (
    <ServiceRow
      status={STATUS[tunnel.status]}
      name={tunnel.label}
      detail={
        <>
          {tunnel.status === "open" ? (
            <ServiceLink url={href} />
          ) : (
            <span className="min-w-0 truncate font-mono">{displayUrl(href)}</span>
          )}
          <span className="max-w-[60%] shrink-0 truncate text-fg-faint tabular-nums">
            {targetText(tunnel)}
          </span>
        </>
      }
      actions={
        <>
          <CopyAction text={href} label={`Copy ${tunnel.label} tunnel URL`} />
          <RowAction
            icon={XIcon}
            label={`Close ${tunnel.label} tunnel`}
            disabled={busy}
            onClick={() => void close()}
          />
        </>
      }
      failure={tunnel.status === "error" ? tunnel.error : null}
      actionError={error}
    />
  );
}
