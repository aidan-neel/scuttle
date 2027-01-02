import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { AntigravityAuthMethod, ProviderSnapshot } from "@scuttle/contracts";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MorphHeight } from "@/components/ui/MorphHeight.tsx";
import { cn } from "@/lib/utils";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { ANTIGRAVITY_AUTH_OPTIONS } from "./AddProviderInstanceDialog.tsx";
import { formatKeyValueLines, parseKeyValueLines } from "./mcpServersModel.ts";
import { PickerRow, TextField } from "./primitives.tsx";

interface RuntimeDraft {
  readonly binaryPath: string;
  readonly launchArgs: string;
  readonly homePath: string;
  readonly shadowHomePath: string;
  readonly authMethod: AntigravityAuthMethod;
  readonly envText: string;
}

const RUNTIME_TEXT_FIELDS = [
  { key: "binaryPath", title: "Binary override", placeholder: "Auto-detected" },
  { key: "launchArgs", title: "Launch arguments", placeholder: "None" },
  { key: "homePath", title: "Home folder", placeholder: "Default" },
  { key: "shadowHomePath", title: "Shadow home", placeholder: "Default" },
] as const;

export function ProviderAdvancedSettings({ provider }: { readonly provider: ProviderSnapshot }) {
  const { updateProvider } = useWorkspaceActions();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => runtimeDraft(provider));
  const [saving, setSaving] = useState(false);
  const contentId = useId();

  const saved = runtimeDraft(provider);
  const authChanged = provider.kind === "antigravity" && draft.authMethod !== saved.authMethod;
  const dirty =
    authChanged ||
    draft.envText !== saved.envText ||
    RUNTIME_TEXT_FIELDS.some((field) => draft[field.key] !== saved[field.key]);
  const edit = (patch: Partial<RuntimeDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const save = () => {
    const env = parseKeyValueLines(draft.envText, "=");
    setSaving(true);
    void updateProvider(provider.id, {
      binaryPath: draft.binaryPath,
      launchArgs: draft.launchArgs,
      homePath: draft.homePath.trim() || null,
      shadowHomePath: draft.shadowHomePath.trim() || null,
      ...(authChanged ? { authMethod: draft.authMethod } : {}),
      env: Object.keys(env).length > 0 ? env : null,
    }).finally(() => setSaving(false));
  };

  return (
    <section className="mt-5">
      <button
        type="button"
        tabIndex={0}
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen(!open)}
        className="group ml-2 flex h-8 cursor-pointer items-center gap-1.5 rounded-control px-2 text-body font-medium text-fg outline-none focus-visible:shadow-focus"
      >
        Advanced
        <Icon
          icon={ChevronRightIcon}
          className={cn(
            "size-3.5 text-fg-muted transition-[rotate,color] duration-150 ease-out group-hover:text-fg",
            open && "rotate-90",
          )}
        />
      </button>
      <MorphHeight>
        <div id={contentId}>
          {open && (
            <div className="pt-1">
              {provider.kind === "antigravity" && (
                <PickerRow
                  title="Auth method"
                  hint="How Antigravity signs in to Google. Only an Antigravity session can delegate to or message Antigravity."
                  value={draft.authMethod}
                  options={ANTIGRAVITY_AUTH_OPTIONS}
                  onValueChange={(authMethod) => edit({ authMethod })}
                />
              )}
              {RUNTIME_TEXT_FIELDS.map((field) => (
                <StackedField key={field.key} title={field.title}>
                  <TextField
                    label={`${provider.name} ${field.title.toLowerCase()}`}
                    value={draft[field.key]}
                    onChange={(value) => edit({ [field.key]: value })}
                    placeholder={field.placeholder}
                    className="sm:w-full"
                  />
                </StackedField>
              ))}
              <StackedField title="Environment variables">
                <textarea
                  rows={2}
                  aria-label={`${provider.name} environment variables`}
                  value={draft.envText}
                  onChange={(event) => edit({ envText: event.target.value })}
                  placeholder="KEY=VALUE, one per line"
                  spellCheck={false}
                  className="block w-full resize-none rounded-control bg-fg/7 shadow-raised p-2.5 font-mono text-label text-fg outline-none placeholder:text-fg-faint focus:shadow-focus"
                />
              </StackedField>
              {dirty && (
                <div className="flex items-center justify-end gap-2 px-4 pt-2">
                  <Button variant="ghost" size="md" onClick={() => setDraft(saved)}>
                    Discard
                  </Button>
                  <Button variant="primary" size="md" disabled={saving} onClick={save}>
                    Save changes
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </MorphHeight>
    </section>
  );
}

const runtimeDraft = (provider: ProviderSnapshot): RuntimeDraft => ({
  binaryPath: provider.binaryPath,
  launchArgs: provider.launchArgs,
  homePath: provider.homePath ?? "",
  shadowHomePath: provider.shadowHomePath ?? "",
  authMethod: provider.authMethod ?? "oauth-personal",
  envText: formatKeyValueLines(provider.env ?? {}, "="),
});

function StackedField({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="space-y-1.5 px-4 py-2">
      <div className="text-label text-fg-secondary">{title}</div>
      {children}
    </div>
  );
}
