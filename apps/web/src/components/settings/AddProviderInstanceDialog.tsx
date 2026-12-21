import { omitUndefined } from "@scuttle/shared/object";
import { describeApiError } from "@scuttle/client-runtime";
import type { AntigravityAuthMethod, ProviderKind, ProviderSnapshot } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogSettingRow,
  DialogSettings,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils";
import { useActiveWorkspace } from "@/lib/workspace.tsx";
import { parseKeyValueLines } from "./mcpServersModel.ts";

const KIND_OPTIONS: ReadonlyArray<PickerOption<ProviderKind>> = [
  {
    value: "claude",
    label: "Claude Code",
    icon: <BrandLogo brand="claude" className="size-[0.9375rem]" />,
  },
  {
    value: "codex",
    label: "Codex",
    icon: <BrandLogo brand="codex" className="size-[0.9375rem]" />,
  },
  {
    value: "antigravity",
    label: "Antigravity",
    icon: <BrandLogo brand="antigravity" className="size-[0.9375rem]" />,
  },
  {
    value: "opencode",
    label: "OpenCode",
    icon: <BrandLogo brand="opencode" className="size-[0.9375rem]" />,
  },
  {
    value: "fx",
    label: "fx.sh",
    icon: <BrandLogo brand="fx" className="size-[0.9375rem]" />,
  },
  {
    value: "copilot",
    label: "GitHub Copilot",
    icon: <BrandLogo brand="copilot" className="size-[0.9375rem]" />,
  },
  {
    value: "muse",
    label: "Muse Code",
    icon: <BrandLogo brand="muse" className="size-[0.9375rem]" />,
  },
  {
    value: "cursor",
    label: "Grok Build",
    icon: <BrandLogo brand="cursor" className="size-[0.9375rem]" />,
  },
  {
    value: "devin",
    label: "Devin",
    icon: <BrandLogo brand="devin" className="size-[0.9375rem]" />,
  },
  {
    value: "mistral-vibe",
    label: "Mistral Vibe",
    icon: <BrandLogo brand="mistral-vibe" className="size-[0.9375rem]" />,
  },
];

export const ANTIGRAVITY_AUTH_OPTIONS: ReadonlyArray<PickerOption<AntigravityAuthMethod>> = [
  { value: "oauth-personal", label: "Personal Google OAuth (oauth-personal)" },
  { value: "gemini-api-key", label: "Gemini API Key (gemini-api-key)" },
  { value: "agent-platform", label: "Vertex AI / ADC (agent-platform)" },
  { value: "oauth-business", label: "Gemini Enterprise (oauth-business)" },
];

interface AccountDraft {
  readonly kind: ProviderKind;
  readonly name: string;
  readonly homePath: string;
  readonly shadowHomePath: string;
  readonly authMethod: AntigravityAuthMethod;
  readonly envText: string;
}

const EMPTY_ACCOUNT: AccountDraft = {
  kind: "claude",
  name: "",
  homePath: "",
  shadowHomePath: "",
  authMethod: "oauth-personal",
  envText: "",
};

const PATH_FIELDS = [
  { key: "homePath", label: "Home path", placeholder: "Optional (e.g. ~/.claude-work)" },
  { key: "shadowHomePath", label: "Shadow home", placeholder: "Auto-isolated in Scuttle data dir" },
] as const;

const INPUT =
  "h-8 w-56 rounded-control bg-chrome px-2.5 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus";

interface AddProviderInstanceDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (snapshot: ProviderSnapshot) => void | Promise<void>;
}

export function AddProviderInstanceDialog({
  open,
  onOpenChange,
  onCreated,
}: AddProviderInstanceDialogProps) {
  const { api } = useActiveWorkspace();
  const nameRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(EMPTY_ACCOUNT);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const edit = (patch: Partial<AccountDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const reset = () => {
    setDraft(EMPTY_ACCOUNT);
    setSaving(false);
    setError(null);
  };

  const submit = async () => {
    const trimmedName = draft.name.trim();
    if (!trimmedName || saving) return;
    setSaving(true);
    setError(null);
    try {
      const env = parseKeyValueLines(draft.envText, "=");
      const homePath = draft.homePath.trim();
      const shadowHomePath = draft.shadowHomePath.trim();
      const snapshot = await api.createProviderInstance({
        kind: draft.kind,
        name: trimmedName,
        ...omitUndefined({
          homePath: homePath || undefined,
          shadowHomePath: shadowHomePath || undefined,
        }),
        ...(draft.kind === "antigravity" ? { authMethod: draft.authMethod } : {}),
        ...(Object.keys(env).length > 0 ? { env } : {}),
      });
      await onCreated(snapshot);
      onOpenChange(false);
    } catch (err) {
      setError(describeApiError(err, "Failed to create provider account."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
      onExitComplete={reset}
      initialFocus={nameRef}
      className="top-[14vh] w-[min(30rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <div className="px-5 pt-5 pb-3">
        <DialogTitle>Add isolated account</DialogTitle>
      </div>

      <DialogSettings>
        <DialogSettingRow label="Harness">
          <Picker
            label="Harness"
            value={draft.kind}
            options={KIND_OPTIONS}
            onValueChange={(kind) => edit({ kind })}
            variant="field"
          />
        </DialogSettingRow>

        <DialogSettingRow label="Display name">
          <input
            ref={nameRef}
            type="text"
            value={draft.name}
            onChange={(event) => edit({ name: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter") void submit();
            }}
            placeholder="e.g. Claude Work"
            className={INPUT}
          />
        </DialogSettingRow>

        {draft.kind === "antigravity" && (
          <>
            <DialogSettingRow label="Auth method">
              <Picker
                label="Auth method"
                value={draft.authMethod}
                options={ANTIGRAVITY_AUTH_OPTIONS}
                onValueChange={(authMethod) => edit({ authMethod })}
                variant="field"
              />
            </DialogSettingRow>
            <p className="py-2 text-meta text-fg-muted">
              Use isolated profiles for separate environments (such as Gemini Enterprise or a Gemini
              API key), not to rotate multiple consumer Google accounts.
            </p>
          </>
        )}

        {PATH_FIELDS.map((field) => (
          <DialogSettingRow key={field.key} label={field.label}>
            <input
              type="text"
              value={draft[field.key]}
              onChange={(event) => edit({ [field.key]: event.target.value })}
              placeholder={field.placeholder}
              spellCheck={false}
              className={cn(INPUT, "font-mono")}
            />
          </DialogSettingRow>
        ))}

        <div className="relative flex flex-col gap-1.5 py-3 before:absolute before:top-0 before:right-1.5 before:left-0 before:h-px before:bg-dialog-line">
          <span className="text-label text-fg-muted">Environment variables (KEY=VALUE)</span>
          <textarea
            rows={3}
            value={draft.envText}
            onChange={(event) => edit({ envText: event.target.value })}
            placeholder={"ANTHROPIC_BASE_URL=https://...\nCUSTOM_VAR=value"}
            spellCheck={false}
            className="w-full resize-none rounded-control bg-chrome p-2.5 font-mono text-meta text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus"
          />
        </div>
      </DialogSettings>

      <DialogFooter>
        <div className="min-w-0 flex-1">{error && <DialogAlert message={error} />}</div>
        <Button
          type="button"
          variant="ghost"
          size="dialog"
          disabled={saving}
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          size="dialog"
          disabled={!draft.name.trim() || saving}
          onClick={() => void submit()}
        >
          {saving && <DotSpinner variant="working" label="Creating" />}
          Create account
        </Button>
      </DialogFooter>
    </DialogShell>
  );
}
