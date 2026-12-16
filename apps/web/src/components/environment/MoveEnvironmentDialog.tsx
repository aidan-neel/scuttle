import { Dialog } from "@base-ui/react/dialog";
import { Link as LinkIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { type Agent, isWorkspacePath, type Project, type Thread } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { bindingLabel, remoteEnvironments } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import {
  LOCAL,
  threadDestination,
  threadLocation,
  useWorkspaceTarget,
} from "@/lib/workspaceScope.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { moveSubject, targetProjects } from "./environmentClient.ts";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";
import {
  EnvironmentTargetList,
  LOCAL_TARGET,
  LocalMachineIcon,
  moveDestinations,
  type TargetKey,
} from "./EnvironmentTargetList.tsx";
import {
  findLinked,
  linkedList,
  linkSettingsSection,
  useLinkedEnvironments,
} from "./linkedEnvironments.ts";
import { MoveFolderRow } from "./MoveFolderRow.tsx";
import { MoveRoutePill } from "./MoveRoutePill.tsx";

export type MoveSubject =
  | { readonly kind: "thread"; readonly thread: Thread }
  | { readonly kind: "bot"; readonly agent: Agent; readonly thread: Thread };

export const MOVE_COPY =
  "Scuttle writes a handoff summary, then picks up in a fresh session there.";

export type MoveMode = "move" | "finish" | "discard" | "return";

export function MoveEnvironmentDialog({
  subject,
  open,
  onOpenChange,
  initialTarget = null,
  mode = "move",
}: {
  readonly subject: MoveSubject;
  readonly mode?: MoveMode;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The machine already picked where the dialog was opened from, such as the composer tray. */
  readonly initialTarget?: TargetKey | null;
}) {
  const { thread } = subject;
  const workspace = useWorkspaceTarget();
  const { current, selfId } = useFleet();
  const returning = mode === "return";
  const finishing = mode === "finish";
  const discarding = mode === "discard";
  const [projects, setProjects] = useState<readonly Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const clearProjects = () => {
    setProjects([]);
    setProject(null);
  };
  const navigate = useNavigate();
  const [linked, retryLinked] = useLinkedEnvironments(open);
  const machine = useLocalMachine();
  const environments = remoteEnvironments(machine, linkedList(linked));
  const source = returning ? current?.environment : thread.environment;
  const currentId = source?.id ?? null;
  const destinations = moveDestinations(machine, environments, currentId);
  const [targetChoice, setTarget] = useState<TargetKey | null>(null);
  const target = finishing
    ? currentId
    : (targetChoice ?? initialTarget ?? (currentId === null ? null : LOCAL_TARGET));
  const [pathDraft, setPath] = useState<string | null>(null);
  const path =
    pathDraft ?? (target === null || target === LOCAL_TARGET || finishing ? "" : thread.cwd);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetEnvironment =
    target === LOCAL_TARGET || target === null
      ? null
      : (findLinked(linked, target) ?? (finishing ? source : undefined));
  const targetName = target === null ? null : (targetEnvironment?.name ?? machine.label);
  const trimmed = path.trim();
  const pathInvalid = trimmed.length > 0 && !isWorkspacePath(trimmed);
  const subjectName = subject.kind === "bot" ? subject.agent.name : thread.title;
  const onlyLocal = destinations.every((destination) => destination.kind === "local");

  const endMarker = (key: TargetKey | null) => {
    if (key === null || key === LOCAL_TARGET) return <LocalMachineIcon machine={machine} />;

    return (
      <EnvironmentStatusDot
        status={findLinked(linked, key)?.status ?? "offline"}
        className="size-2"
      />
    );
  };

  const choose = (next: TargetKey) => {
    setTarget(next);
    setPath(null);
    clearProjects();
    setError(null);
  };

  const reset = () => {
    setTarget(null);
    setPath(null);
    clearProjects();
    setMoving(false);
    setError(null);
  };

  const requestOpenChange = (next: boolean) => {
    if (moving && !next) return;
    onOpenChange(next);
  };

  const move = async () => {
    if (target === null || moving || pathInvalid) return;
    setMoving(true);
    setError(null);
    const destination = target === LOCAL_TARGET ? null : target;
    try {
      const result = await moveSubject(returning ? workspace : LOCAL, subject, {
        targetEnvironmentId: returning ? selfId : destination,
        ...(project ? { targetProjectId: project.id } : {}),
        ...(!project && trimmed ? { targetCwd: trimmed } : {}),
        ...(discarding ? { discardRemoteWork: true } : {}),
        ...(finishing ? { finishMove: true } : {}),
      });
      onOpenChange(false);
      if (returning && result.thread.remoteThreadId) {
        await navigate(threadLocation(result.thread.remoteThreadId));
      } else {
        await navigate(threadDestination(result.thread));
      }
    } catch (cause) {
      const message = describeApiError(cause, "Couldn’t move this conversation.");
      setError(message);
      if (message.includes("Local projects:")) {
        try {
          setProjects(await targetProjects(destination));
          setError("Choose a project on the destination machine and try again.");
        } catch {
          setError("Couldn’t load destination projects. Check the connection and try again.");
        }
      }
    } finally {
      setMoving(false);
    }
  };

  const openSettings = () => {
    onOpenChange(false);
    void navigate({ to: "/settings/$section", params: { section: linkSettingsSection(linked) } });
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={requestOpenChange}
      onExitComplete={reset}
      className="top-[12vh] max-h-[calc(88dvh-1rem)] w-[min(28.25rem,calc(100vw-2rem))]"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void move();
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <DialogCloseButton />
        <div className="flex shrink-0 flex-col gap-2.5 px-5 pt-5 pb-4">
          <DialogTitle className="truncate pr-8">
            <span title={subjectName}>Move {subjectName}</span>
          </DialogTitle>
          <MoveRoutePill
            from={{ name: bindingLabel(machine, source), marker: endMarker(currentId) }}
            to={
              target === null || targetName === null
                ? null
                : { name: targetName, marker: endMarker(target) }
            }
          />
          <Dialog.Description className="text-label leading-5 text-pretty text-fg-muted">
            {discarding
              ? "Work since the last handoff won’t be included. Move back using the last saved conversation?"
              : MOVE_COPY}
          </Dialog.Description>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-5 pb-4">
          {mode === "move" && (
            <EnvironmentTargetList
              value={target}
              onValueChange={choose}
              currentId={currentId}
              environments={environments}
              disabled={moving}
            />
          )}
          {linked.kind === "loading" && (
            <p className="px-4 text-meta text-fg-faint">Checking linked machines…</p>
          )}
          {linked.kind === "error" && (
            <div className="flex items-center gap-2 pl-4">
              <p role="alert" className="min-w-0 flex-1 text-label text-danger">
                {linked.message}
              </p>
              <Button type="button" variant="ghost" size="sm" onClick={retryLinked}>
                Retry
              </Button>
            </div>
          )}

          {projects.length > 0 && (
            <label className="flex flex-col gap-1 text-label text-fg-secondary">
              Destination project
              <select
                disabled={moving}
                className="h-9 w-full rounded-control bg-panel px-2 text-fg"
                value={project?.id ?? ""}
                onChange={(event) => {
                  setProject(projects.find((item) => item.id === event.target.value) ?? null);
                  setError(null);
                }}
              >
                <option value="">Choose a project</option>
                {projects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.path}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!project && target !== null && targetName !== null && (
            <MoveFolderRow
              targetName={targetName}
              local={target === LOCAL_TARGET}
              value={path}
              invalid={pathInvalid}
              edited={pathDraft !== null}
              disabled={moving}
              onChange={(next) => {
                setPath(next);
                setError(null);
              }}
              onReset={() => setPath(null)}
            />
          )}
          {(linked.kind === "signed-out" || (linked.kind === "ready" && onlyLocal)) && (
            <button
              type="button"
              tabIndex={0}
              onClick={openSettings}
              className="flex h-9 items-center gap-2.5 rounded-row px-4 text-left text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
            >
              <Icon icon={LinkIcon} className="size-4" />
              {linked.kind === "signed-out"
                ? "Sign in to Scuttle Connect to link another machine"
                : "Link another machine in Settings"}
            </button>
          )}
        </div>

        <DialogFooter>
          <div className="min-w-0 flex-1">
            {error !== null && <DialogAlert message={error} wrap />}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="dialog"
            disabled={moving}
            onClick={() => requestOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="secondary"
            size="dialog"
            disabled={target === null || moving || pathInvalid || (returning && !selfId)}
            className="px-3.5 font-medium"
          >
            {moving && <DotSpinner variant="working" label="Moving" />}
            {moving ? "Moving…" : discarding ? "Move back without latest work" : "Move"}
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}
