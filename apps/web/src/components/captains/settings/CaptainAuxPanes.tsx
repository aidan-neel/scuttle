import type { CaptainFacet, ModelSelection } from "@scuttle/contracts";
import {
  CheckCircle as CheckCircleIcon,
  Circle as CircleIcon,
  CircleDashed as CircleDashedIcon,
  Plus as PlusIcon,
} from "@mynaui/icons-react";
import { useState } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { type CaptainModelOption, modelKey, withSavedModels } from "./captainModels.ts";
import type { CaptainPaneProps } from "./IdentityLimitsPanes.tsx";
import { EmptyRow, PaneFrame, SettingRow, SettingsGroup } from "./PaneFrame.tsx";

const CHECK_INS: ReadonlyArray<readonly [minutes: number, label: string]> = [
  [15, "Every 15 min"],
  [30, "Every 30 min"],
  [60, "Hourly"],
  [240, "Every 4 hours"],
  [1440, "Daily"],
];
const OFF = "off";
const DEFAULT_MODEL = "default";

export interface CaptainToggleItem {
  readonly id: string;
  readonly name: string;
  readonly detail: string | null;
  readonly enabled: boolean;
}

export interface AutomationsPaneData {
  readonly items: ReadonlyArray<CaptainToggleItem>;
  readonly onToggle: (id: string, enabled: boolean) => void;
  readonly onAdd: () => void;
}

function ToggleRows({
  items,
  empty,
  onToggle,
}: {
  readonly items: ReadonlyArray<CaptainToggleItem>;
  readonly empty: string;
  readonly onToggle: (id: string, enabled: boolean) => void;
}) {
  if (items.length === 0) return <EmptyRow>{empty}</EmptyRow>;
  return items.map((item) => (
    <SettingRow key={item.id} label={item.name} detail={item.detail}>
      <Switch
        aria-label={item.name}
        checked={item.enabled}
        onCheckedChange={(enabled) => onToggle(item.id, enabled)}
      />
    </SettingRow>
  ));
}

function AddButton({ label, onClick }: { readonly label: string; readonly onClick: () => void }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
      <Icon icon={PlusIcon} />
    </Button>
  );
}

export function AutomationsPane({
  captain,
  onUpdate,
  onClose,
  automations,
}: CaptainPaneProps & { readonly automations: AutomationsPaneData }) {
  const interval = captain.checkInIntervalMinutes;
  const options = [
    { value: OFF, label: "Off" },
    ...CHECK_INS.map(([minutes, label]) => ({ value: String(minutes), label })),
  ];
  if (interval !== null && !CHECK_INS.some(([minutes]) => minutes === interval)) {
    options.push({ value: String(interval), label: `Every ${interval} min` });
  }

  return (
    <PaneFrame title="Automations" onClose={onClose}>
      <SettingsGroup>
        <SettingRow label="Check in">
          <Picker
            label="Check in"
            variant="field"
            value={interval === null ? OFF : String(interval)}
            options={options}
            onValueChange={(next) =>
              onUpdate({ checkInIntervalMinutes: next === OFF ? null : Number(next) })
            }
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup
        title="Automations"
        action={<AddButton label="New automation" onClick={automations.onAdd} />}
      >
        <ToggleRows
          items={automations.items}
          empty="No automations yet"
          onToggle={automations.onToggle}
        />
      </SettingsGroup>
    </PaneFrame>
  );
}

const SEAT_GROUPS = [
  {
    title: "Tiers",
    seats: [
      ["medium", "Medium"],
      ["high", "High"],
      ["ultra", "Ultra"],
    ],
  },
  {
    title: "Roles",
    seats: [
      ["coding", "Coding"],
      ["design", "Design"],
      ["debugging", "Debugging"],
      ["review", "Review"],
      ["ml", "ML"],
      ["fast", "Fast"],
    ],
  },
] as const;

export function ModelsPane({
  captain,
  models,
  onUpdate,
  onClose,
}: CaptainPaneProps & { readonly models: ReadonlyArray<CaptainModelOption> }) {
  const stack = captain.defaultModelStack;
  const saved = SEAT_GROUPS.flatMap(({ seats }) => seats.map(([seat]) => stack[seat])).filter(
    (selection): selection is ModelSelection => selection !== undefined,
  );
  const choices = withSavedModels(models, saved);
  const options = [
    { value: DEFAULT_MODEL, label: "Default" },
    ...choices.map(({ selection, label }) => ({
      value: modelKey(selection),
      label,
      icon: <BrandLogo brand={selection.providerKind} className="size-3.5" />,
    })),
  ];

  const setSeat = (seat: keyof CaptainFacet["defaultModelStack"], value: string) => {
    const { [seat]: _previous, ...rest } = stack;
    const picked = choices.find(({ selection }) => modelKey(selection) === value)?.selection;
    onUpdate({ defaultModelStack: picked === undefined ? rest : { ...rest, [seat]: picked } });
  };

  return (
    <PaneFrame title="Models" onClose={onClose}>
      {SEAT_GROUPS.map(({ title, seats }) => (
        <SettingsGroup key={title} title={title}>
          {seats.map(([seat, label]) => {
            const selection = stack[seat];
            return (
              <SettingRow key={seat} label={label}>
                <Picker
                  label={label}
                  variant="field"
                  value={selection === undefined ? DEFAULT_MODEL : modelKey(selection)}
                  options={options}
                  onValueChange={(value) => setSeat(seat, value)}
                  className="max-w-60"
                />
              </SettingRow>
            );
          })}
        </SettingsGroup>
      ))}
    </PaneFrame>
  );
}

export interface SkillsMcpPaneData {
  readonly skills: ReadonlyArray<CaptainToggleItem>;
  readonly servers: ReadonlyArray<CaptainToggleItem>;
  readonly onToggleSkill: (id: string, enabled: boolean) => void;
  readonly onToggleServer: (id: string, enabled: boolean) => void;
}

export function SkillsMcpPane({
  skills,
  servers,
  onToggleSkill,
  onToggleServer,
  onClose,
}: SkillsMcpPaneData & { readonly onClose: () => void }) {
  return (
    <PaneFrame title="Skills & MCP" onClose={onClose}>
      <SettingsGroup title="Skills">
        <ToggleRows items={skills} empty="No skills yet" onToggle={onToggleSkill} />
      </SettingsGroup>
      <SettingsGroup title="MCP servers">
        <ToggleRows items={servers} empty="No servers yet" onToggle={onToggleServer} />
      </SettingsGroup>
    </PaneFrame>
  );
}

export interface CaptainIssue {
  readonly id: string;
  readonly key: string;
  readonly title: string;
  readonly status: "open" | "started" | "done";
}

export interface IssuesPaneData {
  readonly items: ReadonlyArray<CaptainIssue>;
  readonly onOpen: (id: string) => void;
  readonly onAdd: () => void;
}

const ISSUE_STATUS = {
  open: { icon: CircleIcon, label: "Open", tone: "text-fg-muted" },
  started: { icon: CircleDashedIcon, label: "In progress", tone: "text-fg-secondary" },
  done: { icon: CheckCircleIcon, label: "Done", tone: "text-success" },
} as const;

export function IssuesPane({
  items,
  onOpen,
  onAdd,
  onClose,
}: IssuesPaneData & { readonly onClose: () => void }) {
  return (
    <PaneFrame title="Issues" onClose={onClose}>
      <SettingsGroup title="Assigned" action={<AddButton label="New issue" onClick={onAdd} />}>
        {items.length === 0 && <EmptyRow>No issues yet</EmptyRow>}
        {items.map((issue) => {
          const status = ISSUE_STATUS[issue.status];
          return (
            <button
              key={issue.id}
              type="button"
              tabIndex={0}
              onClick={() => onOpen(issue.id)}
              className="mx-1 flex h-9 cursor-pointer items-center gap-2.5 rounded-row px-2.5 text-left outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-focus"
            >
              <Icon icon={status.icon} label={status.label} className={`size-4 ${status.tone}`} />
              <span className="min-w-0 flex-1 truncate text-label text-fg">{issue.title}</span>
              <span className="type-mono-label shrink-0 text-fg-faint">{issue.key}</span>
            </button>
          );
        })}
      </SettingsGroup>
    </PaneFrame>
  );
}

export interface DangerPaneData {
  readonly onDemote: () => Promise<void> | void;
  readonly onArchive: () => Promise<void> | void;
}

export function DangerPane({
  name,
  onDemote,
  onArchive,
  onClose,
}: DangerPaneData & { readonly name: string; readonly onClose: () => void }) {
  const [confirming, setConfirming] = useState<"demote" | "archive" | null>(null);
  const close = () => setConfirming(null);

  return (
    <PaneFrame title="Danger" onClose={onClose}>
      <SettingsGroup>
        <SettingRow label="Demote to thread">
          <Button variant="destructive" size="dialog" onClick={() => setConfirming("demote")}>
            Demote
          </Button>
        </SettingRow>
        <SettingRow label="Archive Captain">
          <Button variant="destructive" size="dialog" onClick={() => setConfirming("archive")}>
            Archive
          </Button>
        </SettingRow>
      </SettingsGroup>
      <ConfirmDialog
        open={confirming === "demote"}
        onOpenChange={close}
        title={`Demote ${name}?`}
        description="Its Crew become separate threads, and its limits and models are deleted. The chat stays."
        confirmLabel="Demote"
        onConfirm={onDemote}
      />
      <ConfirmDialog
        open={confirming === "archive"}
        onOpenChange={close}
        title={`Archive ${name}?`}
        description="The Captain and its chat leave the sidebar."
        confirmLabel="Archive"
        onConfirm={onArchive}
      />
    </PaneFrame>
  );
}
