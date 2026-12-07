import { describeApiError } from "@scuttle/client-runtime";
import { type CloudStatus, PASSWORD_MIN_LENGTH } from "@scuttle/contracts";
import { type ComponentProps, type Ref, useId, useState } from "react";
import { GitInput } from "@/components/git/fields.tsx";
import { getCloudApi } from "@/components/settings/cloudClient.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { setCloudStatus } from "@/lib/cloudAccount.ts";
import { AUTH_COPY, type AuthField, type AuthMode, parseAuthDraft } from "./authForm.ts";
import { GitHubSignIn } from "./GitHubSignIn.tsx";

type AuthError = { readonly field: AuthField | null; readonly message: string } | null;

function AuthInput({
  label,
  hint,
  invalid,
  ...input
}: ComponentProps<"input"> & {
  readonly label: string;
  readonly hint?: string;
  readonly invalid: boolean;
}) {
  const id = useId();
  const hintId = `${id}-hint`;

  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-label text-fg-secondary">
        {label}
      </label>
      <GitInput
        id={id}
        aria-invalid={invalid || undefined}
        aria-describedby={hint === undefined ? undefined : hintId}
        className="h-9 text-body"
        {...input}
      />
      {hint !== undefined && (
        <p id={hintId} className="text-meta text-fg-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

function OrDivider() {
  return (
    <div aria-hidden className="flex items-center gap-3 text-meta text-fg-faint">
      <span className="h-px flex-1 bg-edge" />
      or
      <span className="h-px flex-1 bg-edge" />
    </div>
  );
}

export function AuthPanel({
  autoFocus = false,
  emailRef,
  onSignedIn,
}: {
  readonly autoFocus?: boolean;
  readonly emailRef?: Ref<HTMLInputElement>;
  readonly onSignedIn?: (status: CloudStatus) => void;
}) {
  const [mode, setMode] = useState<AuthMode>("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthError>(null);
  const copy = AUTH_COPY[mode];

  const signedIn = (status: CloudStatus) => {
    setCloudStatus(status);
    onSignedIn?.(status);
  };

  const submit = async () => {
    const parsed = parseAuthDraft({ mode, email, password, name });
    if (!parsed.ok) {
      setError({ field: parsed.field, message: parsed.message });
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const api = await getCloudApi();
      signedIn(await api.signInWithPassword(parsed.input));
    } catch (cause) {
      const fallback = mode === "sign-in" ? "Could not sign in." : "Could not create the account.";
      setError({ field: null, message: describeApiError(cause, fallback) });
    }
    setBusy(false);
  };

  const switchMode = () => {
    setMode(mode === "sign-in" ? "sign-up" : "sign-in");
    setError(null);
  };

  return (
    <div className="space-y-4">
      <form
        noValidate
        aria-label={copy.submit}
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {mode === "sign-up" && (
          <AuthInput
            label="Name (optional)"
            name="name"
            autoComplete="name"
            spellCheck={false}
            value={name}
            invalid={error?.field === "name"}
            onChange={(event) => setName(event.target.value)}
          />
        )}
        <AuthInput
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          autoFocus={autoFocus}
          ref={emailRef}
          value={email}
          invalid={error?.field === "email"}
          onChange={(event) => setEmail(event.target.value)}
        />
        <AuthInput
          label="Password"
          type="password"
          name="password"
          autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          {...(mode === "sign-up" ? { hint: `At least ${PASSWORD_MIN_LENGTH} characters.` } : {})}
          value={password}
          invalid={error?.field === "password"}
          onChange={(event) => setPassword(event.target.value)}
        />
        {error !== null && <DialogAlert message={error.message} wrap />}
        <Button type="submit" variant="primary" size="lg" disabled={busy} className="w-full">
          {busy ? copy.busy : copy.submit}
        </Button>
      </form>
      <OrDivider />
      <GitHubSignIn onSignedIn={signedIn} />
      <p className="text-center text-label text-fg-muted">
        {copy.switchPrompt}{" "}
        <button
          type="button"
          tabIndex={0}
          onClick={switchMode}
          className="rounded-chip font-medium text-fg-secondary underline-offset-2 outline-none hover:text-fg hover:underline focus-visible:shadow-focus"
        >
          {copy.switchLabel}
        </button>
      </p>
    </div>
  );
}
