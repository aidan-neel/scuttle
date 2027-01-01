import { describeApiError } from "@scuttle/client-runtime";
import type { ScuttleSkill, SkillSettings } from "@scuttle/contracts";
import { useState } from "react";
import { Skeleton } from "skullet/react";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { moveRovingFocus } from "@/lib/rovingFocus.ts";
import { listedSkills } from "@/lib/skillListing.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { SETTINGS_STACK, SearchField, SettingsGroup, SwitchRow } from "./primitives.tsx";
import { SkillsListSkeleton } from "./SettingsSkeletons.tsx";
import { SkillSourcesGroup } from "./SkillSourcesGroup.tsx";

export function SkillsToggleGroup({
  settings,
  error,
  onEnabledChange,
}: {
  readonly settings: SkillSettings | null;
  readonly error: string | null;
  readonly onEnabledChange: (enabled: boolean) => void;
}) {
  return (
    <SettingsGroup title="Availability">
      <SwitchRow
        title="Use skills"
        description="Let agents load the built-in and personal /scuttle:* skills. Off by default."
        checked={settings?.enabled ?? false}
        disabled={settings === null}
        onCheckedChange={onEnabledChange}
      />
      {error !== null && (
        <div className="px-4 py-2">
          <FeedbackLine feedback={{ tone: "error", text: error }} />
        </div>
      )}
    </SettingsGroup>
  );
}

const emptyListMessage = (
  skillCount: number,
  settings: SkillSettings | null,
  query: string,
): string => {
  if (skillCount > 0) return `No skills match “${query.trim()}”.`;
  return settings?.enabled === false
    ? "No personal skills yet. Scuttle's own skills are off."
    : "No skills yet.";
};

export function SkillsSection({
  selectedSkillId,
  onSelectSkill,
}: {
  readonly selectedSkillId: string | null;
  readonly onSelectSkill: (skill: ScuttleSkill) => void;
}) {
  const loading = useWorkspaceSelector((s) => s.loading);
  const catalog = useWorkspaceSelector((s) => s.skills);
  const skillSettings = useWorkspaceSelector((s) => s.skillSettings);
  const skills = listedSkills(catalog, skillSettings);
  const { updateSkillSettings } = useWorkspaceActions();
  const [toggleError, setToggleError] = useState<string | null>(null);
  const isInitialLoading = loading && (catalog.length === 0 || skillSettings === null);
  const [query, setQuery] = useState("");
  const [lastFocusedId, setLastFocusedId] = useState<string | null>(null);
  const normalized = query
    .trim()
    .toLowerCase()
    .replace(/^\/?(?:scuttle|skuttle):/, "");

  const visible =
    normalized.length === 0
      ? skills
      : skills.filter(
          (skill) =>
            skill.id.toLowerCase().includes(normalized) ||
            skill.command.toLowerCase().includes(normalized) ||
            skill.description.toLowerCase().includes(normalized),
        );

  const visibleIds = visible.map((skill) => skill.id);
  const focusId =
    [lastFocusedId, selectedSkillId].find((id) => id !== null && visibleIds.includes(id)) ??
    visibleIds[0];

  const setEnabled = (enabled: boolean) => {
    setToggleError(null);
    updateSkillSettings({ enabled }).catch((cause: unknown) => {
      setToggleError(describeApiError(cause, "Could not save the skills setting."));
    });
  };

  return (
    <div className={SETTINGS_STACK}>
      <SkillsToggleGroup
        settings={skillSettings}
        error={toggleError}
        onEnabledChange={setEnabled}
      />
      <SkillSourcesGroup />
      <SettingsGroup
        title={
          isInitialLoading
            ? "Skills"
            : `${skills.length} ${skills.length === 1 ? "skill" : "skills"}`
        }
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search skills"
            className="flex-1"
          />
          {!isInitialLoading && (
            <span className="shrink-0 px-1 font-mono text-meta text-fg-faint">
              {visible.length === skills.length
                ? `${skills.length}`
                : `${visible.length}/${skills.length}`}
            </span>
          )}
        </div>
        {isInitialLoading ? (
          <Skeleton loading id="settings-skills" label="Loading skills">
            <SkillsListSkeleton />
          </Skeleton>
        ) : (
          <div role="group" aria-label="Skills" onKeyDown={moveRovingFocus}>
            {visible.map((skill) => {
              const selected = selectedSkillId === skill.id;
              const descriptionId = `skill-description-${skill.id}`;
              return (
                <button
                  key={skill.id}
                  type="button"
                  data-roving-item=""
                  tabIndex={skill.id === focusId ? 0 : -1}
                  aria-current={selected ? "true" : undefined}
                  aria-label={skill.hidden ? `${skill.command}, slash only` : skill.command}
                  aria-describedby={skill.description.length > 0 ? descriptionId : undefined}
                  onFocus={() => setLastFocusedId(skill.id)}
                  onClick={() => onSelectSkill(skill)}
                  className={cn(
                    "flex w-full cursor-pointer flex-col gap-1 px-4 py-3 text-left outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
                    selected ? "bg-fg/[0.06]" : "hover:bg-(--wash)",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <code className="font-mono text-label font-medium text-fg">
                      {skill.command}
                    </code>
                    {skill.source === "personal" && (
                      <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
                        {skill.overridesBuiltIn === true
                          ? "Personal, overrides built-in"
                          : "Personal"}
                      </span>
                    )}
                    {skill.source === "external" && (
                      <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
                        From Git
                      </span>
                    )}
                    {skill.hidden && (
                      <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
                        Slash only
                      </span>
                    )}
                  </div>
                  {skill.description.length > 0 && (
                    <p
                      id={descriptionId}
                      className="line-clamp-2 text-label leading-[1.45] text-fg-muted"
                    >
                      {skill.description}
                    </p>
                  )}
                </button>
              );
            })}
            {visible.length === 0 && (
              <div className="px-4 py-5 text-label text-fg-muted">
                {emptyListMessage(skills.length, skillSettings, query)}
              </div>
            )}
          </div>
        )}
      </SettingsGroup>
    </div>
  );
}
