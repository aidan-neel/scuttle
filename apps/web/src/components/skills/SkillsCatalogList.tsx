import type { ExternalSkill, ScuttleSkill } from "@scuttle/contracts";
import { SearchField } from "@/components/settings/primitives.tsx";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { repositoryLabel } from "@/lib/externalSkills.ts";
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

type SkillGroupId = "workflows" | "principles" | "verification" | "personal" | "external" | "other";

const GROUP_ORDER: ReadonlyArray<{ readonly id: SkillGroupId; readonly label: string }> = [
  { id: "workflows", label: "Workflows" },
  { id: "principles", label: "Principles" },
  { id: "verification", label: "Verification" },
  { id: "personal", label: "Personal" },
  { id: "external", label: "From Git" },
  { id: "other", label: "Other" },
];

const groupForSkill = (skill: ScuttleSkill): SkillGroupId => {
  if (skill.source === "personal") return "personal";
  if (skill.source === "external") return "external";
  if (WORKFLOW_IDS.has(skill.id)) return "workflows";
  if (skill.id.startsWith("principle-")) return "principles";
  if (VERIFICATION_IDS.has(skill.id) || skill.id.includes("verification")) return "verification";
  return "other";
};

interface SkillsCatalogListProps {
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly visible: ReadonlyArray<ScuttleSkill>;
  /** Git skills with no readable SKILL.md. They stay listed so they can be repaired or removed. */
  readonly unloadable: ReadonlyArray<ExternalSkill>;
  readonly loadError: string | null;
  readonly emptyMessage: string;
  readonly activeSkillId: string | null;
  readonly editedSet: ReadonlySet<string>;
  /** Skills whose Git source has an update or a problem. */
  readonly updateSet: ReadonlySet<string>;
  readonly onSelectSkill: (id: string) => void;
}

export function SkillsCatalogList({
  query,
  onQueryChange,
  visible,
  unloadable,
  loadError,
  emptyMessage,
  activeSkillId,
  editedSet,
  updateSet,
  onSelectSkill,
}: SkillsCatalogListProps) {
  const grouped = GROUP_ORDER.map((entry) => ({
    ...entry,
    items: visible.filter((skill) => groupForSkill(skill) === entry.id),
    unloadable: entry.id === "external" ? unloadable : [],
  })).filter((group) => group.items.length > 0 || group.unloadable.length > 0);

  const flagFor = (id: string): string | null => {
    if (updateSet.has(id)) return "Needs attention";
    return editedSet.has(id) ? "Edited locally" : null;
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden max-md:flex-[2]">
      <div className="shrink-0 px-4 pt-1 pb-2">
        <SearchField
          value={query}
          onChange={onQueryChange}
          placeholder="Filter skills"
          className="h-9 rounded-control bg-raised shadow-raised px-3"
        />
      </div>

      <div className="scrollbar-none flex-1 overflow-y-auto px-4 pb-6">
        {loadError !== null && (
          <div className="px-1.5 pb-2">
            <FeedbackLine feedback={{ tone: "error", text: loadError }} />
          </div>
        )}
        {grouped.length === 0 ? (
          <p className="px-2.5 py-6 text-label text-fg-muted">{emptyMessage}</p>
        ) : (
          <div className="space-y-4">
            {grouped.map((group) => (
              <section key={group.id}>
                <h2 className="px-2.5 pb-1 text-meta font-medium text-fg-muted">{group.label}</h2>
                <div className="space-y-0.5">
                  {group.items.map((skill) => (
                    <CatalogRow
                      key={skill.id}
                      id={skill.id}
                      detail={skill.description}
                      selected={activeSkillId === skill.id}
                      flag={flagFor(skill.id)}
                      onSelect={() => onSelectSkill(skill.id)}
                    />
                  ))}
                  {group.unloadable.map((skill) => (
                    <CatalogRow
                      key={skill.id}
                      id={skill.id}
                      detail={repositoryLabel(skill.repoUrl)}
                      selected={activeSkillId === skill.id}
                      flag={flagFor(skill.id)}
                      onSelect={() => onSelectSkill(skill.id)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CatalogRow({
  id,
  detail,
  selected,
  flag,
  onSelect,
}: {
  readonly id: string;
  readonly detail: string;
  readonly selected: boolean;
  /** Why this skill wants a look, or null. */
  readonly flag: string | null;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className={cn(
        "flex h-9 w-full cursor-pointer items-center gap-3 rounded-control px-2.5 text-left outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
        selected ? "bg-selected text-fg" : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
      )}
    >
      <span className="w-40 shrink-0 truncate font-mono text-[0.8125rem] text-fg">/{id}</span>
      <span className="min-w-0 flex-1 truncate text-label text-fg-muted">{detail}</span>
      {flag !== null && (
        <span className="flex shrink-0 items-center gap-2 text-meta text-fg-secondary">
          <span aria-hidden className="size-1.5 rotate-45 rounded-[1px] bg-warning" />
          {flag}
        </span>
      )}
    </button>
  );
}
