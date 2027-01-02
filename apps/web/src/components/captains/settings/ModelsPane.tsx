import type { ModelSelection } from "@scuttle/contracts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { DialogSettingRow } from "@/components/ui/DialogShell.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import type { CaptainDraft } from "./captainDraft.ts";
import { type CaptainModelOption, modelKey, withSavedModels } from "./captainModels.ts";
import type { DraftPaneProps } from "./GeneralPane.tsx";
import { EmptyRow, ItemRow, SettingsGroup } from "./SettingRows.tsx";

const ALLOWED_MODELS_MAX = 32;
const DEFAULT_MODEL = "default";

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
  draft,
  edit,
  models,
}: Omit<DraftPaneProps, "invalid"> & { readonly models: ReadonlyArray<CaptainModelOption> }) {
  const stack = draft.models;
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

  const setSeat = (seat: keyof CaptainDraft["models"], value: string) => {
    const { [seat]: _previous, ...rest } = stack;
    const picked = choices.find(({ selection }) => modelKey(selection) === value)?.selection;
    edit({ models: picked === undefined ? rest : { ...rest, [seat]: picked } });
  };

  return (
    <>
      {SEAT_GROUPS.map(({ title, seats }) => (
        <SettingsGroup key={title} title={title}>
          {seats.map(([seat, label]) => {
            const selection = stack[seat];
            return (
              <DialogSettingRow key={seat} label={label}>
                <Picker
                  label={label}
                  variant="field"
                  value={selection === undefined ? DEFAULT_MODEL : modelKey(selection)}
                  options={options}
                  onValueChange={(value) => setSeat(seat, value)}
                  className="max-w-60"
                />
              </DialogSettingRow>
            );
          })}
        </SettingsGroup>
      ))}
      <AllowedModels
        allowed={draft.allowedModels}
        models={models}
        onChange={(allowedModels) => edit({ allowedModels })}
      />
    </>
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
      title="Allowed"
      {...(any ? {} : { detail: `${allowed.length} of ${options.length}` })}
    >
      {options.length === 0 ? (
        <EmptyRow>No models yet</EmptyRow>
      ) : (
        <DialogSettingRow label="Allow any model">
          <Switch
            aria-label="Allow any model"
            checked={any}
            onCheckedChange={(on) =>
              onChange(
                on ? [] : options.slice(0, ALLOWED_MODELS_MAX).map((option) => option.selection),
              )
            }
          />
        </DialogSettingRow>
      )}
      {!any &&
        options.map(({ selection, label }) => {
          const key = modelKey(selection);
          const on = keys.has(key);
          return (
            <ItemRow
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
            </ItemRow>
          );
        })}
    </SettingsGroup>
  );
}
