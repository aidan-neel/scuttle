import {
  CheckCircle as CheckCircleIcon,
  ExternalLink as ExternalLinkIcon,
} from "@mynaui/icons-react";
import {
  describeApiError,
  type ScuttleProviderAuthApi,
  ServerFetchError,
} from "@scuttle/client-runtime";
import type {
  ProviderLoginSession,
  ProviderLoginState,
  ProviderSnapshot,
} from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import { type RefObject, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { CopyCodeButton } from "@/components/account/CopyCodeButton.tsx";
import { externalHref, openExternalUrl } from "@/components/git/gitApi.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert, DialogShell, DialogTitle } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MorphHeight } from "@/components/ui/MorphHeight.tsx";
import { crossfade, easeOut } from "@/lib/motion.ts";
import {
  isLoginCancellable,
  isLoginSettled,
  loginFailureCopy,
  urlHost,
} from "./providerAuthModel.ts";
import { providerAuthApi } from "./useProviderAuth.ts";

const POLL_MS = 1000;
const CLOSE_AFTER_CONNECTED_MS = 1400;

const STEP = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: { ...crossfade, duration: 0.2 } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: easeOut } },
} as const;

type FlowView =
  | ProviderLoginState
  | { readonly kind: "request_failed"; readonly message: string }
  | { readonly kind: "replaced" };

const isReplaced = (cause: unknown): boolean =>
  cause instanceof ServerFetchError && cause.status === 409;

const announcement = (view: FlowView, name: string): string => {
  switch (view.kind) {
    case "starting":
      return `Starting ${name} sign-in`;
    case "awaiting_user":
      return "Waiting for you to finish in the browser";
    case "verifying":
      return "Checking your sign-in";
    case "connected":
      return `Connected to ${name}`;
    case "failed":
      return `Sign-in failed. ${loginFailureCopy(view, name).title}`;
    case "cancelled":
      return "Sign-in cancelled";
    case "request_failed":
      return `Sign-in failed. ${view.message}`;
    case "replaced":
      return "A newer sign-in replaced this one";
  }
};

function Waiting({ label }: { readonly label: string }) {
  return (
    <div className="flex items-center gap-2 text-label text-fg-muted">
      <DotSpinner variant="loading" label="" className="size-3.5" />
      <span>{label}</span>
    </div>
  );
}

type SubmitCode = (code: string) => Promise<void>;

function CodeEntry({ onSubmit }: { readonly onSubmit: SubmitCode }) {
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
        Paste the code from the browser
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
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
          variant="secondary"
          size="md"
          className="h-8"
          disabled={code.trim() === ""}
          aria-busy={submitting || undefined}
        >
          {submitting && <DotSpinner variant="working" label="Submitting" className="size-3.5" />}
          Submit
        </Button>
      </div>
      {error !== null && <DialogAlert message={error} wrap />}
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
  const message = state.message.trim() || `Finish signing in to ${name} in your browser.`;

  return (
    <div className="space-y-3.5">
      <p className="text-label leading-5 text-pretty text-fg-muted">{message}</p>
      {state.code !== null && (
        <div className="rounded-control bg-canvas px-3 pt-2 pb-2.5 shadow-raised">
          <div className="flex items-center justify-between gap-2">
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

function FlowBody({
  view,
  provider,
  onSubmitCode,
}: {
  readonly view: FlowView;
  readonly provider: ProviderSnapshot;
  readonly onSubmitCode: SubmitCode;
}) {
  switch (view.kind) {
    case "starting":
      return <Waiting label={`Starting ${provider.name} sign-in…`} />;
    case "verifying":
      return <Waiting label="Checking your sign-in…" />;
    case "awaiting_user":
      return <AwaitingUser state={view} name={provider.name} onSubmitCode={onSubmitCode} />;
    case "connected":
      return (
        <div className="flex items-center gap-2.5 text-body text-fg">
          <Icon icon={CheckCircleIcon} className="size-5 text-success" />
          Connected to {provider.name}
        </div>
      );
    case "failed": {
      const copy = loginFailureCopy(view, provider.name);
      return (
        <div className="space-y-1.5">
          <DialogAlert message={copy.title} wrap />
          {copy.detail !== null && (
            <p className="font-mono text-meta leading-5 break-words whitespace-pre-wrap text-fg-muted">
              {copy.detail}
            </p>
          )}
        </div>
      );
    }
    case "cancelled":
      return <p className="text-label text-fg-muted">Sign-in was cancelled.</p>;
    case "request_failed":
      return <DialogAlert message={view.message} wrap />;
    case "replaced":
      return (
        <p className="text-label leading-5 text-pretty text-fg-muted">
          A newer {provider.name} sign-in replaced this one. Try again to start over here.
        </p>
      );
  }
}

function LoginFlow({
  provider,
  authApi,
  remote,
  cancelRef,
  onRetry,
  onClose,
  onStatusChange,
  pollMs,
  closeAfterConnectedMs,
}: {
  readonly provider: ProviderSnapshot;
  readonly authApi: ScuttleProviderAuthApi;
  readonly remote: boolean;
  readonly cancelRef: RefObject<HTMLButtonElement | null>;
  readonly onRetry: () => void;
  readonly onClose: () => void;
  readonly onStatusChange: () => void;
  readonly pollMs: number;
  readonly closeAfterConnectedMs: number;
}) {
  const [view, setView] = useState<FlowView>({ kind: "starting" });
  const latest = useRef<ProviderLoginSession | null>(null);
  const openedUrl = useRef(false);

  const observe = (session: ProviderLoginSession) => {
    const state = session.state;
    const wasConnected = latest.current?.state.kind === "connected";
    latest.current = session;
    setView(state);
    if (state.kind === "awaiting_user" && !openedUrl.current) {
      const href = externalHref(state.url);
      if (href !== null) {
        openedUrl.current = true;
        openExternalUrl(href);
      }
    }
    if (state.kind === "connected" && !wasConnected) onStatusChange();
  };

  const submitCode = async (code: string) => {
    const session = latest.current;
    if (session === null) return;
    observe(await authApi.submitLoginCode(provider.id, session.id, code));
  };

  const observeFromEffect = useEffectEvent(observe);

  const requestFailed = useEffectEvent((cause: unknown) => {
    if (isReplaced(cause)) {
      setView({ kind: "replaced" });
      onStatusChange();
      return;
    }
    setView({
      kind: "request_failed",
      message: describeApiError(cause, `Couldn't reach ${provider.name} sign-in. Try again.`),
    });
  });

  useEffect(() => {
    let active = true;
    let cancelOnArrival = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = (session: ProviderLoginSession) => {
      if (!isLoginCancellable(session.state)) return;
      void authApi.cancelLogin(provider.id, session.id).catch(() => undefined);
    };
    const step = async (request: () => Promise<ProviderLoginSession>) => {
      try {
        const session = await request();
        if (!active) {
          if (cancelOnArrival) cancel(session);
          return;
        }
        observeFromEffect(session);
        if (isLoginSettled(session.state)) return;
        const poll = () => authApi.getLogin(provider.id, session.id);
        timer = setTimeout(() => void step(poll), pollMs);
      } catch (cause) {
        if (active) requestFailed(cause);
      }
    };
    timer = setTimeout(
      () => void step(() => authApi.startLogin(provider.id, remote ? { remote: true } : undefined)),
      0,
    );

    return () => {
      active = false;
      clearTimeout(timer);
      const session = latest.current;
      if (session === null) cancelOnArrival = true;
      else cancel(session);
    };
  }, [provider.id, authApi, remote, pollMs]);

  const closeAfterConnected = useEffectEvent(onClose);

  useEffect(() => {
    if (view.kind !== "connected") return;
    const timer = setTimeout(closeAfterConnected, closeAfterConnectedMs);
    return () => clearTimeout(timer);
  }, [view.kind, closeAfterConnectedMs]);

  const url = view.kind === "awaiting_user" ? externalHref(view.url) : null;
  const host = urlHost(url);
  const retryable =
    view.kind === "failed" ||
    view.kind === "cancelled" ||
    view.kind === "request_failed" ||
    view.kind === "replaced";

  return (
    <>
      <div className="flex items-center gap-2.5 px-5 pt-5">
        <BrandLogo brand={provider.kind} className="size-5 shrink-0" />
        <DialogTitle className="min-w-0 truncate">Sign in to {provider.name}</DialogTitle>
      </div>
      <MorphHeight className="px-5 pt-3.5 pb-5">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={view.kind} {...STEP}>
            <FlowBody view={view} provider={provider} onSubmitCode={submitCode} />
          </motion.div>
        </AnimatePresence>
      </MorphHeight>
      <p role="status" className="sr-only">
        {announcement(view, provider.name)}
      </p>
      <footer className="flex min-h-14 flex-wrap items-center justify-end gap-2 border-t border-dialog-line py-3 pr-4 pl-5">
        {host !== null && (
          <span className="mr-auto min-w-0 truncate text-meta text-fg-muted">Opens {host}</span>
        )}
        {view.kind === "connected" ? (
          <Button variant="primary" size="dialog" className="font-medium" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button ref={cancelRef} variant="ghost" size="dialog" onClick={onClose}>
              {retryable ? "Close" : "Cancel"}
            </Button>
            {retryable && (
              <Button variant="primary" size="dialog" className="font-medium" onClick={onRetry}>
                Try again
              </Button>
            )}
            {url !== null && (
              <Button
                variant="primary"
                size="dialog"
                className="font-medium"
                onClick={() => openExternalUrl(url)}
              >
                <Icon icon={ExternalLinkIcon} />
                Open browser
              </Button>
            )}
          </>
        )}
      </footer>
    </>
  );
}

export function ProviderAuthDialog({
  provider,
  authApi = providerAuthApi,
  remote = false,
  open,
  onOpenChange,
  onStatusChange,
  pollMs = POLL_MS,
  closeAfterConnectedMs = CLOSE_AFTER_CONNECTED_MS,
}: {
  readonly provider: ProviderSnapshot | null;
  readonly authApi?: ScuttleProviderAuthApi;
  readonly remote?: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onStatusChange: () => void;
  readonly pollMs?: number;
  readonly closeAfterConnectedMs?: number;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState(0);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      initialFocus={cancelRef}
      className="top-[18vh] w-[min(26rem,calc(100vw-2rem))]"
    >
      {provider !== null && (
        <LoginFlow
          key={`${provider.id}:${attempt}`}
          provider={provider}
          authApi={authApi}
          remote={remote}
          cancelRef={cancelRef}
          onRetry={() => setAttempt((current) => current + 1)}
          onClose={() => onOpenChange(false)}
          onStatusChange={onStatusChange}
          pollMs={pollMs}
          closeAfterConnectedMs={closeAfterConnectedMs}
        />
      )}
    </DialogShell>
  );
}
