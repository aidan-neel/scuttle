import { X as XIcon } from "@mynaui/icons-react";
import { useState } from "react";
import {
  addIgnoredPaths,
  removeIgnoredPath,
  setProjectReviewed,
} from "@/components/reviews/reviewSettingsPatch.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { SettingsGroup, SettingsRow, SwitchRow, TextField } from "../primitives.tsx";
import { settingsGroupAnchor } from "../sections.ts";
import type { ReviewSettingsGroupProps } from "./types.ts";
import { useDraftText } from "./useDraftText.ts";

function IgnoredPaths({
  paths,
  onChange,
}: {
  readonly paths: ReadonlyArray<string>;
  readonly onChange: (paths: ReadonlyArray<string>) => void;
}) {
  const [draft, setDraft] = useState("");
  const next = addIgnoredPaths(paths, draft);
  const add = () => {
    if (next.length > paths.length) onChange(next);
    setDraft("");
  };

  return (
    <>
      <SettingsRow
        title="Ignored paths"
        control={
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              add();
            }}
          >
            <TextField
              label="Path to ignore"
              value={draft}
              onChange={setDraft}
              placeholder="**/*.snap"
              className="sm:w-52"
            />
            <Button type="submit" size="lg" disabled={draft.trim().length === 0}>
              Add
            </Button>
          </form>
        }
      />
      {paths.length > 0 && (
        <ul aria-label="Ignored paths" className="flex flex-wrap gap-1.5 px-4 pt-0.5 pb-2.5">
          {paths.map((path) => (
            <li
              key={path}
              className="flex h-7 max-w-full min-w-0 items-center rounded-control bg-fg/7 shadow-raised pl-2.5 font-mono text-meta text-fg-secondary"
            >
              <span className="truncate">{path}</span>
              <button
                type="button"
                tabIndex={0}
                aria-label={`Stop ignoring ${path}`}
                onClick={() => onChange(removeIgnoredPath(paths, path))}
                className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-control text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
              >
                <Icon icon={XIcon} className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ReviewScopeGroup({ settings, onUpdate }: ReviewSettingsGroupProps) {
  const guidelines = useDraftText(settings.guidelines, (value) => onUpdate({ guidelines: value }));

  return (
    <SettingsGroup title="Scope and guidelines" anchor={settingsGroupAnchor("reviews", "scope")}>
      <SwitchRow
        title="Report low severity findings"
        checked={settings.reportLowSeverity}
        onCheckedChange={(reportLowSeverity) => onUpdate({ reportLowSeverity })}
      />
      <IgnoredPaths
        paths={settings.ignoredPaths}
        onChange={(ignoredPaths) => onUpdate({ ignoredPaths })}
      />
      <div className="px-4 pt-2 pb-3">
        <label htmlFor="review-guidelines" className="text-body text-fg">
          Guidelines
        </label>
        <p className="mt-0.5 text-label text-pretty text-fg-muted">
          A <code className="font-mono text-meta">SCUTTLE_REVIEW.md</code> or{" "}
          <code className="font-mono text-meta">RECODER.md</code> in the repository takes priority.
        </p>
        <textarea
          id="review-guidelines"
          value={guidelines.value}
          onChange={(event) => guidelines.edit(event.target.value)}
          onBlur={guidelines.commit}
          placeholder="Flag any query that runs inside a loop"
          autoComplete="off"
          className="mt-2.5 field-sizing-content max-h-80 min-h-24 w-full resize-none rounded-control bg-fg/7 shadow-raised px-3 py-2 text-body text-fg outline-none placeholder:text-fg-faint focus:shadow-focus"
        />
      </div>
    </SettingsGroup>
  );
}

export function ReviewedProjectsGroup({ settings, onUpdate }: ReviewSettingsGroupProps) {
  const allProjects = useWorkspaceSelector((state) => state.projects);
  const projects = allProjects.filter((project) => project.isGitRepo);
  if (projects.length === 0) return null;

  return (
    <SettingsGroup title="Auto-reviewed projects">
      {projects.map((project) => (
        <SwitchRow
          key={project.id}
          title={project.name}
          checked={!settings.excludedProjectIds.includes(project.id)}
          onCheckedChange={(reviewed) =>
            onUpdate({
              excludedProjectIds: setProjectReviewed(
                settings.excludedProjectIds,
                project.id,
                reviewed,
              ),
            })
          }
        />
      ))}
    </SettingsGroup>
  );
}
