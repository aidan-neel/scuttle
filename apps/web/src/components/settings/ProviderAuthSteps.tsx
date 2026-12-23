import { CheckCircle as CheckCircleIcon, Globe as GlobeIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ProviderLoginState, ProviderSnapshot } from "@scuttle/contracts";
import { useId, useState } from "react";
import { CopyCodeButton } from "@/components/account/CopyCodeButton.tsx";
import { externalHref, openExternalUrl } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ProviderErrorDetail } from "./ProviderErrorDetail.tsx";
import { type LoginView, loginFailureCopy, urlHost } from "./providerAuthModel.ts";

type SubmitCode = (code: string) => Promise<void>;

function Waiting({ label }: { readonly label: string }) {
  return (
    <div className="flex min-h-5 items-center gap-2 text-label text-fg-muted">
      <DotSpinner variant="loading" label="" className="size-3.5" />
      <span>{label}</span>
    </div>
  );
}

function BrowserLink({
  url,
  host,
  emphasis,
}: {
  readonly url: string;
  readonly host: string;
  readonly emphasis: "primary" | "secondary";
}) {
  return (
    <div className="flex h-11 items-center gap-2 rounded-[0.75rem] bg-fg/[0.045] pr-2 pl-3">
      <Icon icon={GlobeIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1 truncate text-label text-fg" title={host}>
        {host}
      </span>
      <span className="mr-1.5 flex shrink-0">
        <CopyCodeButton code={url} label="Copy link" />
      </span>
      <Button
        variant={emphasis === "primary" ? "primary" : "quiet"}
        size="md"
        className={emphasis === "primary" ? undefined : "bg-fg/8 hover:bg-fg/12"}
        onClick={() => openExternalUrl(url)}
      >
        Open browser
      </Button>
    </div>
  );
}

function DeviceCode({ code, host }: { readonly code: string; readonly host: string | null }) {
  return (
    <div className="rounded-[0.75rem] bg-fg/[0.045] px-3 pt-2 pb-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-label text-fg-muted">
          {host === null ? "Enter this code in your browser" : `Enter this code on ${host}`}
        </span>
        <CopyCodeButton code={code} />
      </div>
      <div className="mt-1 font-mono text-[1.5rem] leading-8 font-medium tracking-[0.06em] break-all text-fg tabular-nums select-all">
        {code}
      </div>
    </div>
  );
}

function CodeEntry({ onSubmit }: { readonly onSubmit: SubmitCode }) {
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const errorId = useId();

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
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label htmlFor={inputId} className="block text-label text-fg-secondary">
        Paste the code from the browser
      </label>
      <div className="flex h-9 items-center gap-1 rounded-[0.625rem] bg-fg/6 p-1 ring-edge-strong transition-shadow duration-(--dur-hover) ring-inset focus-within:ring-1 has-aria-invalid:ring-1 has-aria-invalid:ring-danger/50">
        <input
          id={inputId}
          autoFocus
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            setError(null);
          }}
          placeholder="Code or full callback URL"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error !== null || undefined}
          aria-describedby={error === null ? undefined : errorId}
          className="h-full min-w-0 flex-1 bg-transparent px-2 text-label text-fg outline-none placeholder:text-fg-faint"
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          className="rounded-chip"
          disabled={code.trim() === ""}
          aria-busy={submitting || undefined}
        >
          {submitting && <DotSpinner variant="working" label="Submitting" className="size-3.5" />}
          Submit
        </Button>
      </div>
      {error !== null && (
        <div id={errorId}>
          <DialogAlert message={error} wrap />
        </div>
      )}
    </form>
  );
}

function AwaitingUser({
  state,
  name,
  onSubmitCode,
}: {
  readonly state: Extract<ProviderLoginState, { kind: "awaiting_user" }>;
  readonly name: string;
  readonly onSubmitCode: SubmitCode;
}) {
  const url = externalHref(state.url);
  const host = urlHost(url);
  const message = state.message.trim() || `Finish signing in to ${name} in your browser.`;
  const needsInstructions = url === null || (state.code === null && !state.acceptsCode);

  return (
    <div className="space-y-3">
      {needsInstructions && (
        <p className="text-label leading-5 text-pretty text-fg-secondary">{message}</p>
      )}
      {state.code !== null && <DeviceCode code={state.code} host={host} />}
      {url !== null && host !== null && (
        <BrowserLink url={url} host={host} emphasis={state.acceptsCode ? "secondary" : "primary"} />
      )}
      {state.acceptsCode && <CodeEntry onSubmit={onSubmitCode} />}
      <div className="pt-1">
        <Waiting label="Waiting for browser confirmation…" />
      </div>
    </div>
  );
}

function Connected({ name }: { readonly name: string }) {
  return (
    <div className="flex items-center gap-2 text-body text-fg">
      <Icon icon={CheckCircleIcon} className="size-5 text-success motion-safe:animate-check-pop" />
      Connected to {name}
    </div>
  );
}

function Failure({ title, detail }: { readonly title: string; readonly detail: string | null }) {
  return (
    <div className="space-y-2.5">
      <DialogAlert message={title} wrap />
      {detail !== null && <ProviderErrorDetail message={detail} />}
    </div>
  );
}

export function ProviderAuthStep({
  view,
  provider,
  onSubmitCode,
}: {
  readonly view: LoginView;
  readonly provider: ProviderSnapshot;
  readonly onSubmitCode: SubmitCode;
}) {
  const name = provider.name;

  switch (view.kind) {
    case "starting":
      return <Waiting label={`Starting ${name} sign-in…`} />;
    case "awaiting_user":
      return <AwaitingUser state={view} name={name} onSubmitCode={onSubmitCode} />;
    case "verifying":
      return <Waiting label={`Confirming your ${name} account…`} />;
    case "connected":
      return <Connected name={name} />;
    case "failed":
      return <Failure {...loginFailureCopy(view, name)} />;
    case "request_failed":
      return <Failure title="Sign-in didn't go through." detail={view.message} />;
    case "cancelled":
      return <p className="text-label text-fg-secondary">Sign-in was cancelled.</p>;
    case "replaced":
      return (
        <p className="text-label leading-5 text-pretty text-fg-secondary">
          A newer {name} sign-in replaced this one. Try again to start over here.
        </p>
      );
  }
}
