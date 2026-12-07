import { describeApiError } from "@scuttle/client-runtime";
import type { CloudStatus } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { getCloudApi } from "@/components/settings/cloudClient.ts";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { setCloudStatus } from "@/lib/cloudAccount.ts";
import { AuthInput, PasswordField } from "./AuthFields.tsx";
import { AuthModeSwitch, AuthSubmit, type SubmitPhase } from "./AuthControls.tsx";
import {
  AUTH_COPY,
  type AuthError,
  type AuthField,
  type AuthMode,
  errorAfterEdit,
  parseAuthDraft,
  rejectedField,
} from "./authForm.ts";
import { SUCCESS_HOLD_MS } from "./authMotion.ts";
import { GitHubSignIn } from "./GitHubSignIn.tsx";

function OrDivider() {
  return (
    <div aria-hidden className="flex items-center gap-3 text-meta text-fg-faint">
      <span className="h-px flex-1 bg-edge" />
      or
      <span className="h-px flex-1 bg-edge" />
    </div>
  );
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function AuthPanel({
  autoFocus = false,
  holdSuccess = false,
  emailRef,
  onModeChange,
  onBusyChange,
  onSignedIn,
}: {
  readonly autoFocus?: boolean;
  readonly holdSuccess?: boolean;
  readonly emailRef?: RefObject<HTMLInputElement | null>;
  readonly onModeChange?: (mode: AuthMode) => void;
  readonly onBusyChange?: (busy: boolean) => void;
  readonly onSignedIn?: (status: CloudStatus) => void;
}) {
  const [mode, setMode] = useState<AuthMode>("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [phase, setPhase] = useState<SubmitPhase>("idle");
  const [error, setError] = useState<AuthError>(null);
  const [attempt, setAttempt] = useState(0);
  const [deviceFlow, setDeviceFlow] = useState(false);
  const ownEmailRef = useRef<HTMLInputElement>(null);
  const emailInput = emailRef ?? ownEmailRef;
  const passwordInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const ruleId = useId();
  const signUp = mode === "sign-up";
  const busy = phase !== "idle";
  const frozen = busy || deviceFlow;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const signedIn = (status: CloudStatus) => {
    setCloudStatus(status);
    if (mounted.current) onSignedIn?.(status);
  };

  const changePhase = (next: SubmitPhase) => {
    setPhase(next);
    onBusyChange?.(next !== "idle");
  };

  const fail = (next: AuthError) => {
    setError(next);
    setAttempt((count) => count + 1);
  };

  const edit = (field: AuthField, set: (value: string) => void, value: string) => {
    set(value);
    setError((current) => errorAfterEdit(current, field));
  };

  const inputs = { email: emailInput, password: passwordInput, name: nameInput };

  const submit = async () => {
    if (inFlight.current || deviceFlow) return;
    const parsed = parseAuthDraft({ mode, email, password, name });
    if (!parsed.ok) {
      fail({ kind: "field", field: parsed.field, message: parsed.message });
      inputs[parsed.field].current?.focus();
      return;
    }

    inFlight.current = true;
    changePhase("busy");
    setError(null);
    setRevealed(false);
    try {
      const api = await getCloudApi();
      const status = await api.signInWithPassword(parsed.input);
      if (mounted.current) changePhase("done");
      if (holdSuccess) await wait(SUCCESS_HOLD_MS);
      signedIn(status);
    } catch (cause) {
      if (!mounted.current) return;
      const field = rejectedField(cause);
      changePhase("idle");
      fail({ kind: "server", field, message: describeApiError(cause, AUTH_COPY[mode].failure) });
      if (field !== null) inputs[field].current?.select();
    }
    inFlight.current = false;
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    onModeChange?.(next);
  };

  const fieldError = (field: AuthField) => (error?.field === field ? error.message : null);

  return (
    <div className="flex flex-col gap-4">
      <AuthModeSwitch mode={mode} locked={busy} onChange={switchMode} />
      <form
        noValidate
        aria-label={AUTH_COPY[mode].submit}
        aria-busy={busy || undefined}
        className="flex flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <AuthInput
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          autoFocus={autoFocus}
          inputRef={emailInput}
          readOnly={frozen}
          value={email}
          error={fieldError("email")}
          attempt={attempt}
          onChange={(event) => edit("email", setEmail, event.target.value)}
        />
        <div className="pt-3">
          <PasswordField
            signUp={signUp}
            ruleId={ruleId}
            revealed={revealed}
            onRevealedChange={setRevealed}
            inputRef={passwordInput}
            readOnly={frozen}
            value={password}
            error={fieldError("password")}
            attempt={attempt}
            onChange={(event) => edit("password", setPassword, event.target.value)}
          />
        </div>
        <AnimatePresence initial={false}>
          {signUp && (
            <HeightReveal
              key="name"
              onLeave={(box) => {
                if (box.contains(document.activeElement)) emailInput.current?.focus();
              }}
            >
              <div className="pt-3 pb-0.5">
                <AuthInput
                  label="Name (optional)"
                  name="name"
                  autoComplete="name"
                  inputRef={nameInput}
                  readOnly={frozen}
                  value={name}
                  error={fieldError("name")}
                  attempt={attempt}
                  onChange={(event) => edit("name", setName, event.target.value)}
                />
              </div>
            </HeightReveal>
          )}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {error?.field === null && (
            <HeightReveal key="server-error">
              <div className="pt-3">
                <DialogAlert message={error.message} wrap />
              </div>
            </HeightReveal>
          )}
        </AnimatePresence>
        <div className="pt-4">
          <AuthSubmit mode={mode} phase={phase} waiting={deviceFlow} />
        </div>
      </form>
      <OrDivider />
      <GitHubSignIn locked={busy} onSignedIn={signedIn} onFlowChange={setDeviceFlow} />
    </div>
  );
}
