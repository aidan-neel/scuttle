import { Check as CheckIcon, Copy as CopyIcon } from "@mynaui/icons-react";
import type {
  SkillsHubConfig,
  SkillsHubStatus,
  UpdateSkillsHubConfigInput,
} from "@scuttle/contracts";
import { useState } from "react";
import {
  PickerRow,
  SettingsGroup,
  SettingsRow,
  SwitchRow,
  TextField,
} from "@/components/settings/primitives.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

const MODE_OPTIONS: ReadonlyArray<{
  readonly value: SkillsHubConfig["mode"];
  readonly label: string;
}> = [
  { value: "local-hub", label: "Share from this machine" },
  { value: "remote-hub", label: "Follow another machine" },
];

interface HubGroupProps {
  readonly status: SkillsHubStatus;
  readonly skillCount: number;
  readonly busy: boolean;
  readonly onUpdateConfig: (input: UpdateSkillsHubConfigInput) => Promise<boolean>;
  readonly onReplaceLocalEdits: () => Promise<unknown>;
}

export function HubGroup({
  status,
  skillCount,
  busy,
  onUpdateConfig,
  onReplaceLocalEdits,
}: HubGroupProps) {
  const { config, localEdits, personalSkillCount } = status;
  const [replacing, setReplacing] = useState(false);

  return (
    <SettingsGroup title="Machines">
      <PickerRow
        title="Personal skills"
        description={`${personalSkillCount} personal, ${skillCount} total`}
        value={config.mode}
        options={MODE_OPTIONS}
        disabled={busy}
        onValueChange={(mode) => void onUpdateConfig({ mode })}
      />
      {config.mode === "local-hub" ? (
        <ShareAddressRow />
      ) : (
        <HubUrlRow
          key={config.hubUrl}
          hubUrl={config.hubUrl}
          busy={busy}
          onSave={(hubUrl) => void onUpdateConfig({ hubUrl })}
        />
      )}
      <SwitchRow
        title="Auto-sync"
        checked={config.autoSync}
        disabled={busy}
        onCheckedChange={(autoSync) => void onUpdateConfig({ autoSync })}
      />
      {config.mode === "remote-hub" && localEdits.length > 0 && (
        <SettingsRow
          title="Edited on this machine"
          description={localEdits.map((id) => `/${id}`).join(", ")}
          control={
            <Button variant="secondary" disabled={busy} onClick={() => setReplacing(true)}>
              Use shared version
            </Button>
          }
        />
      )}
      <ConfirmDialog
        open={replacing}
        onOpenChange={setReplacing}
        title="Replace your edits?"
        description="The shared version overwrites the skills you edited on this machine."
        confirmLabel="Replace"
        onConfirm={async () => {
          await onReplaceLocalEdits();
        }}
      />
    </SettingsGroup>
  );
}

function ShareAddressRow() {
  const [copied, setCopied] = useState(false);
  const address = `${window.location.origin}/api/skills-hub/bundle`;

  const copy = () => {
    void navigator.clipboard.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <SettingsRow
      title="Address for other machines"
      description={<span className="break-all select-text">{address}</span>}
      control={
        <Button variant="secondary" onClick={copy}>
          <Icon icon={copied ? CheckIcon : CopyIcon} />
          {copied ? "Copied" : "Copy"}
        </Button>
      }
    />
  );
}

function HubUrlRow({
  hubUrl,
  busy,
  onSave,
}: {
  readonly hubUrl: string;
  readonly busy: boolean;
  readonly onSave: (hubUrl: string) => void;
}) {
  const [draft, setDraft] = useState(hubUrl);
  const changed = draft.trim() !== hubUrl;

  return (
    <SettingsRow
      title="Address to follow"
      control={
        <div className="flex items-center gap-2">
          <TextField
            value={draft}
            onChange={setDraft}
            onEnter={() => changed && onSave(draft)}
            label="Address to follow"
            placeholder="http://studio.local:4310"
            mono={false}
          />
          <Button variant="secondary" disabled={busy || !changed} onClick={() => onSave(draft)}>
            Save
          </Button>
        </div>
      }
    />
  );
}
