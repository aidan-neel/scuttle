import type { SkillInvocationStat, SkillsInvocationReport } from "@scuttle/contracts";
import { useState } from "react";
import { cn } from "@/lib/utils.ts";

interface SkillInvocationsPaneProps {
  readonly report: SkillsInvocationReport;
  readonly onSelectSkill: (skillId: string) => void;
}

const PREFERRED_ENTRY_ORDER = [
  "full-send",
  "go",
  "full-stop",
  "council",
  "hill",
  "babysit-pr",
  "design",
  "teach",
  "modernize",
];

const formatDuration = (ms: number | null): string => {
  if (ms === null) return "—";
  const secs = Math.max(1, Math.round(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
};

function Sparkline({
  counts,
  className,
}: {
  readonly counts: ReadonlyArray<number>;
  readonly className?: string;
}) {
  const max = Math.max(1, ...counts);
  return (
    <div aria-hidden className={cn("flex h-4 items-end gap-[2px]", className)}>
      {counts.map((value, idx) => {
        const heightPct = value > 0 ? Math.max(22, Math.round((value / max) * 100)) : 12;
        return (
          <span
            key={idx}
            style={{ height: `${heightPct}%` }}
            className={cn(
              "w-[3px] rounded-full transition-colors",
              value > 0 ? "bg-primary/80" : "bg-fg/10",
            )}
          />
        );
      })}
    </div>
  );
}

function InvocationFlowDiagram({
  report,
  rootSkill,
  byId,
  onSelectSkill,
}: {
  readonly report: SkillsInvocationReport;
  readonly rootSkill: SkillInvocationStat;
  readonly byId: ReadonlyMap<string, SkillInvocationStat>;
  readonly onSelectSkill: (skillId: string) => void;
}) {
  const directIds = rootSkill.invokes.slice(0, 8);
  const directSet = new Set([rootSkill.skillId, ...directIds]);
  const secondHopSet = new Set<string>();
  const secondHopEdges: Array<{ readonly fromIndex: number; readonly toId: string }> = [];

  directIds.forEach((directId, idx) => {
    const stat = byId.get(directId);
    if (stat === undefined) return;
    for (const nextId of stat.invokes) {
      if (directSet.has(nextId)) continue;
      if (secondHopSet.size >= 6 && !secondHopSet.has(nextId)) continue;
      secondHopSet.add(nextId);
      secondHopEdges.push({ fromIndex: idx, toId: nextId });
    }
  });

  const secondHopIds = [...secondHopSet];
  const hasSecondHop = secondHopIds.length > 0;
  const maxRows = Math.max(1, directIds.length, secondHopIds.length);
  const rowHeight = 36;
  const padY = 20;
  const svgHeight = Math.max(150, maxRows * rowHeight + padY * 2);
  const svgWidth = hasSecondHop ? 680 : 480;

  const col1X = 16;
  const nodeW = 148;
  const nodeH = 28;
  const col2X = hasSecondHop ? 256 : 272;
  const col3X = 508;

  const yFor = (index: number, total: number) => {
    const span = total * rowHeight;
    const start = (svgHeight - span) / 2 + (rowHeight - nodeH) / 2;
    return start + index * rowHeight;
  };

  const rootY = yFor(0, 1);

  return (
    <div className="overflow-x-auto rounded-card border border-line bg-canvas p-3">
      {directIds.length === 0 ? (
        <p className="py-6 text-center text-label text-fg-muted">
          <code>{rootSkill.skillId}</code> does not reference other skills directly.
        </p>
      ) : (
        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="h-auto w-full min-w-[440px]"
          role="img"
          aria-label={`Skills invoked by ${rootSkill.skillId}`}
        >
          {directIds.map((targetId, idx) => {
            const x1 = col1X + nodeW;
            const y1 = rootY + nodeH / 2;
            const x2 = col2X;
            const y2 = yFor(idx, directIds.length) + nodeH / 2;
            const midX = (x1 + x2) / 2;
            return (
              <path
                key={`e1-${targetId}`}
                d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="var(--color-edge-strong)"
                strokeWidth="1.25"
              />
            );
          })}

          {secondHopEdges.map((edge, idx) => {
            const toIdx = secondHopIds.indexOf(edge.toId);
            if (toIdx === -1) return null;
            const x1 = col2X + nodeW;
            const y1 = yFor(edge.fromIndex, directIds.length) + nodeH / 2;
            const x2 = col3X;
            const y2 = yFor(toIdx, secondHopIds.length) + nodeH / 2;
            const midX = (x1 + x2) / 2;
            return (
              <path
                key={`e2-${idx}-${edge.toId}`}
                d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="var(--color-line)"
                strokeWidth="1.15"
              />
            );
          })}

          {/* Root trigger node */}
          <g onClick={() => onSelectSkill(rootSkill.skillId)} className="cursor-pointer">
            <rect
              x={col1X}
              y={rootY}
              width={nodeW}
              height={nodeH}
              rx={6}
              fill="var(--color-selected)"
              stroke="var(--color-primary)"
              strokeWidth="1.25"
            />
            <text
              x={col1X + 10}
              y={rootY + 18}
              fill="var(--color-fg)"
              fontSize="11.5"
              fontFamily="var(--font-mono)"
              fontWeight="500"
            >
              /{rootSkill.skillId.slice(0, 14)}
            </text>
            {rootSkill.count > 0 && (
              <text
                x={col1X + nodeW - 10}
                y={rootY + 18}
                textAnchor="end"
                fill="var(--color-input)"
                fontSize="10.5"
                fontFamily="var(--font-mono)"
              >
                {rootSkill.count}×
              </text>
            )}
          </g>

          {/* Direct invoked skills */}
          {directIds.map((targetId, idx) => {
            const y = yFor(idx, directIds.length);
            const stat = byId.get(targetId);
            const count = stat?.count ?? 0;
            return (
              <g key={targetId} onClick={() => onSelectSkill(targetId)} className="cursor-pointer">
                <rect
                  x={col2X}
                  y={y}
                  width={nodeW}
                  height={nodeH}
                  rx={6}
                  fill="var(--color-panel)"
                  stroke="var(--color-edge)"
                  strokeWidth="1"
                />
                <text
                  x={col2X + 10}
                  y={y + 18}
                  fill="var(--color-fg-secondary)"
                  fontSize="11"
                  fontFamily="var(--font-mono)"
                >
                  {targetId.length > 16 ? `${targetId.slice(0, 15)}…` : targetId}
                </text>
                {count > 0 && (
                  <text
                    x={col2X + nodeW - 10}
                    y={y + 18}
                    textAnchor="end"
                    fill="var(--color-fg-muted)"
                    fontSize="10"
                    fontFamily="var(--font-mono)"
                  >
                    {count}×
                  </text>
                )}
              </g>
            );
          })}

          {/* 2nd-hop downstream skills */}
          {secondHopIds.map((targetId, idx) => {
            const y = yFor(idx, secondHopIds.length);
            return (
              <g key={targetId} onClick={() => onSelectSkill(targetId)} className="cursor-pointer">
                <rect
                  x={col3X}
                  y={y}
                  width={nodeW}
                  height={nodeH}
                  rx={6}
                  fill="var(--color-canvas)"
                  stroke="var(--color-line)"
                  strokeWidth="1"
                />
                <text
                  x={col3X + 10}
                  y={y + 18}
                  fill="var(--color-fg-muted)"
                  fontSize="10.5"
                  fontFamily="var(--font-mono)"
                >
                  {targetId.length > 16 ? `${targetId.slice(0, 15)}…` : targetId}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {rootSkill.invokes.length > 8 && (
        <p className="mt-2 text-right font-mono text-meta text-fg-faint">
          Showing 8 of {rootSkill.invokes.length} direct skills ({report.totalEdges} total edges)
        </p>
      )}
    </div>
  );
}

export function SkillInvocationsPane({ report, onSelectSkill }: SkillInvocationsPaneProps) {
  const byId = new Map(report.skills.map((s) => [s.skillId, s]));

  const entryCandidates = [
    ...PREFERRED_ENTRY_ORDER.map((id) => byId.get(id)).filter(
      (item): item is SkillInvocationStat => item !== undefined && item.invokes.length > 0,
    ),
    ...report.skills.filter(
      (item) => item.invokes.length > 0 && !PREFERRED_ENTRY_ORDER.includes(item.skillId),
    ),
  ].slice(0, 10);

  const [selectedRootId, setSelectedRootId] = useState<string | null>(
    entryCandidates[0]?.skillId ?? report.skills[0]?.skillId ?? null,
  );

  const rootSkill =
    (selectedRootId !== null ? byId.get(selectedRootId) : undefined) ??
    entryCandidates[0] ??
    report.skills[0] ??
    null;

  const topRows = report.skills.slice(0, 14);

  return (
    <div className="scrollbar-none flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-card border border-line bg-panel px-3.5 py-2.5">
          <div className="text-meta text-fg-faint">Invocations ({report.windowDays}d)</div>
          <div className="mt-1 flex items-end justify-between gap-2">
            <span className="font-mono text-title font-semibold text-fg">
              {report.totalInvocations}
            </span>
            <Sparkline counts={report.dailyTotals} />
          </div>
        </div>
        <div className="rounded-card border border-line bg-panel px-3.5 py-2.5">
          <div className="text-meta text-fg-faint">Active skills</div>
          <div className="mt-1 font-mono text-title font-semibold text-fg">
            {report.activeSkillsCount}
            <span className="text-meta font-normal text-fg-faint"> / {report.skills.length}</span>
          </div>
        </div>
        <div className="rounded-card border border-line bg-panel px-3.5 py-2.5">
          <div className="text-meta text-fg-faint">Most invoked</div>
          <div className="mt-1 truncate font-mono text-label font-medium text-fg">
            {report.topSkillId ?? "—"}
          </div>
        </div>
        <div className="rounded-card border border-line bg-panel px-3.5 py-2.5">
          <div className="text-meta text-fg-faint">Call graph edges</div>
          <div className="mt-1 font-mono text-title font-semibold text-fg">{report.totalEdges}</div>
        </div>
      </div>

      {rootSkill !== null && (
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-label font-medium text-fg">What gets invoked</h2>
            <span className="text-meta text-fg-faint">Click any node to inspect</span>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {entryCandidates.map((entry) => {
              const active = entry.skillId === rootSkill.skillId;
              return (
                <button
                  key={entry.skillId}
                  type="button"
                  tabIndex={0}
                  onClick={() => setSelectedRootId(entry.skillId)}
                  className={cn(
                    "cursor-pointer rounded-chip px-2 py-1 font-mono text-meta transition-colors",
                    active
                      ? "bg-fg/10 font-medium text-fg"
                      : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary",
                  )}
                >
                  /{entry.skillId}
                </button>
              );
            })}
          </div>

          <InvocationFlowDiagram
            report={report}
            rootSkill={rootSkill}
            byId={byId}
            onSelectSkill={onSelectSkill}
          />
        </section>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-label font-medium text-fg">Invocation stats</h3>
          <span className="text-meta text-fg-faint">Last {report.windowDays} days</span>
        </div>

        <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-panel">
          {topRows.map((row) => (
            <button
              key={row.skillId}
              type="button"
              tabIndex={0}
              onClick={() => onSelectSkill(row.skillId)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-(--wash)"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <code className="truncate font-mono text-label text-fg">{row.skillId}</code>
                  {row.invokes.length > 0 && (
                    <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
                      calls {row.invokes.length}
                    </span>
                  )}
                  {row.invokedBy.length > 0 && (
                    <span className="text-meta text-fg-faint">
                      called by {row.invokedBy.length}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-4">
                <Sparkline counts={row.dailyCounts} />
                <span className="w-12 text-right font-mono text-meta text-fg-muted">
                  {formatDuration(row.avgDurationMs)}
                </span>
                <span className="w-9 text-right font-mono text-label font-medium text-fg">
                  {row.count}
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
