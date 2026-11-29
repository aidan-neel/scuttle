import { Dialog } from "@base-ui/react/dialog";
import { describeApiError } from "@scuttle/client-runtime";
import type { ForgeKind, PrCiLogsResult, PrWatch } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { DialogAlert, DialogCloseButton, DialogShell } from "@/components/ui/DialogShell.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";

const refPrefix = (forge: ForgeKind) => (forge === "gitlab" ? "!" : "#");

type LogsState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly result: PrCiLogsResult }
  | { readonly kind: "error"; readonly message: string };

function CiLogsBody({ threadId, watch }: { readonly threadId: ThreadId; readonly watch: PrWatch }) {
  const [logs, setLogs] = useState<LogsState>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    void getPlatformApi()
      .then((api) => api.getPrCiLogs({ threadId, url: watch.url }))
      .then((result) => {
        if (active) setLogs({ kind: "ready", result });
      })
      .catch((cause: unknown) => {
        if (active)
          setLogs({ kind: "error", message: describeApiError(cause, "Could not load CI logs.") });
      });
    return () => {
      active = false;
    };
  }, [threadId, watch.url]);

  if (logs.kind === "error") {
    return (
      <div className="px-5 py-4">
        <DialogAlert message={logs.message} />
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
      <Skeleton loading={logs.kind === "loading"} id="pr-ci-logs" label="Loading CI logs">
        {logs.kind === "loading" ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-label text-fg">
              <span className="font-medium">check / unit-tests</span>
              <span className="text-meta text-fg-muted">failed</span>
            </div>
            <pre className="rounded-control bg-chrome p-2.5 font-mono text-meta text-fg-secondary shadow-raised">
              {
                "bun test packages apps/server apps/web\n✓ 578 pass  ✗ 1 fail\nAssertionError: expected status 200"
              }
            </pre>
          </div>
        ) : logs.result.checks.length === 0 ? (
          <p className="py-4 text-label text-fg-muted">No failed checks have logs to show.</p>
        ) : (
          <div className="space-y-3">
            {logs.result.checks.map((check) => (
              <section key={check.name} aria-label={check.name} className="space-y-1.5">
                <h3 className="flex items-center gap-2 text-label text-fg">
                  <span className="min-w-0 truncate font-medium">{check.name}</span>
                  <span className="shrink-0 text-meta text-fg-muted">{check.status}</span>
                </h3>
                <pre className="max-h-72 overflow-auto rounded-control bg-chrome p-2.5 font-mono text-meta whitespace-pre text-fg-secondary shadow-raised">
                  {check.log.length > 0 ? check.log : "(empty log)"}
                </pre>
              </section>
            ))}
          </div>
        )}
      </Skeleton>
    </div>
  );
}

export function CiLogsDialog({
  threadId,
  watch,
  open,
  onOpenChange,
}: {
  readonly threadId: ThreadId;
  readonly watch: PrWatch;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      className="top-[8vh] max-h-[84vh] w-[min(46rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <div className="px-5 pt-5 pb-3">
        <Dialog.Title className="font-display text-title font-medium tracking-[-0.01em] text-fg">
          CI logs
        </Dialog.Title>
        <Dialog.Description className="mt-1 truncate text-label text-fg-muted">
          {refPrefix(watch.forge)}
          {watch.number} · {watch.title}
        </Dialog.Description>
      </div>
      <CiLogsBody threadId={threadId} watch={watch} />
    </DialogShell>
  );
}
