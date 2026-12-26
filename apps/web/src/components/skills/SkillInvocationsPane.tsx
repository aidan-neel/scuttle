import type { SkillUsage } from "@/lib/skillListing.ts";
import { SkillSparkline, SkillUsageChart } from "./SkillsUsageChart.tsx";

interface SkillInvocationsPaneProps {
  readonly usage: SkillUsage;
  readonly onSelectSkill: (skillId: string) => void;
}

const COLUMNS =
  "grid grid-cols-[minmax(10rem,13rem)_minmax(0,1fr)_118px_4.5rem_3.5rem] items-center gap-5 px-3";

const formatDuration = (ms: number | null): string => {
  if (ms === null) return "—";
  const secs = Math.max(1, Math.round(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
};

export function SkillInvocationsPane({ usage, onSelectSkill }: SkillInvocationsPaneProps) {
  const rows = [...usage.skills].sort((a, b) => b.count - a.count);

  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-8">
      <div className="mx-auto max-w-[60rem] pt-8 pb-16">
        <div className="px-3">
          <SkillUsageChart uses={usage.dailyTotals} windowDays={usage.windowDays} />
        </div>

        <div aria-label="Uses by skill" className="mt-10" role="table">
          <div className={`${COLUMNS} h-8 text-meta text-fg-muted`} role="row">
            <span role="columnheader">Skill</span>
            <span role="columnheader">Also runs</span>
            <span role="columnheader">Last {usage.windowDays} days</span>
            <span className="text-right" role="columnheader">
              Average
            </span>
            <span className="text-right" role="columnheader">
              Uses
            </span>
          </div>
          {rows.map((row) => (
            <div
              key={row.skillId}
              className={`${COLUMNS} relative h-10 rounded-control transition-colors duration-(--dur-hover) hover:bg-fg/4`}
              role="row"
            >
              <span className="flex min-w-0" role="cell">
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => onSelectSkill(row.skillId)}
                  className="flex min-w-0 cursor-pointer truncate outline-none after:absolute after:inset-0 after:rounded-control focus-visible:after:shadow-focus"
                >
                  <code className="truncate font-mono text-[0.8125rem] text-fg">
                    /{row.skillId}
                  </code>
                </button>
              </span>
              <span className="flex min-w-0 gap-3 truncate text-fg-secondary" role="cell">
                {row.invokes.slice(0, 4).map((id) => (
                  <code key={id} className="font-mono text-[0.8125rem]">
                    /{id}
                  </code>
                ))}
              </span>
              <span role="cell">
                <SkillSparkline uses={row.dailyCounts} />
              </span>
              <span className="text-right text-label text-fg-secondary tabular-nums" role="cell">
                {formatDuration(row.avgDurationMs)}
              </span>
              <span className="text-right text-label text-fg tabular-nums" role="cell">
                {row.count}
              </span>
            </div>
          ))}
        </div>
        {rows.length === 0 && (
          <p className="px-3 py-4 text-label text-fg-muted">No skills to show.</p>
        )}
      </div>
    </div>
  );
}
