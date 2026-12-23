import { ExternalLink as ExternalLinkIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ProviderLoginState, ProviderSnapshot } from "@scuttle/contracts";
import { useId, useState } from "react";
import { CopyCodeButton } from "@/components/account/CopyCodeButton.tsx";
import { externalHref, openExternalUrl } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

export function Waiting({ label }: { readonly label: string }) {
  return (
    <div className="flex items-center gap-2 text-label text-fg-muted">
      <DotSpinner variant="loading" label="" className="size-3.5" />
      <span>{label}</span>
    </div>
  );
}

export type SubmitCode = (code: string) => Promise<void>;

function CodeEntry({
  onSubmit,
  google = false,
}: {
  readonly onSubmit: SubmitCode;
  readonly google?: boolean;
}) {
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();

  const submit = async () => {
    const trimmed = code.trim();
    if (trimmed === "" || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      setCode("");
    } catch (cause) {
      setError(describeApiError(cause, "That code didn't work. Copy it again from the browser."));
    }
    setSubmitting(false);
  };

  return (
    <form
      className="space-y-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label htmlFor={inputId} className="block text-label text-fg-secondary">
        {google ? "Authorization code or full callback URL" : "Paste the code from the browser"}
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          type={google ? "password" : "text"}
          placeholder={google ? "Paste from your browser" : undefined}
          disabled={submitting}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error !== null || undefined}
          className="h-8 min-w-0 flex-1 rounded-control bg-chrome px-2.5 font-mono text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus"
        />
        <Button
          type="submit"
          variant={google ? "primary" : "secondary"}
          size="md"
          className="h-8"
          disabled={submitting || code.trim() === ""}
          aria-busy={submitting || undefined}
        >
          {submitting && <DotSpinner variant="working" label="Submitting" className="size-3.5" />}
          {google ? "Continue" : "Submit"}
        </Button>
      </div>
      {error !== null && <DialogAlert message={error} wrap />}
    </form>
  );
}

export function AwaitingUser({
  state,
  provider,
  onSubmitCode,
}: {
  readonly state: Extract<ProviderLoginState, { kind: "awaiting_user" }>;
  readonly provider: ProviderSnapshot;
  readonly onSubmitCode: SubmitCode;
}) {
  const [submitted, setSubmitted] = useState(false);
  const url = externalHref(state.url);
  if (provider.kind === "antigravity" && url !== null) {
    if (submitted)
      return (
        <div role="status">
          <Waiting label="Checking your Google sign-in…" />
        </div>
      );
    return (
      <div className="space-y-4">
        <p className="text-label leading-5 text-pretty text-fg-muted">
          {state.acceptsCode
            ? "Sign in with Google, then return here with the code or the full URL from the final page."
            : "Finish signing in with Google in your browser. If it didn’t open, use the link below."}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="primary" size="dialog" onClick={() => openExternalUrl(url)}>
            <Icon icon={ExternalLinkIcon} />
            Open Google sign-in
          </Button>
          <CopyCodeButton code={url} label="Copy sign-in link" />
        </div>
        {state.acceptsCode ? (
          <CodeEntry
            google
            onSubmit={async (code) => {
              await onSubmitCode(code);
              setSubmitted(true);
            }}
          />
        ) : (
          <Waiting label="Waiting for Google…" />
        )}
      </div>
    );
  }
  const name = provider.name;
  const message = state.message.trim() || `Finish signing in to ${name} in your browser.`;

  return (
    <div className="space-y-3.5">
      <p className="text-label leading-5 text-pretty text-fg-muted">{message}</p>
      {state.code !== null && (
        <div className="rounded-control bg-canvas px-3 pt-2 pb-2.5 shadow-raised">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-meta text-fg-muted">Your code</span>
            <CopyCodeButton code={state.code} />
          </div>
          <div className="mt-0.5 font-mono text-[1.3125rem] leading-8 font-medium tracking-[0.06em] break-all text-fg tabular-nums select-all">
            {state.code}
          </div>
        </div>
      )}
      {state.acceptsCode && <CodeEntry onSubmit={onSubmitCode} />}
      <Waiting label="Waiting for you to finish in the browser…" />
    </div>
  );
}
