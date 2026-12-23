import {
  describeApiError,
  type ScuttleProviderAuthApi,
  ServerFetchError,
} from "@scuttle/client-runtime";
import type { ProviderLoginSession, ProviderSnapshot } from "@scuttle/contracts";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { externalHref, openExternalUrl } from "@/components/git/gitApi.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogCloseButton,
  DialogFooter,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { MorphHeight } from "@/components/ui/MorphHeight.tsx";
import { crossfade, easeOut } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { ProviderAuthStep } from "./ProviderAuthSteps.tsx";
import {
  isLoginCancellable,
  isLoginRetryable,
  isLoginSettled,
  type LoginView,
  loginAnnouncement,
  loginProgress,
} from "./providerAuthModel.ts";
import { providerAuthApi } from "./useProviderAuth.ts";

const POLL_MS = 1000;
const CLOSE_AFTER_CONNECTED_MS = 1400;

const STEP = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: { ...crossfade, duration: 0.2 } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: easeOut } },
} as const;
const STILL_STEP = { ...STEP, initial: { opacity: 0 }, animate: { opacity: 1 } } as const;

const isReplaced = (cause: unknown): boolean =>
  cause instanceof ServerFetchError && cause.status === 409;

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
  const [view, setView] = useState<LoginView>({ kind: "starting" });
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

  const still = useReducedMotion() === true || isSoftwareRenderer();
  const retryable = isLoginRetryable(view);

  return (
    <>
      <div className="flex items-center gap-3 pt-5 pr-12 pl-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-[0.625rem] bg-fg/6">
          <BrandLogo brand={provider.kind} className="size-5" />
        </span>
        <div className="min-w-0">
          <DialogTitle className="truncate leading-5">Sign in to {provider.name}</DialogTitle>
          <p className="text-label leading-[1.125rem] text-fg-muted tabular-nums">
            {loginProgress(view)}
          </p>
        </div>
      </div>
      <DialogCloseButton />
      <MorphHeight className="px-5 pt-4 pb-5">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={view.kind} {...(still ? STILL_STEP : STEP)}>
            <ProviderAuthStep view={view} provider={provider} onSubmitCode={submitCode} />
          </motion.div>
        </AnimatePresence>
      </MorphHeight>
      <p role="status" className="sr-only">
        {loginAnnouncement(view, provider.name)}
      </p>
      <DialogFooter>
        <span className="flex-1" />
        {view.kind === "connected" ? (
          <Button variant="primary" size="dialog" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button ref={cancelRef} variant="ghost" size="dialog" onClick={onClose}>
              {retryable ? "Close" : "Cancel"}
            </Button>
            {retryable && (
              <Button variant="primary" size="dialog" onClick={onRetry}>
                Try again
              </Button>
            )}
          </>
        )}
      </DialogFooter>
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
