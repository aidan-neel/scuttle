import { Popover } from "@base-ui/react/popover";
import { useNavigate } from "@tanstack/react-router";
import {
  type AgentTokenReport,
  type Thread,
  contextOccupancyTokens,
  sessionWindowTokens,
} from "@scuttle/contracts";
import { type RefObject, useState } from "react";
import { TokenTypeBreakdown } from "@/components/settings/usage/TokenTypeBreakdown.tsx";
import { formatTokens, formatUsd } from "@/components/settings/usage/usageFormat.ts";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { modelLabel } from "@/lib/modelName.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { type AgentTokens, tokenLabel } from "./useAgentTokens.ts";

const POPUP_CLASS =
  "w-[min(24rem,calc(100vw-1.5rem))] max-h-(--available-height) overflow-y-auto overscroll-contain origin-(--transform-origin) rounded-canvas bg-menu shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:-translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

interface AgentTokensPopoverProps {
  readonly primaryThread: Thread;
  readonly tokens: AgentTokens;
  readonly anchor: RefObject<HTMLElement | null>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function AgentTokensPopover({
  anchor,
  open,
  onOpenChange,
  primaryThread,
  tokens,
}: AgentTokensPopoverProps) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          sideOffset={6}
          align="end"
          className="z-50 outline-none"
        >
          <Popover.Popup
            aria-label="Agent token breakdown"
            finalFocus={anchor}
            className={POPUP_CLASS}
          >
            {tokens.kind === "ready" ? (
              <>
                <div className="flex items-baseline justify-between gap-2 px-4 pt-3 tabular-nums">
                  <Popover.Title className="flex items-baseline gap-1.5 text-label text-fg-muted">
                    <span
                      title={
                        tokens.report.models.length
                          ? tokens.report.totals.processedTokens.toLocaleString()
                          : undefined
                      }
                      className="text-xl font-semibold text-fg"
                    >
                      {tokenLabel(tokens)}
                    </span>
                    {tokens.report.models.length > 0 && "tokens"}
                  </Popover.Title>
                  <span className="text-meta text-fg-muted">
                    {formatUsd(tokens.report.costUsd)} estimated
                  </span>
                </div>
                {tokens.report.models.length > 0 ? (
                  <TokenTypeBreakdown totals={tokens.report.totals} compact />
                ) : (
                  <p className="px-4 py-3 text-label text-fg-muted">No token usage reported yet.</p>
                )}
                <LeadContext thread={primaryThread} />
                <TokenRows
                  report={tokens.report}
                  primaryThread={primaryThread}
                  onClose={() => onOpenChange(false)}
                />
              </>
            ) : (
              <p role="status" className="p-4 text-label text-fg-muted">
                {tokens.kind === "loading"
                  ? "Loading token usage…"
                  : "Couldn’t load token usage. Reopen to retry."}
              </p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function LeadContext({ thread }: { readonly thread: Thread }) {
  const turns = useWorkspaceSelector((s) => s.threadDetails[thread.id]?.turns);
  if (!thread.lastUsage) return null;
  const used = contextOccupancyTokens(thread.lastUsage);
  const limit = sessionWindowTokens(thread.modelSelection.model, thread.lastUsage, turns ?? []);
  return (
    <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5 text-meta text-fg-muted tabular-nums">
      <span>Lead context</span>
      <span
        title={`${used.toLocaleString()} of ${limit.toLocaleString()} tokens`}
        className="text-fg-secondary"
      >
        {formatTokens(used)} / {formatTokens(limit)} · {Math.round((used / limit) * 100)}%
      </span>
    </div>
  );
}

function TokenRows({
  report,
  primaryThread,
  onClose,
}: {
  readonly report: AgentTokenReport;
  readonly primaryThread: Thread;
  readonly onClose: () => void;
}) {
  const [tab, setTab] = useState<"thread" | "model">("thread");
  const providers = useWorkspaceSelector((s) => s.providers);
  const navigate = useNavigate();
  const rows = tab === "thread" ? report.threads : report.models;
  return (
    <div className="border-t border-line p-2">
      <SegmentedControl
        label="Token breakdown"
        value={tab}
        onValueChange={setTab}
        options={[
          { value: "thread", label: "By thread" },
          { value: "model", label: "By model" },
        ]}
        className="mx-1 mb-1.5"
      />
      <ul className="max-h-64 overflow-y-auto overscroll-contain tabular-nums">
        {rows.map((entry) => {
          const thread = "threadId" in entry ? entry : null;
          const lead = thread?.threadId === primaryThread.id;
          const model = modelLabel(providers, entry.model);
          const count = entry.processedTokens;
          const body = (
            <>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  {thread && (
                    <span className="shrink-0 text-meta text-fg-muted">
                      {lead ? "Lead" : thread.key || "Worker"}
                    </span>
                  )}
                  <span title={thread?.title ?? model} className="truncate text-label text-fg">
                    {thread?.title ?? model}
                  </span>
                </span>
                {thread && (
                  <span title={model} className="block truncate text-meta text-fg-muted">
                    {model}
                  </span>
                )}
              </span>
              <span
                title={count?.toLocaleString()}
                className="shrink-0 text-label font-medium text-fg"
              >
                {count !== null ? formatTokens(count) : thread?.running ? "Pending" : "No data"}
              </span>
            </>
          );
          return (
            <li key={thread?.threadId ?? entry.model}>
              {thread && !lead ? (
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => {
                    onClose();
                    void navigate({
                      to: "/threads/$threadId",
                      params: { threadId: thread.threadId },
                    });
                  }}
                  className="flex w-full items-center gap-3 rounded-chip px-2 py-1.5 text-left outline-none hover:bg-(--wash) focus-visible:shadow-focus"
                >
                  {body}
                </button>
              ) : (
                <div className="flex items-center gap-3 px-2 py-1.5">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && (
        <p className="p-2 text-label text-fg-muted">No model usage reported yet.</p>
      )}
    </div>
  );
}
