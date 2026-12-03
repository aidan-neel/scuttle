import { Menu } from "@base-ui/react/menu";
import { ChevronDown as ChevronDownIcon, CogOne as CogIcon } from "@mynaui/icons-react";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MenuGroup,
  MenuPopup,
  MenuRadioItem,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils";
import {
  choiceFor,
  DEFAULT_MICROPHONE_ID,
  listedIdOf,
  type MicrophoneInventory,
  microphoneName,
  microphoneNote,
  type SelectedMicrophone,
  SYSTEM_DEFAULT,
} from "@/speech/microphoneModel.ts";
import {
  refreshMicrophones,
  revealMicrophones,
  saveMicrophone,
  useSelectedMicrophone,
} from "@/speech/microphones.ts";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";

function MenuNote({ children }: { readonly children: ReactNode }) {
  return (
    <Menu.Item
      disabled
      closeOnClick={false}
      className="max-w-64 px-2 py-1 text-meta text-fg-muted outline-none"
    >
      {children}
    </Menu.Item>
  );
}

function MicrophoneNotes({
  inventory,
  selected,
}: {
  readonly inventory: MicrophoneInventory;
  readonly selected: SelectedMicrophone;
}) {
  const note = microphoneNote(inventory, selected);
  switch (note?.kind) {
    case undefined:
      return null;
    case "denied":
      return <MenuNote>Microphone access is blocked. Allow it in your browser settings.</MenuNote>;
    case "none":
      return <MenuNote>No microphone connected.</MenuNote>;
    case "missing":
      return <MenuNote>{note.label} isn’t available. Using the system default.</MenuNote>;
    case "allow":
      return (
        <Menu.Item
          closeOnClick={false}
          className={MENU_ITEM_CLASS}
          onClick={() => void revealMicrophones()}
        >
          Allow access to list microphones
        </Menu.Item>
      );
  }
}

export function MicrophoneMenu({
  composerVoice,
  disabled,
}: {
  readonly composerVoice: ComposerVoice;
  readonly disabled: boolean;
}) {
  const { voice, dictating } = composerVoice;
  const navigate = useNavigate();
  const { inventory, selected } = useSelectedMicrophone(
    voice?.snapshot.settings.microphoneId ?? DEFAULT_MICROPHONE_ID,
  );
  if (voice === null) return null;
  const label = `Microphone: ${microphoneName(selected)}${selected.kind === "missing" ? " (not available)" : ""}`;

  return (
    <Menu.Root
      onOpenChange={(open) => {
        if (open) void refreshMicrophones();
      }}
    >
      <Tooltip content={label}>
        <Menu.Trigger
          aria-label={label}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          className={buttonClass(
            "ghost",
            "icon",
            cn(
              "w-4.5 data-popup-open:bg-(--wash) pointer-coarse:w-7",
              dictating && "@max-sm/composer:hidden",
            ),
          )}
        >
          <Icon icon={ChevronDownIcon} className="size-[0.8125rem] text-fg-muted" />
        </Menu.Trigger>
      </Tooltip>
      <MenuPopup
        label="Microphone"
        side="top"
        align="end"
        className="max-w-[min(20rem,calc(100vw-2rem))]"
      >
        <Menu.RadioGroup
          value={listedIdOf(selected)}
          onValueChange={(next: unknown) => {
            const choice = typeof next === "string" ? choiceFor(next, inventory) : null;
            if (choice === null) return;
            saveMicrophone(choice);
            voice.controller.switchMicrophone();
          }}
        >
          <MenuGroup label="Microphone">
            <MenuRadioItem value={DEFAULT_MICROPHONE_ID}>
              <span className="shrink-0">{SYSTEM_DEFAULT}</span>
              {inventory.defaultLabel !== null && (
                <span className="min-w-0 truncate text-fg-muted" title={inventory.defaultLabel}>
                  {inventory.defaultLabel}
                </span>
              )}
            </MenuRadioItem>
            {inventory.devices.map((device) => (
              <MenuRadioItem key={device.id} value={device.id}>
                <span className="min-w-0 truncate" title={device.label}>
                  {device.label}
                </span>
              </MenuRadioItem>
            ))}
          </MenuGroup>
        </Menu.RadioGroup>
        <MicrophoneNotes inventory={inventory} selected={selected} />
        <MenuSeparator />
        <Menu.Item
          className={MENU_ITEM_CLASS}
          onClick={() => void navigate({ to: "/settings/$section", params: { section: "voice" } })}
        >
          <Icon icon={CogIcon} className="text-fg-muted" />
          Voice settings
        </Menu.Item>
      </MenuPopup>
    </Menu.Root>
  );
}
