import { ExternalLink as ExternalLinkIcon, Github as GithubIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CloudSignInStart, CloudStatus } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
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
    <span aria-hidden className="flex">
      {[...code]
        .map((char, position) => ({ char, position }))
        .map((glyph) => (
          <motion.span
            key={glyph.position}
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
  onCancel,
}: {
  readonly flow: CloudSignInStart;
  readonly onCancel: () => void;
}) {
  const href = externalHref(flow.verificationUriComplete);

  return (
    <div className="rounded-control bg-canvas px-3 pt-2.5 pb-3 shadow-raised">
      <div className="flex items-center justify-between gap-2">
        <span className="text-meta text-fg-muted">Your GitHub code</span>
        <CopyCodeButton code={flow.userCode} />
      </div>
      <div className="mt-1 font-mono text-[1.3125rem] leading-8 font-medium tracking-[0.12em] text-fg tabular-nums select-all">
        <span className="sr-only">{flow.userCode}</span>
        <CodeGlyphs code={flow.userCode} />
      </div>
      <div className="mt-1 flex items-center gap-1.5 text-label text-fg-muted">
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
  onSignedIn,
  onFlowChange,
}: {
  readonly onSignedIn: (status: CloudStatus) => void;
  readonly onFlowChange?: (active: boolean) => void;
}) {
  const [flow, setFlowState] = useState<CloudSignInStart | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setFlow = (next: CloudSignInStart | null) => {
    setFlowState(next);
    onFlowChange?.(next !== null);
  };

  useEffect(() => {
    if (flow === null) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (seconds: number) => {
      timer = setTimeout(() => void poll(), Math.max(MIN_POLL_SECONDS, seconds) * 1000);
    };
    const poll = async () => {
      try {
        const api = await getCloudApi();
        const result = await api.pollSignIn();
        if (!active) return;
        if (result.status === "pending") return schedule(result.intervalSeconds);
        setFlow(null);
        if (result.status === "signed-in") onSignedIn(result.cloud);
        else setError("The code expired. Start GitHub sign-in again.");
      } catch (cause) {
        if (!active) return;
        setFlow(null);
        setError(describeApiError(cause, "GitHub sign-in failed."));
      }
    };
    schedule(flow.intervalSeconds);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [flow]);

  const start = async () => {
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      const api = await getCloudApi();
      setFlow(await api.startSignIn());
    } catch (cause) {
      setError(describeApiError(cause, "Could not start GitHub sign-in."));
    }
    setStarting(false);
  };

  return (
    <div>
      <MorphHeight>
        <AnimatePresence mode="popLayout" initial={false}>
          {flow === null ? (
            <motion.div key="start" {...STEP}>
              <Button
                variant="secondary"
                size="lg"
                aria-busy={starting || undefined}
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
              <SignInCode flow={flow} onCancel={() => setFlow(null)} />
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
