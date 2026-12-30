import { Plus as PlusIcon } from "@mynaui/icons-react";
import { EnvironmentPicker } from "@/components/environment/EnvironmentPicker.tsx";
import { useLinkedEnvironments } from "@/components/environment/linkedEnvironments.ts";
import {
  NO_PROJECT_VALUE,
  projectPickerOptions,
  RUNTIMES,
} from "@/components/home/ComposerContextBar.tsx";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { DialogSettingRow, DialogSettings } from "@/components/ui/DialogShell.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import type { CreateAgentDraft } from "./useCreateAgentDraft.ts";

interface CreateAgentSettingsProps {
  readonly draft: CreateAgentDraft;
  readonly onAddFolder: () => void;
  readonly onOpenSettings: () => void;
}

/** Where the new agent works and what it runs on. */
export function CreateAgentSettings({
  draft,
  onAddFolder,
  onOpenSettings,
}: CreateAgentSettingsProps) {
  const placed = draft.kind === "lead";
  const [linked] = useLinkedEnvironments(placed);
  const hasEnvironmentChoice =
    placed &&
    (draft.environment !== null || (linked.kind === "ready" && linked.environments.length > 0));

  return (
    <DialogSettings className="pb-1.5">
      {placed && (
        <DialogSettingRow label="Project">
          <Picker
            label="Project"
            value={draft.project?.id ?? NO_PROJECT_VALUE}
            options={projectPickerOptions(draft.projects, "size-3.5")}
            onValueChange={draft.setProject}
            action={{ label: "Add folder…", icon: PlusIcon, onSelect: onAddFolder }}
            variant="field"
            className="max-w-64"
          />
        </DialogSettingRow>
      )}
      {hasEnvironmentChoice && (
        <DialogSettingRow label="Default environment">
          <EnvironmentPicker
            value={draft.environment}
            onValueChange={draft.setEnvironment}
            linked={linked}
            onOpenSettings={onOpenSettings}
            className="max-w-64"
          />
        </DialogSettingRow>
      )}
      {draft.canUseWorktree && (
        <DialogSettingRow label="Runtime">
          <Picker
            label="Runtime"
            value={draft.runtime}
            options={RUNTIMES}
            onValueChange={draft.setRuntime}
            variant="field"
          />
        </DialogSettingRow>
      )}
      <DialogSettingRow label="Model">
        <ModelPicker
          providers={draft.providers}
          selection={draft.modelSelection}
          onChange={draft.setModel}
          variant="field"
        />
      </DialogSettingRow>
    </DialogSettings>
  );
}
