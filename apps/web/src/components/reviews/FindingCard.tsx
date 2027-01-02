import { ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import type { ReviewFinding } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { useId } from "react";
import { CodeBlock } from "@/components/thread/MarkdownCodeBlock.tsx";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { InlineCodeText } from "@/components/ui/CodePill.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MetaLine } from "@/components/ui/MetaLine.tsx";
import { cn } from "@/lib/utils.ts";
import { FindingActions } from "./FindingActions.tsx";
import { agreementLabel, FindingVotes } from "./FindingVotes.tsx";
import { SeverityText } from "./ReviewBadges.tsx";
import {
  CATEGORY_LABEL,
  EVIDENCE_LABEL,
  findingLocation,
  VERIFICATION_LABEL,
} from "./reviewModel.ts";

function FindingBody({ finding }: { readonly finding: ReviewFinding }) {
  return (
    <div className="flex flex-col gap-4 px-4 pt-1 pb-4 text-body">
      <MarkdownView content={finding.summary} />
      <section className="flex flex-col items-start gap-1.5">
        <h4 className="text-label font-medium text-fg-secondary">
          {EVIDENCE_LABEL[finding.evidenceKind]}
        </h4>
        <div className="w-full min-w-0 text-fg-secondary">
          <MarkdownView content={finding.evidence} />
        </div>
        {finding.verificationNote !== undefined && (
          <p className="text-label text-pretty wrap-anywhere text-fg-muted">
            <InlineCodeText text={finding.verificationNote} />
          </p>
        )}
      </section>
      {finding.adjudication !== undefined && <FindingVotes votes={finding.adjudication.votes} />}
      {finding.suggestedPatch !== undefined && (
        <section aria-label="Suggested patch" className="min-w-0">
          <h4 className="mb-1.5 text-label font-medium text-fg-secondary">Suggested patch</h4>
          <CodeBlock code={finding.suggestedPatch} lang="diff" />
        </section>
      )}
      {finding.dismissReason !== undefined && finding.state === "dismissed" && (
        <p className="text-label text-pretty wrap-anywhere text-fg-secondary">
          Dismissed: {finding.dismissReason}
        </p>
      )}
      <FindingActions finding={finding} />
    </div>
  );
}

export function FindingCard({
  finding,
  expanded,
  onToggle,
  onOpenLocation,
}: {
  readonly finding: ReviewFinding;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  /** Null when the file is not part of the reviewed diff. */
  readonly onOpenLocation: (() => void) | null;
}) {
  const bodyId = useId();
  const location = findingLocation(finding);
  const agreement = agreementLabel(finding.adjudication?.agreement);

  return (
    <article data-finding={finding.id} className="scroll-m-4 rounded-card bg-panel shadow-raised">
      <div className="group relative px-4 py-3">
        <button
          type="button"
          tabIndex={0}
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex w-full cursor-pointer items-start gap-2.5 text-left outline-none after:absolute after:inset-0 after:rounded-card after:transition-colors after:duration-(--dur-hover) focus-visible:after:shadow-focus"
        >
          <span className="min-w-0 flex-1 text-body leading-5 font-medium text-pretty wrap-anywhere text-fg">
            <InlineCodeText text={finding.title} />
          </span>
          <span className="grid h-5 shrink-0 place-items-center">
            <Icon
              icon={ChevronDownIcon}
              className={cn(
                "size-4 text-fg-muted transition-[rotate,color] duration-(--dur-hover) ease-hover group-hover:text-fg",
                expanded && "rotate-180",
              )}
            />
          </span>
        </button>
        <MetaLine className="mt-1 text-label text-fg-muted">
          <SeverityText severity={finding.severity} />
          <span>{CATEGORY_LABEL[finding.category]}</span>
          <span className={finding.verificationStatus === "refuted" ? "text-danger" : undefined}>
            {VERIFICATION_LABEL[finding.verificationStatus]}
          </span>
          {agreement !== null && <span>{agreement}</span>}
          {onOpenLocation === null ? (
            <span title={location} className="min-w-0 truncate font-mono text-meta">
              {location}
            </span>
          ) : (
            <button
              type="button"
              tabIndex={0}
              title={location}
              aria-label={`Show ${location} in the diff`}
              onClick={onOpenLocation}
              className="relative z-10 min-w-0 cursor-pointer truncate rounded-[0.25rem] font-mono text-meta outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
            >
              {location}
            </button>
          )}
        </MetaLine>
      </div>
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {expanded && (
            <HeightReveal>
              <FindingBody finding={finding} />
            </HeightReveal>
          )}
        </AnimatePresence>
      </div>
    </article>
  );
}
