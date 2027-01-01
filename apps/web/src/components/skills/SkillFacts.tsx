import { Check as CheckIcon, Copy as CopyIcon } from "@mynaui/icons-react";
import type { HarnessSyncState } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { SkillUsage } from "@/lib/skillListing.ts";
import { HarnessMark } from "./HarnessMark.tsx";
import { SkillSparkline } from "./SkillsUsageChart.tsx";

interface SkillFactsProps {
  readonly harnesses: ReadonlyArray<HarnessSyncState>;
  readonly syncBusy: boolean;
  readonly directory: string;
  readonly copied: boolean;
  readonly stat: SkillUsage["skills"][number] | null;
  readonly windowDays: number;
  /** Null when the Git section above already says where the skill comes from. */
  readonly sourceLabel: string | null;
  readonly onSyncHarnesses: () => void;
  readonly onCopyDirectory: () => void;
}

export function SkillFacts({
  harnesses,
  syncBusy,
  directory,
  copied,
  stat,
  windowDays,
  sourceLabel,
  onSyncHarnesses,
  onCopyDirectory,
}: SkillFactsProps) {
  const installed = harnesses.filter((harness) => harness.status !== "not-installed");
  const outdated = installed.filter((harness) => harness.status !== "synced");

  return (
    <dl className="text-label">
      {installed.length > 0 && (
        <Fact label="Harnesses">
          <span className="flex items-center gap-1.5">
            {installed.map((harness) => (
              <span key={harness.id} title={harness.name} className="flex">
                <HarnessMark harnessId={harness.id} />
              </span>
            ))}
          </span>
          {outdated.length > 0 ? (
            <Button variant="secondary" size="sm" disabled={syncBusy} onClick={onSyncHarnesses}>
              <span aria-hidden className="size-1.5 shrink-0 rotate-45 rounded-[1px] bg-warning" />
              Update
            </Button>
          ) : (
            <span className="text-fg-muted">Up to date</span>
          )}
        </Fact>
      )}
      <Fact label="Folder">
        <span className="truncate" title={directory}>
          {directory}
        </span>
        <button
          type="button"
          tabIndex={0}
          onClick={onCopyDirectory}
          aria-label="Copy skill folder path"
          className="cursor-pointer rounded-chip p-0.5 text-fg-muted outline-none hover:text-fg focus-visible:shadow-focus"
        >
          <Icon icon={copied ? CheckIcon : CopyIcon} className="size-3.5" />
        </button>
      </Fact>
      {stat !== null && (
        <Fact label={`Last ${windowDays} days`}>
          <SkillSparkline uses={stat.dailyCounts} />
          <span className="tabular-nums">{stat.count} uses</span>
        </Fact>
      )}
      {sourceLabel !== null && <Fact label="Source">{sourceLabel}</Fact>}
    </dl>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex h-8 items-center justify-between gap-3">
      <dt className="shrink-0 text-fg-muted">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2.5 text-fg">{children}</dd>
    </div>
  );
}
