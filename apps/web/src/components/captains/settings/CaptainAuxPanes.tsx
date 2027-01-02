import {
  CheckCircle as CheckCircleIcon,
  Circle as CircleIcon,
  CircleDashed as CircleDashedIcon,
  Plus as PlusIcon,
} from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogSettingRow } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { EmptyRow, ItemRow, SettingsGroup } from "./SettingRows.tsx";

const CHECK_INS: ReadonlyArray<readonly [minutes: number, label: string]> = [
  [15, "Every 15 min"],
  [30, "Every 30 min"],
  [60, "Hourly"],
  [240, "Every 4 hours"],
  [1440, "Daily"],
];
const OFF = "off";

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
    <ItemRow key={item.id} label={item.name} detail={item.detail}>
      <Switch
        aria-label={item.name}
        checked={item.enabled}
        onCheckedChange={(enabled) => onToggle(item.id, enabled)}
      />
    </ItemRow>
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
  items,
  onToggle,
  onAdd,
  checkIn,
  onCheckInChange,
}: AutomationsPaneData & {
  readonly checkIn: number | null;
  readonly onCheckInChange: (minutes: number | null) => void;
}) {
  const options = [
    { value: OFF, label: "Off" },
    ...CHECK_INS.map(([minutes, label]) => ({ value: String(minutes), label })),
  ];
  if (checkIn !== null && !CHECK_INS.some(([minutes]) => minutes === checkIn)) {
    options.push({ value: String(checkIn), label: `Every ${checkIn} min` });
  }

  return (
    <>
      <DialogSettingRow label="Check in">
        <Picker
          label="Check in"
          variant="field"
          value={checkIn === null ? OFF : String(checkIn)}
          options={options}
          onValueChange={(next) => onCheckInChange(next === OFF ? null : Number(next))}
        />
      </DialogSettingRow>
      <SettingsGroup
        title="Automations"
        action={<AddButton label="New automation" onClick={onAdd} />}
      >
        <ToggleRows items={items} empty="No automations yet" onToggle={onToggle} />
      </SettingsGroup>
    </>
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
}: SkillsMcpPaneData) {
  return (
    <>
      <SettingsGroup title="Skills">
        <ToggleRows items={skills} empty="No skills yet" onToggle={onToggleSkill} />
      </SettingsGroup>
      <SettingsGroup title="MCP servers">
        <ToggleRows items={servers} empty="No servers yet" onToggle={onToggleServer} />
      </SettingsGroup>
    </>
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

export function IssuesPane({ items, onOpen, onAdd }: IssuesPaneData) {
  return (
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
            className="-mx-2.5 flex h-9 cursor-pointer items-center gap-2.5 rounded-row px-2.5 text-left outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-focus"
          >
            <Icon icon={status.icon} label={status.label} className={`size-4 ${status.tone}`} />
            <span className="min-w-0 flex-1 truncate text-label text-fg">{issue.title}</span>
            <span className="type-mono-label shrink-0 text-fg-faint">{issue.key}</span>
          </button>
        );
      })}
    </SettingsGroup>
  );
}
