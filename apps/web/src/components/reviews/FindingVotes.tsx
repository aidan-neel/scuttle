import { Code as CodeIcon, Search as SearchIcon } from "@mynaui/icons-react";
import type {
  FindingAgreement,
  FindingVote,
  FindingVoter,
  ProviderSnapshot,
} from "@scuttle/contracts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { InlineCodeText } from "@/components/ui/CodePill.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { modelLabel } from "@/lib/modelName.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { CHECK_LABEL } from "./proofModel.ts";
import { Tag } from "./ReviewBadges.tsx";

const STANCE: Record<FindingVote["stance"], { readonly label: string; readonly tone: string }> = {
  flagged: { label: "Flagged", tone: "text-fg-secondary" },
  confirmed: { label: "Confirmed", tone: "text-success" },
  refuted: { label: "Disagreed", tone: "text-danger" },
  silent: { label: "Didn't flag", tone: "text-fg-muted" },
};

export function AgreementTag({ agreement }: { readonly agreement: FindingAgreement | undefined }) {
  if (agreement === undefined || agreement === "single") return null;
  return agreement === "consensus" ? <Tag tone="success">Agreed</Tag> : <Tag>Disputed</Tag>;
}

const voterName = (voter: FindingVoter, providers: ReadonlyArray<ProviderSnapshot>): string => {
  switch (voter.kind) {
    case "model":
      return modelLabel(providers, voter.selection.model);
    case "detector":
      return "Detector";
    case "check":
      return CHECK_LABEL[voter.check];
  }
};

export function FindingVotes({ votes }: { readonly votes: ReadonlyArray<FindingVote> }) {
  const providers = useWorkspaceSelector((state) => state.providers);
  if (votes.length < 2) return null;

  return (
    <section aria-label="Votes" className="flex flex-col gap-1.5 text-label">
      <h4 className="font-medium text-fg-secondary">Votes</h4>
      <ul className="flex flex-col gap-1.5">
        {votes.map(({ voter, stance, note }, index) => (
          <li key={index} className="flex items-start gap-2">
            <span className="grid h-4 shrink-0 place-items-center">
              {voter.kind === "model" ? (
                <BrandLogo brand={voter.selection.providerKind} className="size-3.5" />
              ) : (
                <Icon
                  icon={voter.kind === "check" ? CodeIcon : SearchIcon}
                  className="size-3.5 text-fg-muted"
                />
              )}
            </span>
            <span className="min-w-0 text-pretty wrap-anywhere">
              <span className="text-fg">{voterName(voter, providers)}</span>{" "}
              <span className={cn("ml-1", STANCE[stance].tone)}>{STANCE[stance].label}</span>
              {note !== undefined && (
                <span className="block text-fg-muted">
                  <InlineCodeText text={note} />
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
