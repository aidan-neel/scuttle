import type {
  CaptainFacet,
  CaptainLimits,
  ModelSelection,
  UpdateCaptainRequest,
} from "@scuttle/contracts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { AvatarField } from "./AvatarField.tsx";
import { type CaptainModelOption, modelKey, withSavedModels } from "./captainModels.ts";
import { CommitField } from "./CommitField.tsx";
import { EmptyRow, PaneFrame, SettingRow, SettingsGroup } from "./PaneFrame.tsx";

const DESCRIPTION_MAX = 140;
const ALLOWED_MODELS_MAX = 32;
const ALIAS = /^@?[a-z0-9][a-z0-9_-]*$/i;
const WHOLE = /^\d{1,6}$/;
const MONEY = /^\d{1,7}(\.\d{1,2})?$/;

const VISIBILITY = [
  { value: "private", label: "Private" },
  { value: "shared", label: "Shared" },
] as const;

export interface CaptainPaneProps {
  readonly captain: CaptainFacet;
  readonly onUpdate: (patch: UpdateCaptainRequest) => void;
  readonly onClose: () => void;
}

export function IdentityPane({ captain, onUpdate, onClose }: CaptainPaneProps) {
  return (
    <PaneFrame title="Identity" onClose={onClose}>
      <SettingsGroup>
        <SettingRow label="Name">
          <CommitField
            label="Name"
            value={captain.name}
            accept={(text) => text !== ""}
            onCommit={(name) => onUpdate({ name })}
            className="w-74"
          />
        </SettingRow>
        <SettingRow label="Avatar" align="start">
          <AvatarField avatar={captain.avatar} onChange={(avatar) => onUpdate({ avatar })} />
        </SettingRow>
        <SettingRow label="Description" align="start">
          <CommitField
            label="Description"
            rows={3}
            maxLength={DESCRIPTION_MAX}
            value={captain.description ?? ""}
            accept={(text) => text.length <= DESCRIPTION_MAX}
            placeholder="What it looks after"
            onCommit={(text) => onUpdate({ description: text || null })}
            className="w-74"
          />
        </SettingRow>
        <SettingRow label="Alias">
          <CommitField
            label="Alias"
            prefix="@"
            value={captain.alias ?? ""}
            accept={(text) => text === "" || ALIAS.test(text)}
            placeholder="rook"
            onCommit={(text) => onUpdate({ alias: text.replace(/^@/, "") || null })}
            className="w-74"
          />
        </SettingRow>
        <SettingRow label="Visibility">
          <SegmentedControl
            label="Visibility"
            value={captain.visibility}
            options={VISIBILITY}
            onValueChange={(visibility) => onUpdate({ visibility })}
            className="w-74"
          />
        </SettingRow>
      </SettingsGroup>
    </PaneFrame>
  );
}

export function LimitsPane({
  captain,
  models,
  onUpdate,
  onClose,
}: CaptainPaneProps & { readonly models: ReadonlyArray<CaptainModelOption> }) {
  const { limits } = captain;
  const patch = (next: Partial<CaptainLimits>) => onUpdate({ limits: { ...limits, ...next } });

  return (
    <PaneFrame title="Limits" onClose={onClose}>
      <SettingsGroup>
        <SettingRow label="Budget cap">
          <CommitField
            label="Budget cap in US dollars"
            numeric
            prefix="$"
            value={limits.maxBudgetUsd === null ? "" : String(limits.maxBudgetUsd)}
            accept={(text) => text === "" || MONEY.test(text)}
            placeholder="No cap"
            onCommit={(text) => patch({ maxBudgetUsd: text === "" ? null : Number(text) })}
            className="w-28"
          />
        </SettingRow>
        <SettingRow label="Max turns">
          <CommitField
            label="Max turns"
            numeric
            value={limits.maxTurns === null ? "" : String(limits.maxTurns)}
            accept={(text) => text === "" || WHOLE.test(text)}
            placeholder="No cap"
            onCommit={(text) => patch({ maxTurns: text === "" ? null : Number(text) })}
            className="w-28"
          />
        </SettingRow>
        <SettingRow label="Max concurrent Crew">
          <CommitField
            label="Max concurrent Crew"
            numeric
            value={String(limits.maxConcurrentCrew)}
            accept={(text) => WHOLE.test(text)}
            onCommit={(text) => patch({ maxConcurrentCrew: Number(text) })}
            className="w-28"
          />
        </SettingRow>
      </SettingsGroup>
      <AllowedModels
        allowed={limits.allowedModels}
        models={models}
        onChange={(allowedModels) => patch({ allowedModels })}
      />
    </PaneFrame>
  );
}

/** An empty allowlist means every model, so the last allowed one can't be switched off alone. */
function AllowedModels({
  allowed,
  models,
  onChange,
}: {
  readonly allowed: ReadonlyArray<ModelSelection>;
  readonly models: ReadonlyArray<CaptainModelOption>;
  readonly onChange: (allowed: ReadonlyArray<ModelSelection>) => void;
}) {
  const options = withSavedModels(models, allowed);
  const keys = new Set(allowed.map(modelKey));
  const any = allowed.length === 0;
  const full = allowed.length >= ALLOWED_MODELS_MAX;

  const toggle = (selection: ModelSelection, on: boolean) =>
    onChange(
      on
        ? [...allowed, selection]
        : allowed.filter((model) => modelKey(model) !== modelKey(selection)),
    );

  return (
    <SettingsGroup
      title="Allowed models"
      {...(any ? {} : { detail: `${allowed.length} of ${options.length}` })}
    >
      {options.length === 0 ? (
        <EmptyRow>No models yet</EmptyRow>
      ) : (
        <SettingRow label="Any model">
          <Switch
            aria-label="Any model"
            checked={any}
            onCheckedChange={(on) =>
              onChange(
                on ? [] : options.slice(0, ALLOWED_MODELS_MAX).map((option) => option.selection),
              )
            }
          />
        </SettingRow>
      )}
      {!any &&
        options.map(({ selection, label }) => {
          const key = modelKey(selection);
          const on = keys.has(key);
          return (
            <SettingRow
              key={key}
              label={label}
              leading={<BrandLogo brand={selection.providerKind} className="size-4" />}
            >
              <Switch
                aria-label={label}
                checked={on}
                disabled={on ? allowed.length === 1 : full}
                onCheckedChange={(next) => toggle(selection, next)}
              />
            </SettingRow>
          );
        })}
    </SettingsGroup>
  );
}
