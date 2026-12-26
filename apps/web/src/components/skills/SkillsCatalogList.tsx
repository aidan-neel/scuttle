import type { HarnessSyncState, ScuttleSkill } from "@scuttle/contracts";
import { SearchField } from "@/components/settings/primitives.tsx";
import { cn } from "@/lib/utils.ts";

const WORKFLOW_IDS = new Set([
  "go",
  "full-send",
  "full-stop",
  "council",
  "hill",
  "babysit-pr",
  "modernize",
  "swarm",
  "arena",
  "interrogate",
  "research",
  "design",
  "architect",
]);

const VERIFICATION_IDS = new Set([
  "control-ui",
  "control-cli",
  "tdd",
  "deslop",
  "codehygiene",
  "no-comments",
  "blast-radius",
  "benchmark-checklist",
  "testing-best-practices",
]);

type SkillGroupId = "workflows" | "principles" | "verification" | "personal" | "other";

const GROUP_ORDER: ReadonlyArray<{ readonly id: SkillGroupId; readonly label: string }> = [
  { id: "workflows", label: "Workflows" },
  { id: "principles", label: "Principles" },
  { id: "verification", label: "Verification" },
  { id: "personal", label: "Personal" },
  { id: "other", label: "Other" },
];

const groupForSkill = (skill: ScuttleSkill): SkillGroupId => {
  if (skill.source === "personal") return "personal";
  if (WORKFLOW_IDS.has(skill.id)) return "workflows";
  if (skill.id.startsWith("principle-")) return "principles";
  if (VERIFICATION_IDS.has(skill.id) || skill.id.includes("verification")) return "verification";
  return "other";
};

function HarnessDots({
  harnesses,
  isEdited,
}: {
  readonly harnesses: ReadonlyArray<HarnessSyncState>;
  readonly isEdited: boolean;
}) {
  if (harnesses.length === 0) {
    return isEdited ? (
      <span
        title="Modified locally"
        className="size-1.5 shrink-0 rotate-45 rounded-[1px] bg-warning"
      />
    ) : null;
  }
  return (
    <span className="flex shrink-0 items-center gap-1.5" aria-hidden="true">
      {harnesses.slice(0, 4).map((harness) => {
        const needsAttention = harness.status === "behind" || harness.status === "conflict";
        if (needsAttention || isEdited) {
          return (
            <span
              key={harness.id}
              title={`${harness.name}: ${harness.status}`}
              className="size-1.5 shrink-0 rotate-45 rounded-[1px] bg-warning"
            />
          );
        }
        return (
          <span
            key={harness.id}
            title={`${harness.name}: ${harness.status}`}
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              harness.status === "synced" ? "bg-success/80" : "bg-fg-faint/50",
            )}
          />
        );
      })}
    </span>
  );
}

interface SkillsCatalogListProps {
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly visible: ReadonlyArray<ScuttleSkill>;
  readonly emptyMessage: string;
  readonly activeSkillId: string | null;
  readonly harnesses: ReadonlyArray<HarnessSyncState>;
  readonly editedSet: ReadonlySet<string>;
  readonly onSelectSkill: (skill: ScuttleSkill) => void;
}

export function SkillsCatalogList({
  query,
  onQueryChange,
  visible,
  emptyMessage,
  activeSkillId,
  harnesses,
  editedSet,
  onSelectSkill,
}: SkillsCatalogListProps) {
  const grouped = GROUP_ORDER.map((entry) => ({
    ...entry,
    items: visible.filter((skill) => groupForSkill(skill) === entry.id),
  })).filter((group) => group.items.length > 0);

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 px-4 pt-1 pb-2">
        <SearchField
          value={query}
          onChange={onQueryChange}
          placeholder="Filter skills"
          className="h-9 rounded-control bg-raised px-3"
        />
      </div>

      <div className="scrollbar-none flex-1 overflow-y-auto px-4 pb-6">
        {grouped.length === 0 ? (
          <p className="px-2.5 py-6 text-label text-fg-muted">{emptyMessage}</p>
        ) : (
          <div className="space-y-4">
            {grouped.map((group) => (
              <section key={group.id}>
                <h2 className="px-2.5 pb-1 text-meta font-medium text-fg-muted">{group.label}</h2>
                <div className="space-y-0.5">
                  {group.items.map((skill) => {
                    const selected = activeSkillId === skill.id;
                    return (
                      <button
                        key={skill.id}
                        type="button"
                        tabIndex={0}
                        onClick={() => onSelectSkill(skill)}
                        className={cn(
                          "flex h-9 w-full cursor-pointer items-center gap-3 rounded-control px-2.5 text-left transition-colors duration-(--dur-hover)",
                          selected
                            ? "bg-selected text-fg"
                            : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
                        )}
                      >
                        <span className="w-40 shrink-0 truncate font-mono text-[0.8125rem] text-fg">
                          /{skill.id}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-label text-fg-muted">
                          {skill.description}
                        </span>
                        <HarnessDots harnesses={harnesses} isEdited={editedSet.has(skill.id)} />
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
