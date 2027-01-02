import { resourceValue } from "@scuttle/client-runtime";
import type { AgentIssue, AgentIssueState, ScheduledTask } from "@scuttle/contracts";
import type { AgentId, ThreadId } from "@scuttle/shared/ids";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useLinkedEnvironments } from "@/components/environment/linkedEnvironments.ts";
import { MoveEnvironmentPicker } from "@/components/environment/MoveEnvironmentPicker.tsx";
import { CreateIssueDialog } from "@/components/issues/CreateIssueDialog.tsx";
import { issueSearchParam } from "@/components/issues/issueSheetModel.ts";
import { CreateScheduleDialog } from "@/components/settings/CreateScheduleDialog.tsx";
import { formatScheduleSummary } from "@/components/settings/schedulesModel.ts";
import { useDisabledModels } from "@/lib/disabledModels.ts";
import { buildModelEntries } from "@/lib/modelGrouping.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useCaptainMutation, useCaptainsList } from "../api.ts";
import {
  type CaptainIssue,
  type CaptainModelOption,
  CaptainSettingsModal,
} from "../settings/index.ts";
import { crewOf } from "../sidebar/index.ts";
import type { CaptainSettingsTarget } from "./openCaptainSettings.ts";
import { useDrivePane } from "./useDrivePane.ts";
import { useMcpServers, useSchedules } from "./workspaceLists.ts";

const ISSUE_STATUS: Record<AgentIssueState, CaptainIssue["status"]> = {
  needs_you: "started",
  in_review: "started",
  in_progress: "started",
  waiting: "open",
  todo: "open",
  backlog: "open",
  done: "done",
  canceled: "done",
};

const SCUTTLE_SKILLS = "scuttle-skills";

export function useCaptainModels(): ReadonlyArray<CaptainModelOption> {
  const providers = useWorkspaceSelector((state) => state.providers);
  const { isDisabled } = useDisabledModels();
  return buildModelEntries(
    providers.filter(
      ({ enabled, status, models }) => enabled && status === "ready" && models.length > 0,
    ),
  )
    .filter(({ key }) => !isDisabled(key))
    .map(({ provider, model, displayName }) => ({
      selection: { providerId: provider.id, providerKind: provider.kind, model: model.slug },
      label: displayName,
    }));
}

/** Hosts the settings dialog for whichever Captain the shell was asked to open. */
export function LiveCaptainSettings({
  target,
  onClose,
}: {
  readonly target: CaptainSettingsTarget | null;
  readonly onClose: () => void;
}) {
  const [shown, setShown] = useState(target);
  if (target !== null && target !== shown) setShown(target);
  if (shown === null) return null;
  return (
    <CaptainSettingsHost
      key={shown.threadId}
      target={shown}
      open={target !== null}
      onClose={onClose}
    />
  );
}

function CaptainSettingsHost({
  target: { threadId, pane },
  open,
  onClose,
}: {
  readonly target: CaptainSettingsTarget;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const { updateIssue, updateSkillSettings, refreshWorkspace } = useWorkspaceActions();
  const mutate = useCaptainMutation();
  const captains = resourceValue(useCaptainsList());
  const thread = useWorkspaceSelector((state) =>
    state.threads.find((candidate) => candidate.id === threadId),
  );
  const captain =
    captains?.find((entry) => entry.threadId === threadId)?.captain ?? thread?.captain ?? null;
  const models = useCaptainModels();
  const drive = useDrivePane(captain === null ? null : { scope: "captain", id: threadId });
  const schedules = useSchedules(open);
  const mcp = useMcpServers(open);
  const [linked] = useLinkedEnvironments(open);
  const skillSettings = useWorkspaceSelector((state) => state.skillSettings);
  const skillCount = useWorkspaceSelector((state) => state.skills.length);
  const issues = useCaptainIssues(threadId);
  const allIssues = useWorkspaceSelector((state) => state.issues);
  const agents = useWorkspaceSelector((state) => state.agents);
  const [adding, setAdding] = useState<"automation" | "issue" | null>(null);

  if (captain === null) return null;

  return (
    <CaptainSettingsModal
      open={open}
      onOpenChange={(next) => next || onClose()}
      captain={captain}
      initialPane={pane}
      models={models}
      drive={drive}
      automations={{
        items: schedules.tasks
          .filter((task: ScheduledTask) => task.threadId === threadId)
          .map((task) => ({
            id: task.id,
            name: task.name,
            detail: formatScheduleSummary(task),
            enabled: task.enabled,
          })),
        onToggle: (id, enabled) => {
          const task = schedules.tasks.find((candidate) => candidate.id === id);
          if (task !== undefined) void schedules.toggle(task.id, enabled);
        },
        onAdd: () => setAdding("automation"),
      }}
      skills={{
        skills:
          skillSettings === null
            ? []
            : [
                {
                  id: SCUTTLE_SKILLS,
                  name: "Scuttle skills",
                  detail: `${skillCount} ${skillCount === 1 ? "skill" : "skills"}, all threads`,
                  enabled: skillSettings.enabled,
                },
              ],
        servers: mcp.servers.map((server) => ({
          id: server.id,
          name: server.name,
          detail: "All threads",
          enabled: server.enabled,
        })),
        onToggleSkill: (_id, enabled) => {
          void updateSkillSettings({ enabled }).catch(() => undefined);
        },
        onToggleServer: (id, enabled) => {
          const server = mcp.servers.find((candidate) => candidate.id === id);
          if (server !== undefined) void mcp.toggle(server.id, enabled);
        },
      }}
      issues={{
        items: issues.map(({ id, key, title, state }) => ({
          id,
          key,
          title,
          status: ISSUE_STATUS[state],
        })),
        onOpen: (id) => {
          const issue = issues.find((candidate) => candidate.id === id);
          if (issue === undefined) return;
          onClose();
          void navigate({ to: "/issues", search: { issue: issueSearchParam(issue, allIssues) } });
        },
        onAdd: () => setAdding("issue"),
      }}
      danger={{
        onDemote: async () => {
          await mutate((api) => api.demoteCaptain(threadId));
          onClose();
          await refreshWorkspace();
        },
        onArchive: async () => {
          await mutate((api) =>
            api.applyBulkThreadAction({ action: "archive", threadIds: [threadId] }),
          );
          onClose();
          await refreshWorkspace();
        },
      }}
      renderEnvironment={(close) =>
        thread !== undefined && (
          <MoveEnvironmentPicker
            subject={{ kind: "thread", thread }}
            linked={linked}
            onOpenSettings={close}
            className="max-w-60"
          />
        )
      }
      onUpdate={(patch) => mutate((api) => api.updateCaptain(threadId, patch))}
    >
      <CreateScheduleDialog
        open={adding === "automation"}
        task={null}
        thread={thread}
        onOpenChange={(next) => setAdding(next ? "automation" : null)}
        onSaved={schedules.add}
      />
      <CreateIssueDialog
        open={adding === "issue"}
        onOpenChange={(next) => setAdding(next ? "issue" : null)}
        agents={agents}
        initialState="todo"
        defaultProjectId={thread?.projectId}
        onCreated={(issue) => void assignTo(updateIssue, issue, threadId)}
      />
    </CaptainSettingsModal>
  );
}

const assignTo = (
  updateIssue: (
    agentId: AgentId,
    issueId: AgentIssue["id"],
    input: { readonly assignedThreadId: ThreadId },
  ) => Promise<unknown>,
  issue: AgentIssue,
  threadId: ThreadId,
) => updateIssue(issue.agentId, issue.id, { assignedThreadId: threadId }).catch(() => undefined);

/** Issues assigned to the Captain or to anyone on its Crew. */
function useCaptainIssues(threadId: ThreadId): ReadonlyArray<AgentIssue> {
  const issues = useWorkspaceSelector((state) => state.issues);
  const threads = useWorkspaceSelector((state) => state.threads);
  const owners = new Set<string>([threadId, ...crewOf(threads, threadId).map(({ id }) => id)]);
  return issues.filter(
    ({ assignedThreadId }) => assignedThreadId !== undefined && owners.has(assignedThreadId),
  );
}
