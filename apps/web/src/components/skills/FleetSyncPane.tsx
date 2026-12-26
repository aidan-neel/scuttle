import { Check as CheckIcon, Copy as CopyIcon, Refresh as RefreshIcon } from "@mynaui/icons-react";
import type {
  FleetEnvironmentSkillState,
  HarnessSyncState,
  SkillsHubStatus,
  UpdateSkillsHubConfigInput,
} from "@scuttle/contracts";
import { useState } from "react";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { cn } from "@/lib/utils.ts";

interface FleetSyncPaneProps {
  readonly status: SkillsHubStatus;
  readonly skillCount: number;
  readonly busy: boolean;
  readonly actionError: string | null;
  readonly lastSyncSummary: string | null;
  readonly onUpdateConfig: (input: UpdateSkillsHubConfigInput) => Promise<boolean>;
  readonly onSync: (force?: boolean) => Promise<unknown>;
  readonly onSyncHarnesses: () => Promise<boolean>;
  readonly onAskAgentToResolve: (detail: string) => void;
}

const HARNESS_TONE: Record<HarnessSyncState["status"], string> = {
  synced: "border-success/25 bg-success/10 text-success",
  behind: "border-warning/25 bg-warning/10 text-warning",
  conflict: "border-danger/30 bg-danger/10 text-danger",
  "not-installed": "border-line bg-transparent text-fg-faint opacity-60",
};

const ENV_STATUS_LABEL: Record<
  FleetEnvironmentSkillState["status"],
  { readonly text: string; readonly cls: string }
> = {
  synced: { text: "Synced", cls: "text-success" },
  behind: { text: "Behind", cls: "text-warning" },
  conflict: { text: "Conflict", cls: "text-danger" },
  offline: { text: "Offline", cls: "text-fg-faint" },
  unconfigured: { text: "Linked", cls: "text-fg-muted" },
};

export function FleetSyncPane({
  status,
  skillCount,
  busy,
  actionError,
  lastSyncSummary,
  onUpdateConfig,
  onSync,
  onSyncHarnesses,
  onAskAgentToResolve,
}: FleetSyncPaneProps) {
  const [hubUrlDraft, setHubUrlDraft] = useState(status.config.hubUrl);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const localBundleUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/skills-hub/bundle`
      : "/api/skills-hub/bundle";

  const copyHubUrl = () => {
    void navigator.clipboard.writeText(localBundleUrl).then(() => {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1500);
    });
  };

  const conflicts = status.harnesses.filter((h) => h.status === "conflict");

  return (
    <div className="scrollbar-none flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
      <section className="rounded-card border border-line bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-body font-medium text-fg">Central Skills Hub</h2>
            <p className="font-mono text-meta text-fg-muted">
              rev {status.revision} · {status.personalSkillCount} personal · {skillCount} total
            </p>
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-meta text-fg-muted">
              <span>Auto-sync</span>
              <Switch
                checked={status.config.autoSync}
                disabled={busy}
                aria-label="Auto-sync skills"
                onCheckedChange={(autoSync) => void onUpdateConfig({ autoSync })}
              />
            </label>
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void onSync(false)}>
              <Icon icon={RefreshIcon} />
              Sync now
            </Button>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-1.5">
          {(["local-hub", "remote-hub"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              tabIndex={0}
              disabled={busy}
              onClick={() => void onUpdateConfig({ mode })}
              className={cn(
                "cursor-pointer rounded-control px-2.5 py-1 text-meta transition-colors",
                status.config.mode === mode
                  ? "bg-selected font-medium text-fg"
                  : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
              )}
            >
              {mode === "local-hub" ? "Host central hub here" : "Sync from central hub"}
            </button>
          ))}
        </div>

        {status.config.mode === "local-hub" ? (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-control border border-line bg-canvas px-3 py-2">
            <div className="min-w-0">
              <div className="text-meta text-fg-faint">Other machines sync from</div>
              <code className="block truncate font-mono text-meta text-fg-secondary">
                {localBundleUrl}
              </code>
            </div>
            <Button variant="ghost" size="sm" onClick={copyHubUrl}>
              <Icon icon={copiedUrl ? CheckIcon : CopyIcon} />
              {copiedUrl ? "Copied" : "Copy URL"}
            </Button>
          </div>
        ) : (
          <div className="mt-3 flex items-center gap-2">
            <input
              type="url"
              value={hubUrlDraft}
              onChange={(event) => setHubUrlDraft(event.target.value)}
              placeholder="http://your-hub-host:4310"
              className="h-8 min-w-0 flex-1 rounded-control border border-line bg-canvas px-2.5 font-mono text-meta text-fg outline-none placeholder:text-fg-faint focus:border-edge-strong"
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || hubUrlDraft.trim() === status.config.hubUrl}
              onClick={() => void onUpdateConfig({ hubUrl: hubUrlDraft })}
            >
              Save URL
            </Button>
          </div>
        )}

        {(actionError !== null || status.lastError !== null) && (
          <div className="mt-3">
            <FeedbackLine
              feedback={{ tone: "error", text: actionError ?? status.lastError ?? "" }}
            />
          </div>
        )}

        {lastSyncSummary !== null && (
          <p className="mt-2.5 text-meta text-success">{lastSyncSummary}</p>
        )}
      </section>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-label font-medium text-fg">Environments &amp; Harnesses</h3>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void onSyncHarnesses()}>
            Link local harnesses
          </Button>
        </div>

        <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-panel">
          {status.environments.map((env) => {
            const badge = ENV_STATUS_LABEL[env.status];
            return (
              <div key={env.id} className="space-y-2.5 px-4 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        env.online ? "bg-success" : "bg-fg-faint/40",
                      )}
                    />
                    <span className="truncate text-label font-medium text-fg">{env.name}</span>
                    <span className="text-meta text-fg-faint">{env.os}</span>
                    {env.isLocal && (
                      <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
                        This device
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {env.revision !== null && (
                      <code className="font-mono text-meta text-fg-faint">{env.revision}</code>
                    )}
                    <span className={cn("text-meta font-medium", badge.cls)}>{badge.text}</span>
                  </div>
                </div>

                {env.harnesses.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {env.harnesses
                      .filter((h) => h.status !== "not-installed")
                      .map((harness) => (
                        <span
                          key={harness.id}
                          title={`${harness.name}: ${harness.status} (${harness.path})`}
                          className={cn(
                            "rounded-chip border px-2 py-0.5 text-meta",
                            HARNESS_TONE[harness.status],
                          )}
                        >
                          {harness.name}
                        </span>
                      ))}
                  </div>
                )}

                {env.isLocal &&
                  conflicts.map((conflict) => (
                    <div
                      key={conflict.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-danger/25 bg-danger/8 px-3 py-2"
                    >
                      <span className="font-mono text-meta text-fg-secondary">
                        {conflict.conflictDetail ?? `${conflict.name} has a local skill conflict`}
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            onAskAgentToResolve(
                              `Inspect and resolve the skill conflict in ${conflict.name}: ${conflict.conflictDetail ?? conflict.path}`,
                            )
                          }
                        >
                          Ask agent to resolve
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => void onSync(true)}
                        >
                          Keep hub
                        </Button>
                      </div>
                    </div>
                  ))}
              </div>
            );
          })}
        </div>
      </section>

      <div className="mt-auto flex items-center justify-between border-t border-line pt-3 text-meta text-fg-faint">
        <span>Personal overrides: {status.personalSkillCount}</span>
        <span className="font-mono">
          {status.lastSyncedAt !== null
            ? `Last synced ${new Date(status.lastSyncedAt).toLocaleTimeString()}`
            : `Revision ${status.revision}`}
        </span>
      </div>
    </div>
  );
}
