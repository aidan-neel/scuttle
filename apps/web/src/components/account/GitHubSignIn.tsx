import { ExternalLink as ExternalLinkIcon, Github as GithubIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CloudSignInStart, CloudStatus } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { externalHref, openExternalUrl } from "@/components/git/gitApi.ts";
import { getCloudApi } from "@/components/settings/cloudClient.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MorphHeight } from "@/components/ui/MorphHeight.tsx";
import { SwapText } from "@/components/ui/SwapText.tsx";
import { crossfade, easeOut } from "@/lib/motion.ts";
import { CopyCodeButton } from "./CopyCodeButton.tsx";

const MIN_POLL_SECONDS = 1;

const STEP = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: { ...crossfade, duration: 0.2 } },
  exit: { opacity: 0, transition: { duration: 0.1, ease: easeOut } },
} as const;

function CodeGlyphs({ code }: { readonly code: string }) {
  return (
    <span>
      {[...code]
        .map((char, position) => ({ char, position }))
        .map((glyph) => (
          <motion.span
            key={glyph.position}
            className="inline-block"
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: easeOut, delay: 0.08 + glyph.position * 0.024 }}
          >
            {glyph.char}
          </motion.span>
        ))}
    </span>
  );
}

function SignInCode({
  flow,
  takeFocus,
  onCancel,
}: {
  readonly flow: CloudSignInStart;
  readonly takeFocus: boolean;
  readonly onCancel: () => void;
}) {
  const href = externalHref(flow.verificationUriComplete);

  return (
    <div className="rounded-control bg-canvas px-3 pt-2.5 pb-3 shadow-raised">
      <div className="flex items-center justify-between gap-2">
        <span className="text-meta text-fg-muted">Your GitHub code</span>
        <CopyCodeButton code={flow.userCode} />
      </div>
      <div className="mt-1 font-mono text-[1.3125rem] leading-8 font-medium tracking-[0.06em] text-fg tabular-nums select-all">
        <CodeGlyphs code={flow.userCode} />
      </div>
      <div className="mt-1 flex items-center gap-1.5 text-meta text-fg-muted">
        <DotSpinner variant="loading" label="Waiting for GitHub" className="size-3.5" />
        <span aria-hidden>Confirm it on GitHub. Waiting…</span>
      </div>
      <div className="mt-3 flex items-center justify-end gap-1.5">
        <Button variant="ghost" size="md" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="md"
          autoFocus={takeFocus}
          disabled={href === null}
          onClick={() => {
            if (href !== null) openExternalUrl(href);
          }}
        >
          <Icon icon={ExternalLinkIcon} />
          Open GitHub
        </Button>
      </div>
    </div>
  );
}

export function GitHubSignIn({
  locked,
  onSignedIn,
  onFlowChange,
}: {
  readonly locked: boolean;
  readonly onSignedIn: (status: CloudStatus) => void;
  readonly onFlowChange?: (active: boolean) => void;
}) {
  const [flow, setFlowState] = useState<CloudSignInStart | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const claimed = useRef(false);
  const polling = useRef(false);

  const publish = () => onFlowChange?.(claimed.current || polling.current);

  const setFlow = (next: CloudSignInStart | null) => {
    setHandoff(box.current?.contains(document.activeElement) === true);
    setFlowState(next);
    claimed.current = next !== null;
    publish();
  };

  useEffect(() => {
    if (flow === null) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (seconds: number) => {
      timer = setTimeout(() => void poll(), Math.max(MIN_POLL_SECONDS, seconds) * 1000);
    };
    const poll = async () => {
      polling.current = true;
      try {
        const api = await getCloudApi();
        const result = await api.pollSignIn();
        if (result.status === "signed-in") {
          if (active) setFlow(null);
          onSignedIn(result.cloud);
          return;
        }
        if (!active) return;
        if (result.status === "pending") return schedule(result.intervalSeconds);
        setFlow(null);
        setError("The code expired. Start GitHub sign-in again.");
      } catch (cause) {
        if (!active) return;
        setFlow(null);
        setError(describeApiError(cause, "GitHub sign-in failed."));
      } finally {
        polling.current = false;
        publish();
      }
    };
    schedule(flow.intervalSeconds);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [flow]);

  const start = async () => {
    if (starting || locked || polling.current) return;
    claimed.current = true;
    publish();
    setStarting(true);
    setError(null);
    try {
      const api = await getCloudApi();
      setFlow(await api.startSignIn());
    } catch (cause) {
      claimed.current = false;
      publish();
      setError(describeApiError(cause, "Could not start GitHub sign-in."));
    }
    setStarting(false);
  };

  return (
    <div ref={box}>
      <MorphHeight>
        <AnimatePresence mode="popLayout" initial={false}>
          {flow === null ? (
            <motion.div key="start" {...STEP}>
              <Button
                variant="secondary"
                size="lg"
                aria-busy={starting || undefined}
                autoFocus={handoff}
                disabled={locked}
                className="h-9 w-full active:scale-[0.99]"
                onClick={() => void start()}
              >
                <SwapText swapKey={starting ? "starting" : "idle"} className="gap-2">
                  {starting ? (
                    <span aria-hidden className="grid place-items-center">
                      <DotSpinner variant="loading" label="" />
                    </span>
                  ) : (
                    <Icon icon={GithubIcon} />
                  )}
                  {starting ? "Asking GitHub…" : "Continue with GitHub"}
                </SwapText>
              </Button>
            </motion.div>
          ) : (
            <motion.div key="code" {...STEP}>
              <SignInCode flow={flow} takeFocus={handoff} onCancel={() => setFlow(null)} />
            </motion.div>
          )}
        </AnimatePresence>
      </MorphHeight>
      <AnimatePresence initial={false}>
        {error !== null && (
          <HeightReveal key="error">
            <div className="pt-2">
              <DialogAlert message={error} wrap />
            </div>
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
