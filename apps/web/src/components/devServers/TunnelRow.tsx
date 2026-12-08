import { X as XIcon } from "@mynaui/icons-react";
import type { TunnelSnapshot } from "@scuttle/contracts";
import { openExternalLinkClick } from "@/components/git/gitApi.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { getDevServerApi } from "./devServerClient.ts";
import { displayUrl, tunnelHref } from "./devServerState.ts";
import { dispatchDevServerEvent } from "./devServerStore.ts";
import {
  CopyAction,
  RowAction,
  StatusDot,
  type StatusTone,
  usePendingAction,
} from "./RowParts.tsx";

const TONE: Record<TunnelSnapshot["status"], StatusTone> = {
  connecting: "pending",
  open: "live",
  error: "failed",
};

const STATUS_LABEL: Record<TunnelSnapshot["status"], string> = {
  connecting: "Connecting",
  open: "Open",
  error: "Failed",
};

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
    <li className="rounded-row px-1.5 py-1">
      <div className="flex min-h-7 items-center gap-2">
        <StatusDot tone={TONE[tunnel.status]} label={STATUS_LABEL[tunnel.status]} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate text-label text-fg">{tunnel.label}</span>
            <span className="shrink-0 truncate text-meta text-fg-faint">
              {tunnel.environmentName} :{tunnel.remotePort}
            </span>
          </span>
          {tunnel.status === "open" ? (
            <a
              href={href}
              tabIndex={0}
              title={href}
              target="_blank"
              rel="noreferrer"
              onClick={openExternalLinkClick}
              className="w-fit max-w-full truncate rounded-chip font-mono text-meta text-fg-muted outline-none hover:text-fg hover:underline focus-visible:shadow-focus"
            >
              {displayUrl(href)}
            </a>
          ) : (
            <span className="truncate font-mono text-meta text-fg-faint">{displayUrl(href)}</span>
          )}
        </span>
        <span className="flex shrink-0 items-center">
          <CopyAction text={href} label={`Copy ${tunnel.label} tunnel URL`} />
          <RowAction
            icon={XIcon}
            label={`Close ${tunnel.label} tunnel`}
            disabled={busy}
            onClick={() => void close()}
          />
        </span>
      </div>
      {tunnel.status === "error" && (
        <p className="mt-0.5 pl-5 text-meta break-words text-danger">{tunnel.error}</p>
      )}
      {error !== null && (
        <p role="alert" className="mt-0.5 pl-5 text-meta text-danger">
          {error}
        </p>
      )}
    </li>
  );
}
