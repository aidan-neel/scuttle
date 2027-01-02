import type {
  FleetEnvironmentSkillState,
  SkillsHubStatus,
  UpdateSkillsHubConfigInput,
} from "@scuttle/contracts";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { SettingsGroup } from "@/components/settings/primitives.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { HarnessTable } from "./HarnessTable.tsx";
import { HubGroup } from "./HubGroup.tsx";
import { StandardsSyncRow } from "./StandardsSyncRow.tsx";

const MACHINE_STATUS: Record<FleetEnvironmentSkillState["status"], string> = {
  synced: "Up to date",
  behind: "Out of date",
  conflict: "Conflict",
  offline: "Offline",
  unconfigured: "Linked",
};

const lastSyncedLabel = (at: string): string => {
  const age = formatRelativeAge(at);
  return age === "now" ? "Synced just now" : `Synced ${age} ago`;
};

interface SyncPaneProps {
  readonly status: SkillsHubStatus;
  readonly harnesses: SkillsHubStatus["harnesses"];
  readonly skillCount: number;
  readonly busy: boolean;
  readonly actionError: string | null;
  readonly lastSyncSummary: string | null;
  readonly onUpdateConfig: (input: UpdateSkillsHubConfigInput) => Promise<boolean>;
  readonly onReplaceLocalEdits: () => Promise<unknown>;
  readonly onStandardsSyncChange: (enabled: boolean) => Promise<boolean>;
  readonly onAskAgent: (prompt: string) => void;
}

export function SyncPane({
  status,
  harnesses,
  skillCount,
  busy,
  actionError,
  lastSyncSummary,
  onUpdateConfig,
  onReplaceLocalEdits,
  onStandardsSyncChange,
  onAskAgent,
}: SyncPaneProps) {
  const error = actionError ?? status.lastError;
  const others = status.environments.filter((environment) => !environment.isLocal);
  const summary =
    lastSyncSummary ?? (status.lastSyncedAt === null ? null : lastSyncedLabel(status.lastSyncedAt));

  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4 md:px-8">
      <div className="mx-auto flex max-w-[52rem] flex-col gap-9 pt-8 pb-16">
        <section className="flex flex-col gap-2.5">
          <div className="flex min-h-6 items-center justify-between gap-3">
            <h2 className="text-body font-medium text-fg">This machine</h2>
            {error === null && summary !== null && (
              <p role="status" className="text-label text-fg-muted">
                {summary}
              </p>
            )}
          </div>
          {error !== null && (
            <div>
              <FeedbackLine feedback={{ tone: "error", text: error }} />
            </div>
          )}
          <HarnessTable harnesses={harnesses} onAskAgent={onAskAgent} />
          <div className="mt-2 rounded-card bg-panel shadow-raised py-1">
            <StandardsSyncRow
              enabled={status.standardsSync}
              busy={busy}
              harnesses={harnesses}
              onEnabledChange={onStandardsSyncChange}
            />
          </div>
        </section>

        <HubGroup
          status={status}
          skillCount={skillCount}
          busy={busy}
          onUpdateConfig={onUpdateConfig}
          onReplaceLocalEdits={onReplaceLocalEdits}
        />

        {others.length > 0 && (
          <SettingsGroup title="Linked machines">
            <ul aria-label="Linked machines">
              {others.map((machine) => (
                <li key={machine.id} className="flex h-10 items-center gap-3 px-4 text-label">
                  <span className="truncate text-fg">{machine.name}</span>
                  <span className="text-fg-faint">{machine.os}</span>
                  <span className="ml-auto text-fg-muted">{MACHINE_STATUS[machine.status]}</span>
                </li>
              ))}
            </ul>
          </SettingsGroup>
        )}
      </div>
    </div>
  );
}
