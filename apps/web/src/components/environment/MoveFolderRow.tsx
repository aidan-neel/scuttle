import { Folder as FolderIcon } from "@mynaui/icons-react";
import {
  isWorkspacePath,
  type CloudAgent,
  type CloudThread,
  type EnvironmentId,
} from "@scuttle/contracts";
import type { WorkspaceTarget } from "@scuttle/client-runtime";
import { useEffect, useState } from "react";
import { DialogSettingRow } from "@/components/ui/DialogShell.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { findFolders, type FolderOptions, type FolderProject } from "./environmentClient.ts";
import type { LiveMoveSubject } from "./moveSubject.ts";

type Choice = { kind: "project"; project: FolderProject } | { kind: "path"; path: string };

export function useMoveFolder(
  source: WorkspaceTarget,
  live: LiveMoveSubject | null,
  record: CloudAgent | CloudThread | undefined,
  target: EnvironmentId | "local" | null,
  canReachDestination = true,
) {
  const [result, setResult] = useState<{
    target: typeof target;
    options: FolderOptions;
  } | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const sourceId = source.kind === "remote" ? source.environmentId : null;
  const projectId = live?.thread.projectId;
  const cloudProjectId = record?.cloudProjectId;
  const projectName = record?.projectName;

  useEffect(() => {
    if (target === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    void findFolders(
      source,
      live,
      record,
      target === "local" ? null : target,
      signal,
      canReachDestination,
    ).then(
      (options) => {
        if (!signal.aborted) setResult({ target, options });
      },
      () => {
        if (!signal.aborted)
          setResult({ target, options: { projects: [], match: null, scratch: false } });
      },
    );

    return () => controller.abort();
  }, [sourceId, projectId, cloudProjectId, projectName, target, canReachDestination]);

  const ready = result?.target === target ? result : null;
  const options = ready?.options;
  const project = choice?.kind === "project" ? choice.project : null;
  const path = choice?.kind === "path" ? choice.path : "";
  const invalid = path.trim() !== "" && !isWorkspacePath(path.trim());
  const selected = choice === null ? options?.match : project;
  const cwd = selected?.path ?? path.trim();
  const valid = !!options && !invalid && (!!cwd || (options.scratch && choice === null));

  return {
    options,
    choice,
    setChoice,
    invalid,
    selected,
    path,
    cwd,
    valid,
    reset: () => {
      setChoice(null);
      setResult(null);
    },
  };
}

const NO_PROJECT = "";

/** Clones of one repo share a name, so those show their folder instead. */
const projectLabel = (project: FolderProject, projects: ReadonlyArray<FolderProject>) =>
  projects.some((other) => other.id !== project.id && other.name === project.name)
    ? project.path
    : project.name;

const FOLDER_PROBLEM_ID = "move-folder-problem";

function FolderInput({
  targetName,
  folder,
  disabled,
}: {
  readonly targetName: string;
  readonly folder: ReturnType<typeof useMoveFolder>;
  readonly disabled: boolean;
}) {
  return (
    <input
      disabled={disabled}
      aria-label={`Folder on ${targetName}`}
      aria-invalid={folder.invalid}
      aria-describedby={folder.invalid ? FOLDER_PROBLEM_ID : undefined}
      value={folder.path}
      onChange={(event) => folder.setChoice({ kind: "path", path: event.target.value })}
      placeholder="/home/you/repo"
      autoComplete="off"
      spellCheck={false}
      className="h-8 w-full min-w-0 rounded-control bg-fg/7 shadow-raised px-2.5 text-body text-fg outline-none placeholder:text-fg-faint focus-visible:shadow-focus"
    />
  );
}

export function MoveFolderRow({
  targetName,
  folder,
  disabled,
}: {
  readonly targetName: string;
  readonly folder: ReturnType<typeof useMoveFolder>;
  readonly disabled: boolean;
}) {
  const { options, choice, selected } = folder;
  if (!options) {
    return (
      <DialogSettingRow label="Folder">
        <span role="status" className="text-label text-fg-muted">
          Looking…
        </span>
      </DialogSettingRow>
    );
  }

  const { projects, scratch } = options;
  const choices: ReadonlyArray<PickerOption<string>> = [
    ...(scratch ? [{ value: NO_PROJECT, label: "No project" }] : []),
    ...projects.map((project) => ({
      value: String(project.id),
      label: projectLabel(project, projects),
    })),
  ];
  const isCustom = choice?.kind === "path" || (!selected && choices.length === 0);
  const input = <FolderInput targetName={targetName} folder={folder} disabled={disabled} />;
  const unpicked = scratch ? NO_PROJECT : null;

  return (
    <>
      <DialogSettingRow label="Folder">
        {choices.length > 0 ? (
          <Picker
            label={`Folder on ${targetName}`}
            variant="field"
            className="max-w-64"
            disabled={disabled}
            value={isCustom ? "custom" : (selected?.id ?? unpicked ?? "unpicked")}
            placeholder={isCustom ? "Other folder" : "Choose a project"}
            options={choices}
            onValueChange={(id) => {
              const project = projects.find((candidate) => candidate.id === id);
              folder.setChoice(project ? { kind: "project", project } : null);
            }}
            action={{
              label: "Other folder…",
              icon: FolderIcon,
              onSelect: () => folder.setChoice({ kind: "path", path: "" }),
            }}
          />
        ) : (
          <div className="w-64">{input}</div>
        )}
      </DialogSettingRow>
      {isCustom && choices.length > 0 && <div className="pb-3">{input}</div>}
      {folder.invalid && (
        <p id={FOLDER_PROBLEM_ID} role="alert" className="pb-3 text-label text-danger">
          Enter a full path, like /home/you/repo or ~/repo.
        </p>
      )}
    </>
  );
}
