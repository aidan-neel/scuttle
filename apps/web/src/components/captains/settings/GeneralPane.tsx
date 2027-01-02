import { Lock as LockIcon, Users as UsersIcon } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { DialogSettingRow } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import type { CaptainDraft } from "./captainDraft.ts";
import type { CaptainDraftState } from "./useCaptainDraft.ts";
import { SettingField } from "./SettingRows.tsx";

const VISIBILITY = [
  { value: "private", label: "Private", icon: <Icon icon={LockIcon} /> },
  { value: "shared", label: "Shared", icon: <Icon icon={UsersIcon} /> },
] as const;

export type DraftPaneProps = Pick<CaptainDraftState, "draft" | "invalid" | "edit">;

export function GeneralPane({
  draft,
  invalid,
  edit,
  environment,
}: DraftPaneProps & { readonly environment: ReactNode }) {
  const field = (key: "alias" | "budget" | "turns" | "crew") => ({
    value: draft[key],
    invalid: invalid.has(key),
    onChange: (text: string) => edit({ [key]: text } satisfies Partial<CaptainDraft>),
  });

  return (
    <>
      <DialogSettingRow label="Alias">
        <SettingField
          label="Alias"
          plain
          placeholder="@rook"
          {...field("alias")}
          className="w-50"
        />
      </DialogSettingRow>
      {environment && <DialogSettingRow label="Environment">{environment}</DialogSettingRow>}
      <DialogSettingRow label="Visibility">
        <Picker
          label="Visibility"
          variant="field"
          value={draft.visibility}
          options={VISIBILITY}
          onValueChange={(visibility) => edit({ visibility })}
        />
      </DialogSettingRow>
      <DialogSettingRow label="Budget">
        <SettingField
          label="Budget in US dollars"
          numeric
          prefix="$"
          placeholder="No cap"
          {...field("budget")}
          className="w-28"
        />
      </DialogSettingRow>
      <DialogSettingRow label="Turns">
        <SettingField
          label="Turns"
          numeric
          placeholder="No cap"
          {...field("turns")}
          className="w-28"
        />
      </DialogSettingRow>
      <DialogSettingRow label="Crew at once">
        <SettingField label="Crew at once" numeric {...field("crew")} className="w-28" />
      </DialogSettingRow>
    </>
  );
}
