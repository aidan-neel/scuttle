import { Folder as FolderIcon } from "@mynaui/icons-react";
import {
  isWorkspacePath,
  type CloudAgent,
  type CloudThread,
  type EnvironmentId,
} from "@scuttle/contracts";
import type { WorkspaceTarget } from "@scuttle/client-runtime";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { findFolders, type FolderOptions, type FolderProject } from "./environmentClient.ts";
import type { LiveMoveSubject } from "./MoveEnvironmentDialog.tsx";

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
    failed: boolean;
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
        if (!signal.aborted) setResult({ target, options, failed: false });
      },
      () => {
        if (!signal.aborted)
          setResult({
            target,
            options: { projects: [], match: null, scratch: false },
            failed: true,
          });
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
  const valid = !!options && !invalid && (!!cwd || options.scratch);

  return {
    options,
    failed: ready?.failed,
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

export function MoveFolderRow({
  targetName,
  folder,
  disabled,
  onChange,
}: {
  targetName: string;
  folder: ReturnType<typeof useMoveFolder>;
  disabled: boolean;
  onChange: () => void;
}) {
  const { options, choice, selected, path, invalid, failed } = folder;
  if (!options)
    return (
      <p role="status" className="px-3 text-label text-fg-muted">
        Finding project…
      </p>
    );
  const choose = (value: Choice | null) => {
    folder.setChoice(value);
    onChange();
  };

  if (options.match && !choice)
    return (
      <div className="flex items-center gap-2 px-3 py-1">
        <Icon icon={FolderIcon} className="size-4 shrink-0 text-fg-muted" />
        <div className="min-w-0 flex-1">
          <p title={options.match.path} className="truncate font-mono text-label text-fg">
            {options.match.path}
          </p>
          <p className="text-meta text-fg-muted">Matched by Git remote</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => choose({ kind: "path", path: "" })}
        >
          Change
        </Button>
      </div>
    );

  return (
    <div className="flex flex-col gap-2 px-1 text-label text-fg-secondary">
      {failed && (
        <p role="status" className="text-meta text-fg-muted">
          Couldn’t load projects. Enter a folder on {targetName}.
        </p>
      )}
      {options.projects.length > 0 && (
        <label className="flex flex-col gap-1">
          Destination project
          <select
            disabled={disabled}
            className="h-9 w-full rounded-control bg-panel px-2 text-fg"
            value={selected?.id ?? ""}
            onChange={(event) => {
              const project = options.projects.find((p) => p.id === event.target.value);
              choose(project ? { kind: "project", project } : { kind: "path", path: "" });
            }}
          >
            <option value="">{options.scratch ? "No project" : "Choose a project"}</option>
            {options.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.path}
              </option>
            ))}
          </select>
        </label>
      )}
      {!selected && (
        <label className="flex flex-col gap-1">
          <span className="truncate">Folder on {targetName}</span>
          <input
            disabled={disabled}
            aria-label={`Folder on ${targetName}`}
            aria-invalid={invalid}
            value={path}
            onChange={(event) => choose({ kind: "path", path: event.target.value })}
            placeholder={options.scratch ? "No project" : "/home/user/repo"}
            autoComplete="off"
            spellCheck={false}
            className="h-8 w-full rounded-control bg-fg/4 px-2.5 font-mono text-label text-fg outline-none focus-visible:shadow-focus"
          />
        </label>
      )}
      {invalid && (
        <p role="alert" className="text-meta text-danger">
          Enter an absolute path, such as /home/you/repo or ~/repo.
        </p>
      )}
      {options.match && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => choose(null)}
        >
          Reset
        </Button>
      )}
    </div>
  );
}
