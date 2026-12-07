import {
  ExternalLink as ExternalLinkIcon,
  Eye as EyeIcon,
  EyeOff as EyeOffIcon,
  Key as KeyIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ProviderApiKeySpec, ProviderAuthInfo } from "@scuttle/contracts";
import { useId, useState } from "react";
import { externalHref, openExternalLinkClick } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { providerAuthApi } from "./useProviderAuth.ts";

const MIN_KEY_LENGTH = 8;

export function ProviderApiKeyForm({
  providerId,
  name,
  spec,
  autoFocus = false,
  onSaved,
  onCancel,
}: {
  readonly providerId: string;
  readonly name: string;
  readonly spec: ProviderApiKeySpec;
  readonly autoFocus?: boolean;
  readonly onSaved: (info: ProviderAuthInfo) => void;
  readonly onCancel?: (() => void) | undefined;
}) {
  const [value, setValue] = useState("");
  const [visible, setVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const errorId = useId();
  const docsHref = externalHref(spec.docsUrl);

  const save = async () => {
    const key = value.trim();
    if (saving || key === "") return;
    if (key.length < MIN_KEY_LENGTH) {
      setError(`That key is too short. Paste the full ${spec.label}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const info = await providerAuthApi.saveApiKey(providerId, key);
      setValue("");
      setVisible(false);
      onSaved(info);
    } catch (cause) {
      setError(describeApiError(cause, `${name} didn't accept that key. Check it and try again.`));
    }
    setSaving(false);
  };

  return (
    <form
      className="space-y-2 px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={inputId} className="text-body text-fg">
          {spec.label}
        </label>
        {docsHref !== null && (
          <a
            href={docsHref}
            tabIndex={0}
            target="_blank"
            rel="noreferrer"
            onClick={openExternalLinkClick}
            className="inline-flex shrink-0 items-center gap-1 rounded-chip text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
          >
            Get a key
            <Icon icon={ExternalLinkIcon} className="size-3.5" />
          </a>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-52">
          <input
            id={inputId}
            autoFocus={autoFocus}
            type={visible ? "text" : "password"}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={spec.placeholder}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore
            aria-invalid={error !== null || undefined}
            aria-describedby={error === null ? undefined : errorId}
            className="h-8 w-full rounded-control bg-chrome pr-9 pl-2.5 font-mono text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={visible ? "Hide key" : "Show key"}
            aria-pressed={visible}
            onClick={() => setVisible((current) => !current)}
            className="absolute top-1/2 right-1 -translate-y-1/2"
          >
            <Icon icon={visible ? EyeOffIcon : EyeIcon} />
          </Button>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {onCancel !== undefined && (
            <Button type="button" variant="ghost" size="md" className="h-8" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            size="md"
            className="h-8 font-medium"
            disabled={value.trim() === ""}
            aria-busy={saving || undefined}
            morphWidth={false}
          >
            {saving ? (
              <DotSpinner variant="working" label="Verifying key" className="size-3.5" />
            ) : (
              <Icon icon={KeyIcon} className="size-3.5" />
            )}
            Verify & save
          </Button>
        </div>
      </div>
      {error !== null && (
        <div id={errorId}>
          <DialogAlert message={error} wrap />
        </div>
      )}
    </form>
  );
}
