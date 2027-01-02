import {
  CheckCircle as CheckCircleIcon,
  ChevronDown as ChevronDownIcon,
  Circle as CircleIcon,
  ClockCircle as ClockCircleIcon,
  DangerTriangle as DangerTriangleIcon,
  Refresh as RefreshIcon,
  XCircle as XCircleIcon,
} from "@mynaui/icons-react";
import type { ProofBundle, ProofCheck, ReviewProof } from "@scuttle/contracts";
import { useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { MetaLine } from "@/components/ui/MetaLine.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import {
  bindingParts,
  canRunProof,
  CHECK_LABEL,
  checkResult,
  staleWarning,
  UNAVAILABLE_LABEL,
} from "./proofModel.ts";
import { type Loadable, useReviewProof, useReviewStore, useReviewTask } from "./useReviews.ts";

export function ReviewProofCard({ reviewId }: { readonly reviewId: string }) {
  const store = useReviewStore();
  const state = useReviewProof(reviewId);
  const { pending, error, run } = useReviewTask();

  return (
    <ReviewProofView
      state={state}
      starting={pending !== null}
      error={error}
      onRun={() => void run("proof", "Could not run the proof.", () => store.runProof(reviewId))}
    />
  );
}

export function ReviewProofView({
  state,
  starting,
  error,
  onRun,
}: {
  readonly state: Loadable<ReviewProof>;
  readonly starting: boolean;
  readonly error: string | null;
  readonly onRun: () => void;
}) {
  const proof = state.kind === "ready" ? state.value : null;
  const warning = proof === null ? null : staleWarning(proof);
  const running = proof?.kind === "ready" && proof.bundle.status === "running";
  const failure = error ?? (state.kind === "error" ? state.message : null);

  return (
    <section aria-label="Proof" className="rounded-card bg-panel shadow-raised py-2">
      <div className="flex min-h-8 items-center justify-between gap-3 px-4">
        <h3 className="text-body font-medium text-fg">Proof</h3>
        {state.kind === "error" ? (
          <Button tabIndex={0} variant="secondary" size="md" onClick={state.retry}>
            Retry
          </Button>
        ) : (
          proof !== null &&
          proof.kind !== "unavailable" && (
            <Button
              tabIndex={0}
              variant="secondary"
              size="md"
              disabled={starting || !canRunProof(proof)}
              onClick={onRun}
            >
              <Icon icon={RefreshIcon} />
              {running ? "Running" : proof.kind === "ready" ? "Rerun proof" : "Run proof"}
            </Button>
          )
        )}
      </div>
      {failure !== null && (
        <p role="alert" className="px-4 py-1.5 text-label text-pretty text-danger">
          {failure}
        </p>
      )}
      {warning !== null && (
        <p role="status" className="flex items-center gap-2 px-4 py-1.5 text-label text-warning">
          <Icon icon={DangerTriangleIcon} className="size-3.5 shrink-0" />
          {warning}
        </p>
      )}
      {proof?.kind === "unavailable" && (
        <p className="px-4 pt-0.5 pb-1.5 text-label text-fg-muted">
          {UNAVAILABLE_LABEL[proof.reason]}
        </p>
      )}
      {proof?.kind === "not-run" && (
        <p className="px-4 pt-0.5 pb-1.5 text-label text-fg-muted">Not run yet</p>
      )}
      {proof?.kind === "ready" && <ProofEvidence bundle={proof.bundle} stale={warning !== null} />}
    </section>
  );
}

function ProofEvidence({
  bundle,
  stale,
}: {
  readonly bundle: ProofBundle;
  readonly stale: boolean;
}) {
  const { sha, branch, folder, dirty } = bindingParts(bundle.binding);
  const age = formatRelativeAge(bundle.completedAt ?? bundle.startedAt);

  return (
    <>
      <MetaLine className="px-4 pb-1.5 text-label text-fg-muted">
        <span title={bundle.binding.headSha} className="font-mono text-meta">
          {sha}
        </span>
        {branch !== null && <span className="min-w-0 truncate">{branch}</span>}
        <span title={bundle.binding.worktreePath} className="min-w-0 truncate">
          {folder}
        </span>
        {dirty && <span>With uncommitted changes</span>}
        {bundle.status === "interrupted" && <span className="text-warning">Interrupted</span>}
        <span className="tabular-nums">{age === "now" ? "Just now" : `${age} ago`}</span>
      </MetaLine>
      <ul className={cn("flex flex-col px-1", stale && "opacity-60")}>
        {bundle.checks.map((check) => (
          <CheckRow key={`${check.kind}:${check.directory}`} check={check} />
        ))}
      </ul>
    </>
  );
}

const STATUS_ICON: Record<
  ProofCheck["status"],
  { readonly icon: UiIcon; readonly label: string; readonly tone: string }
> = {
  pending: { icon: CircleIcon, label: "Waiting", tone: "text-fg-faint" },
  running: { icon: ClockCircleIcon, label: "Running", tone: "text-fg-secondary" },
  passed: { icon: CheckCircleIcon, label: "Passed", tone: "text-success" },
  failed: { icon: XCircleIcon, label: "Failed", tone: "text-danger" },
  "timed-out": { icon: ClockCircleIcon, label: "Timed out", tone: "text-danger" },
};

function CheckRow({ check }: { readonly check: ProofCheck }) {
  const [override, setOverride] = useState<boolean | null>(null);
  const excerptId = useId();
  const hasExcerpt = check.excerpt !== "";
  const open = hasExcerpt && (override ?? check.status === "failed");
  const { icon, label, tone } = STATUS_ICON[check.status];
  const inFolder = check.directory !== "" && check.directory !== ".";

  return (
    <li>
      <button
        type="button"
        tabIndex={0}
        disabled={!hasExcerpt}
        aria-expanded={hasExcerpt ? open : undefined}
        aria-controls={hasExcerpt ? excerptId : undefined}
        onClick={() => setOverride(!open)}
        className="flex min-h-9 w-full items-center gap-2.5 rounded-control px-3 py-1.5 text-left text-label outline-none transition-colors duration-(--dur-hover) enabled:cursor-pointer enabled:hover:bg-(--wash) focus-visible:shadow-focus"
      >
        <Icon icon={icon} label={label} className={cn("size-4 shrink-0", tone)} />
        <span className="w-20 shrink-0 text-fg">{CHECK_LABEL[check.kind]}</span>
        <span title={check.command} className="min-w-0 flex-1 truncate font-mono text-fg-muted">
          {inFolder && <span className="text-fg-secondary">{check.directory} </span>}
          {check.command}
        </span>
        <span className="shrink-0 text-fg-muted tabular-nums">{checkResult(check)}</span>
        <Icon
          icon={ChevronDownIcon}
          className={cn(
            "size-3.5 shrink-0 text-fg-muted transition-[rotate] duration-(--dur-hover) ease-hover",
            open && "rotate-180",
            !hasExcerpt && "invisible",
          )}
        />
      </button>
      <div id={excerptId}>
        {open && (
          <pre
            tabIndex={0}
            aria-label={`${CHECK_LABEL[check.kind]} output`}
            className="mx-3 mt-1 mb-2 max-h-72 overflow-auto rounded-control bg-canvas shadow-raised px-3 py-2.5 font-mono text-meta leading-[1.125rem] whitespace-pre-wrap wrap-anywhere text-fg-secondary outline-none focus-visible:shadow-focus"
          >
            {check.excerpt}
          </pre>
        )}
      </div>
    </li>
  );
}
