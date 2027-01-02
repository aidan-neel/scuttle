import {
  CheckCircle as CheckCircleIcon,
  Circle as CircleIcon,
  ClockCircle as ClockCircleIcon,
  Globe as GlobeIcon,
  Image as ImageIcon,
  XCircle as XCircleIcon,
} from "@mynaui/icons-react";
import type { BrowserProof, ProofCheck, ReviewProof } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { canRunProof, staleWarning, UNAVAILABLE_LABEL } from "@/components/reviews/proofModel.ts";
import type { Loadable } from "@/components/reviews/useReviews.ts";
import { ImageGalleryLightbox } from "@/components/thread/ImageGalleryLightbox.tsx";
import type { GalleryImage } from "@/components/thread/markdownImages.ts";
import { useImageSrc } from "@/components/thread/useImageSrc.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { cn } from "@/lib/utils.ts";
import { WorkingDots } from "../primitives/index.ts";
import { type ProofStep, proofSteps } from "./proofSteps.ts";

const ROW = "flex h-6 min-w-0 items-center gap-[0.4375rem]";

const STEP_MARK: Record<
  Exclude<ProofCheck["status"], "running">,
  { readonly icon: UiIcon; readonly tone: string }
> = {
  passed: { icon: CheckCircleIcon, tone: "text-success" },
  failed: { icon: XCircleIcon, tone: "text-danger" },
  "timed-out": { icon: ClockCircleIcon, tone: "text-danger" },
  pending: { icon: CircleIcon, tone: "text-fg-faint" },
};

function StepMark({ status }: { readonly status: ProofCheck["status"] }) {
  if (status === "running") {
    return (
      <span className="grid size-[0.9375rem] shrink-0 place-items-center">
        <WorkingDots />
      </span>
    );
  }
  const { icon, tone } = STEP_MARK[status];
  return <Icon icon={icon} strokeWidth={2} className={cn("size-[0.9375rem] shrink-0", tone)} />;
}

function StepRow({ step, spread }: { readonly step: ProofStep; readonly spread: boolean }) {
  const broken = step.status === "failed" || step.status === "timed-out";
  return (
    <li data-proof-step={step.kind} data-status={step.status} className={ROW}>
      <StepMark status={step.status} />
      <span className={cn("truncate text-label text-fg", spread && "flex-1")}>{step.label}</span>
      <span
        className={cn("shrink-0 text-meta tabular-nums", broken ? "text-danger" : "text-fg-muted")}
      >
        {step.result}
      </span>
    </li>
  );
}

const routeOf = (url: string): string => {
  const parsed = URL.parse(url);
  return parsed === null ? url : `${parsed.pathname}${parsed.search}`;
};

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function BrowserColumn({
  proof,
  screenshotCount,
}: {
  readonly proof: BrowserProof;
  readonly screenshotCount: number;
}) {
  const { consoleErrorCount, failedRequestCount } = proof;
  const clean = consoleErrorCount === 0 && failedRequestCount === 0;
  const problems = [...proof.consoleErrors, ...proof.failedRequests].join("\n");

  return (
    <section
      aria-label="Browser Proof"
      className="flex min-w-0 flex-1 flex-col justify-between gap-1"
    >
      <h3 className="flex h-[1.375rem] items-center text-label font-semibold text-fg">
        Browser Proof
      </h3>
      <div className="flex flex-col gap-0.5">
        <div className={ROW}>
          <Icon icon={GlobeIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
          <span title={proof.url} className="truncate type-mono-label text-fg-secondary">
            {routeOf(proof.url)}
          </span>
        </div>
        <div className={ROW} title={problems === "" ? undefined : problems}>
          <StepMark status={clean ? "passed" : "failed"} />
          <span className="truncate text-meta text-fg-secondary">
            <span className={cn(consoleErrorCount > 0 && "text-danger")}>
              {counted(consoleErrorCount, "console error")}
            </span>
            {" · "}
            <span className={cn(failedRequestCount > 0 && "text-danger")}>
              {counted(failedRequestCount, "failed request")}
            </span>
          </span>
        </div>
        <div className={ROW}>
          <Icon icon={ImageIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
          <span className="text-meta text-fg-muted">{counted(screenshotCount, "screenshot")}</span>
        </div>
      </div>
    </section>
  );
}

function Screenshots({
  images,
  threadId,
}: {
  readonly images: ReadonlyArray<GalleryImage>;
  readonly threadId: string | null;
}) {
  const [index, setIndex] = useState<number | null>(null);
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();
  const thumbnail = useImageSrc(images[0]?.source, threadId);
  if (thumbnail.kind !== "ready") return null;

  return (
    <>
      <button
        type="button"
        tabIndex={0}
        aria-label={images.length === 1 ? "Open screenshot" : "Open screenshots"}
        onClick={(event) => {
          rememberOpener(event.currentTarget);
          setIndex(0);
        }}
        className="relative h-[6.625rem] w-[11.75rem] shrink-0 cursor-pointer self-start overflow-hidden rounded-control outline-none after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_var(--color-line)] after:transition-colors after:duration-(--dur-hover) hover:after:bg-(--wash) focus-visible:shadow-focus"
      >
        <img
          src={thumbnail.src}
          alt=""
          draggable={false}
          className="size-full object-cover object-top"
        />
      </button>
      <ImageGalleryLightbox
        images={images}
        index={index}
        onIndexChange={setIndex}
        onClose={() => setIndex(null)}
        returnFocus={returnFocus}
        threadId={threadId}
      />
    </>
  );
}

const capturedImages = (proof: BrowserProof): ReadonlyArray<GalleryImage> => [
  {
    source: { kind: "local", path: proof.screenshotPath },
    alt: `Screenshot of ${routeOf(proof.url)}`,
    name: routeOf(proof.url),
  },
];

export interface CaptainProofCardProps {
  readonly state: Loadable<ReviewProof>;
  /** The thread whose server may read the captured screenshot. */
  readonly threadId: string | null;
  /** Replaces the one screenshot the proof names. */
  readonly screenshots?: ReadonlyArray<GalleryImage> | undefined;
  readonly starting?: boolean;
  readonly error?: string | null;
  readonly onRun: () => void;
}

export function CaptainProofCard({
  state,
  threadId,
  screenshots,
  starting = false,
  error = null,
  onRun,
}: CaptainProofCardProps) {
  const proof = state.kind === "ready" ? state.value : null;
  const bundle = proof?.kind === "ready" ? proof.bundle : null;
  const browser = bundle?.browserProof ?? null;
  const images = screenshots ?? (browser === null ? [] : capturedImages(browser));
  const warning = proof === null ? null : staleWarning(proof);
  const offerRun =
    proof !== null &&
    canRunProof(proof) &&
    (proof.kind === "not-run" || warning !== null || bundle?.status === "interrupted");

  const note: ReactNode =
    state.kind === "loading" ? (
      <>
        <WorkingDots /> Loading proof
      </>
    ) : state.kind === "error" ? (
      state.message
    ) : state.value.kind === "not-run" ? (
      "Not run yet"
    ) : state.value.kind === "unavailable" ? (
      UNAVAILABLE_LABEL[state.value.reason]
    ) : bundle?.status === "interrupted" ? (
      (warning ?? "Interrupted")
    ) : (
      warning
    );

  return (
    <div className="mx-3.5 flex shrink-0 flex-col gap-4 rounded-composer bg-panel shadow-raised py-3 pr-3 pl-3.5 @2xl:flex-row @2xl:gap-[1.875rem]">
      <section aria-label="Proof" className="flex min-w-0 flex-1 flex-col justify-between gap-1">
        <div className="flex h-[1.375rem] items-center gap-2 type-mono-label text-fg-secondary">
          <h3 className="flex-1 font-sans text-label font-semibold text-fg">Proof</h3>
          {bundle !== null && (
            <>
              <span title={bundle.binding.headSha}>{bundle.binding.headSha.slice(0, 7)}</span>
              <span className="font-sans text-fg-faint">tree</span>
              <span title={bundle.binding.treeHash}>{bundle.binding.treeHash.slice(0, 7)}</span>
            </>
          )}
        </div>
        {bundle !== null && bundle.checks.length > 0 && (
          <ul
            className={cn(
              "flex",
              browser === null ? "flex-wrap gap-x-6 gap-y-0.5" : "flex-col gap-0.5",
            )}
          >
            {proofSteps(bundle.checks).map((step) => (
              <StepRow key={step.kind} step={step} spread={browser !== null} />
            ))}
          </ul>
        )}
        {(note !== null || offerRun) && (
          <div className={cn(ROW, "justify-between text-meta text-fg-muted")}>
            <span className="flex min-w-0 items-center gap-[0.4375rem]">{note}</span>
            {offerRun && (
              <Button
                size="sm"
                className="px-2"
                disabled={starting}
                focusableWhenDisabled
                onClick={onRun}
              >
                Run
              </Button>
            )}
            {state.kind === "error" && (
              <Button variant="ghost" size="sm" className="px-2" onClick={state.retry}>
                Retry
              </Button>
            )}
          </div>
        )}
        {error !== null && (
          <p role="alert" className="text-label text-pretty text-danger">
            {error}
          </p>
        )}
      </section>
      {browser !== null && (
        <>
          <BrowserColumn proof={browser} screenshotCount={Math.max(images.length, 1)} />
          <Screenshots images={images} threadId={threadId} />
        </>
      )}
    </div>
  );
}
