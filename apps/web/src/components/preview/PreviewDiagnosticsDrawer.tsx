import {
  ChevronDown as ChevronDownIcon,
  CheckCircle as CheckCircleIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { PreviewConsoleEntry, PreviewNetworkError, PreviewTab } from "@scuttle/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatClockTime } from "@/lib/format.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { formatErrorCount, previewErrorCount } from "./previewModel.ts";

const diagnosticsCache = new Map<
  string,
  {
    readonly consoleErrors: ReadonlyArray<PreviewConsoleEntry>;
    readonly networkErrors: ReadonlyArray<PreviewNetworkError>;
  }
>();

type DiagnosticsState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly consoleErrors: ReadonlyArray<PreviewConsoleEntry>;
      readonly networkErrors: ReadonlyArray<PreviewNetworkError>;
    };

const LEVEL_TONE: Record<PreviewConsoleEntry["level"], string> = {
  error: "bg-danger",
  warn: "bg-warning",
  info: "bg-fg-muted",
  log: "bg-fg-faint",
};

interface PreviewDiagnosticsDrawerProps {
  readonly tab: PreviewTab;
  readonly onCollapse: () => void;
}

export function PreviewDiagnosticsDrawer({ tab, onCollapse }: PreviewDiagnosticsDrawerProps) {
  const [state, setState] = useState<DiagnosticsState>(() => {
    const cached = diagnosticsCache.get(tab.id);
    return cached !== undefined ? { kind: "ready", ...cached } : { kind: "loading" };
  });
  const [refreshing, setRefreshing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);
  const errorCount = previewErrorCount(tab);

  useEffect(() => {
    const cached = diagnosticsCache.get(tab.id);
    if (cached !== undefined) setState({ kind: "ready", ...cached });
    const request = ++requestRef.current;
    setRefreshing(true);
    void (async () => {
      try {
        const api = await getPlatformApi();
        const snapshot = await api.snapshotPreviewTab(tab.id, { includeImage: false });
        if (request !== requestRef.current) return;
        const next = {
          consoleErrors: snapshot.consoleErrors,
          networkErrors: snapshot.networkErrors,
        };
        diagnosticsCache.set(tab.id, next);
        setState({ kind: "ready", ...next });
      } catch (cause) {
        if (request !== requestRef.current) return;
        if (!diagnosticsCache.has(tab.id)) {
          setState({
            kind: "error",
            message: describeApiError(cause, "The preview server didn't respond."),
          });
        }
      } finally {
        if (request === requestRef.current) setRefreshing(false);
      }
    })();
  }, [tab.id, tab.consoleErrorCount, tab.networkErrorCount, reloadKey]);

  return (
    <section
      aria-label="Preview diagnostics"
      className="flex max-h-[42%] min-h-40 shrink-0 flex-col border-t border-line bg-sidebar"
    >
      <header className="flex h-9 shrink-0 items-center gap-2 pr-1.5 pl-3">
        <h2 className="text-label font-medium text-fg">Diagnostics</h2>
        {errorCount > 0 ? (
          <span className="rounded-chip bg-danger/14 px-1.5 text-meta font-medium text-danger tabular-nums">
            {formatErrorCount(errorCount)} {errorCount === 1 ? "error" : "errors"}
          </span>
        ) : (
          <span className="text-meta text-fg-muted">All clear</span>
        )}
        <div className="ml-auto flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="sm"
            disabled={refreshing}
            onClick={() => setReloadKey((key) => key + 1)}
          >
            {refreshing ? (
              <DotSpinner
                variant="loading"
                label="Refreshing diagnostics"
                className="size-[0.8125rem]"
              />
            ) : (
              <Icon icon={RefreshIcon} />
            )}
            Refresh
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Hide diagnostics" onClick={onCollapse}>
            <Icon icon={ChevronDownIcon} />
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        <DiagnosticsBody state={state} onRetry={() => setReloadKey((key) => key + 1)} />
      </div>
    </section>
  );
}

function DiagnosticsBody({ state, onRetry }: { state: DiagnosticsState; onRetry: () => void }) {
  if (state.kind === "error") {
    return (
      <div className="flex h-full min-h-24 flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-label text-fg-secondary">Couldn't load diagnostics. {state.message}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <Skeleton loading={state.kind === "loading"} label="Loading diagnostics">
      {state.kind === "loading" ? (
        <div aria-hidden className="flex flex-col gap-2 px-1.5 pt-1">
          <span skullet-own="" hidden />
          <div className="text-meta font-medium text-fg-muted">Console 2</div>
          <div className="flex items-center gap-2.5 py-1">
            <span skullet-block="" className="size-1.5 shrink-0 rounded-full" />
            <span className="min-w-0 flex-1 truncate font-mono text-meta text-fg-secondary">
              Uncaught TypeError: Cannot read properties of undefined
            </span>
            <span className="shrink-0 text-meta text-fg-faint">12:04:18</span>
          </div>
          <div className="flex items-center gap-2.5 py-1">
            <span skullet-block="" className="size-1.5 shrink-0 rounded-full" />
            <span className="min-w-0 flex-1 truncate font-mono text-meta text-fg-secondary">
              GET /api/workspace returned status 500
            </span>
            <span className="shrink-0 text-meta text-fg-faint">12:04:19</span>
          </div>
        </div>
      ) : state.consoleErrors.length === 0 && state.networkErrors.length === 0 ? (
        <p className="flex h-full min-h-24 items-center justify-center gap-2 text-label text-fg-muted">
          <Icon icon={CheckCircleIcon} className="size-[1.0625rem] text-success" />
          No console or network errors
        </p>
      ) : (
        <div className="flex flex-col gap-3 pt-1">
          {state.consoleErrors.length > 0 && (
            <DiagnosticsGroup title="Console" count={state.consoleErrors.length}>
              {state.consoleErrors.map((entry, index) => (
                <li
                  key={`${entry.timestamp}-${index}`}
                  className="flex items-start gap-2.5 rounded-row px-1.5 py-1.5 hover:bg-(--wash)"
                >
                  <span
                    role="img"
                    aria-label={entry.level}
                    className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", LEVEL_TONE[entry.level])}
                  />
                  <p className="min-w-0 flex-1 font-mono text-meta break-words whitespace-pre-wrap text-fg-secondary">
                    {entry.text}
                  </p>
                  <Timestamp iso={entry.timestamp} />
                </li>
              ))}
            </DiagnosticsGroup>
          )}
          {state.networkErrors.length > 0 && (
            <DiagnosticsGroup title="Network" count={state.networkErrors.length}>
              {state.networkErrors.map((entry, index) => (
                <li
                  key={`${entry.timestamp}-${index}`}
                  className="flex items-center gap-2.5 rounded-row px-1.5 py-1.5 hover:bg-(--wash)"
                >
                  <span className="w-8 shrink-0 font-mono text-meta font-medium text-danger tabular-nums">
                    {entry.status > 0 ? entry.status : "—"}
                  </span>
                  <span className="w-11 shrink-0 font-mono text-meta text-fg-muted uppercase">
                    {entry.method}
                  </span>
                  <span
                    title={`${entry.url}${entry.statusText ? ` · ${entry.statusText}` : ""}`}
                    className="min-w-0 flex-1 truncate font-mono text-meta text-fg-secondary"
                  >
                    {entry.url}
                  </span>
                  <Timestamp iso={entry.timestamp} />
                </li>
              ))}
            </DiagnosticsGroup>
          )}
        </div>
      )}
    </Skeleton>
  );
}

function DiagnosticsGroup({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section aria-label={`${title} errors`}>
      <h3 className="flex items-center gap-1.5 px-1.5 pb-0.5 text-meta font-medium text-fg-muted">
        {title}
        <span className="text-fg-faint tabular-nums">{count}</span>
      </h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

function Timestamp({ iso }: { iso: string }) {
  const label = formatClockTime(iso);
  if (label.length === 0) return null;
  return (
    <time dateTime={iso} className="shrink-0 pt-px text-meta text-fg-faint tabular-nums">
      {label}
    </time>
  );
}
