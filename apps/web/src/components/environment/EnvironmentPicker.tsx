import { Menu } from "@base-ui/react/menu";
import {
  Link as LinkIcon,
  Monitor as MonitorIcon,
  Servers as ServersIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { EnvironmentBinding, LinkedEnvironment } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import { environmentPlatform } from "@/components/settings/cloudFormat.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MenuGroup,
  MenuPopup,
  MenuRadioItem,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import {
  PillChevron,
  PillLabel,
  type PickerVariant,
  pillTriggerClass,
} from "@/components/ui/Picker.tsx";
import { useComposerReturnFocus } from "@/lib/composerFocus.ts";
import { ON_DEMAND_LABEL } from "@/lib/fleet.tsx";
import { cn } from "@/lib/utils";
import { bindingLabel, remoteEnvironments } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";
import {
  type LinkedEnvironments,
  linkedList,
  linkSettingsSection,
  warmLinkedEnvironments,
} from "./linkedEnvironments.ts";

const LOCAL_VALUE = "";

/** A short line after the machine name, with the full sentence at the top of the menu. */
export interface EnvironmentPickerNote {
  readonly tone: "pending" | "error";
  readonly text: string;
  readonly detail: string;
  readonly action: { readonly label: string; readonly onSelect: () => void };
}

const linkHint = (state: LinkedEnvironments): string | null => {
  if (state.kind === "signed-out") return "Sign in to Scuttle Connect to add a machine";
  if (state.kind === "ready") return "Link another machine…";
  if (state.kind === "error") return state.message;

  return null;
};

function EnvironmentOption({ environment }: { readonly environment: LinkedEnvironment }) {
  return (
    <>
      <span className="grid size-[0.9375rem] shrink-0 place-items-center">
        <EnvironmentStatusDot status={environment.status} />
      </span>
      <span className="min-w-0 flex-1 truncate leading-[1.125rem]">{environment.name}</span>
      <span className="shrink-0 pl-3 text-meta text-fg-faint">
        {environmentPlatform(environment)}
        {environment.status === "offline" && " · Offline"}
        {environment.status === "idle" && ` · ${ON_DEMAND_LABEL}`}
        {environment.status === "online" && <span className="sr-only"> · Online</span>}
      </span>
    </>
  );
}

export function EnvironmentPicker({
  value,
  onValueChange,
  linked,
  onOpenSettings,
  variant = "field",
  side = "bottom",
  align = "end",
  marker = "icon",
  disabled = false,
  note = null,
  className,
  labelClassName,
}: {
  readonly value: EnvironmentBinding | null;
  readonly onValueChange: (value: EnvironmentBinding | null) => void;
  readonly linked: LinkedEnvironments;
  /** Closes the dialog that holds the picker before Settings opens. */
  readonly onOpenSettings: () => void;
  readonly variant?: Extract<PickerVariant, "field" | "ghost" | "bare" | "tray">;
  readonly side?: "top" | "bottom";
  readonly align?: "start" | "end";
  /** `status` puts a status dot before This machine too, where a computer icon would repeat. */
  readonly marker?: "icon" | "status";
  readonly disabled?: boolean;
  readonly note?: EnvironmentPickerNote | null;
  readonly className?: string;
  readonly labelClassName?: string;
}) {
  const navigate = useNavigate();
  const machine = useLocalMachine();
  const environments = remoteEnvironments(machine, linkedList(linked));
  const local = value === null;
  const selected = environments.find((environment) => environment.id === value?.id);
  const label = bindingLabel(machine, value);
  const LocalIcon = machine.viewerIsHere ? MonitorIcon : ServersIcon;
  const hint = linkHint(linked);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const finalFocus = useComposerReturnFocus(popupRef);

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`Environment: ${label}${note === null ? "" : `, ${note.text}`}`}
        disabled={disabled}
        className={pillTriggerClass(className, variant)}
        onPointerEnter={warmLinkedEnvironments}
        onPointerDown={warmLinkedEnvironments}
        onFocus={warmLinkedEnvironments}
      >
        {local && marker === "icon" ? (
          <Icon icon={LocalIcon} />
        ) : (
          <span className="grid size-[0.9375rem] shrink-0 place-items-center">
            <EnvironmentStatusDot status={local ? "online" : (selected?.status ?? "offline")} />
          </span>
        )}
        <PillLabel className={labelClassName}>{label}</PillLabel>
        {note !== null && (
          <span
            title={note.detail}
            className={cn(
              "shrink-0 text-meta leading-[1.125rem]",
              note.tone === "error" ? "text-danger" : "text-fg-faint",
              labelClassName,
            )}
          >
            {note.text}
          </span>
        )}
        {variant !== "tray" && <PillChevron />}
      </Menu.Trigger>
      <MenuPopup
        label="Environment"
        side={side}
        align={align}
        popupRef={popupRef}
        finalFocus={finalFocus}
        className="w-80 max-w-[calc(100vw-2rem)]"
      >
        {note !== null && (
          <>
            <p
              className={cn(
                "px-2 pt-1 pb-1.5 text-label text-pretty",
                note.tone === "error" ? "text-danger" : "text-fg-muted",
              )}
            >
              {note.detail}
            </p>
            <Menu.Item className={MENU_ITEM_CLASS} onClick={note.action.onSelect}>
              <Icon icon={XIcon} className="text-fg-muted" />
              <span className="min-w-0 flex-1 truncate">{note.action.label}</span>
            </Menu.Item>
            <MenuSeparator />
          </>
        )}
        <Menu.RadioGroup
          value={value?.id ?? LOCAL_VALUE}
          onValueChange={(next: unknown) => {
            const picked = environments.find((environment) => environment.id === next);
            onValueChange(picked === undefined ? null : { id: picked.id, name: picked.name });
          }}
        >
          <MenuRadioItem value={LOCAL_VALUE}>
            <Icon icon={LocalIcon} className="text-fg-muted" />
            <span className="min-w-0 flex-1 truncate leading-[1.125rem]">{machine.label}</span>
            {machine.detail !== null && (
              <span className="shrink-0 pl-3 text-meta text-fg-faint">{machine.detail}</span>
            )}
          </MenuRadioItem>
          {environments.length > 0 && (
            <>
              <MenuSeparator />
              <MenuGroup label="Linked machines">
                {environments.map((environment) => (
                  <MenuRadioItem key={environment.id} value={environment.id}>
                    <EnvironmentOption environment={environment} />
                  </MenuRadioItem>
                ))}
              </MenuGroup>
            </>
          )}
        </Menu.RadioGroup>
        {linked.kind === "loading" && (
          <p className="px-2 pt-1.5 pb-1 text-meta text-fg-faint">Checking linked machines…</p>
        )}
        {hint !== null && (
          <>
            <MenuSeparator />
            <Menu.Item
              className={MENU_ITEM_CLASS}
              onClick={() => {
                onOpenSettings();
                void navigate({
                  to: "/settings/$section",
                  params: { section: linkSettingsSection(linked) },
                });
              }}
            >
              <Icon icon={LinkIcon} className="text-fg-muted" />
              <span className="min-w-0 flex-1 truncate">{hint}</span>
            </Menu.Item>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
