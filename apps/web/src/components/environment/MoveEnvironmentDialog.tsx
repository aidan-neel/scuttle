import { Dialog } from "@base-ui/react/dialog";
import {
  ArrowDown as ArrowDownIcon,
  Link as LinkIcon,
  Monitor as MonitorIcon,
  Servers as ServersIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import {
  type Agent,
  isWorkspacePath,
  type MoveEnvironmentInput,
  type Thread,
} from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { bindingLabel, remoteEnvironments } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { cn } from "@/lib/utils";
import { getEnvironmentApi } from "./environmentClient.ts";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";
import { EnvironmentTargetList, LOCAL_TARGET, type TargetKey } from "./EnvironmentTargetList.tsx";
import {
  findLinked,
  linkedList,
  linkSettingsSection,
  useLinkedEnvironments,
} from "./linkedEnvironments.ts";

export type MoveSubject =
  | { readonly kind: "thread"; readonly thread: Thread }
  | { readonly kind: "bot"; readonly agent: Agent; readonly thread: Thread };

export const MOVE_COPY =
  "Writes a structured handoff summary of this conversation and starts a fresh session on the target machine.";

const SECTION_LABEL = "px-1 pb-1.5 text-meta font-medium tracking-wide text-fg-faint uppercase";

const moveSubject = (subject: MoveSubject, input: MoveEnvironmentInput) =>
  getEnvironmentApi().then((api) =>
    subject.kind === "bot"
      ? api.moveAgent(subject.agent.id, input)
      : api.moveThread(subject.thread.id, input),
  );

export function MoveEnvironmentDialog({
  subject,
  open,
  onOpenChange,
  initialTarget = null,
}: {
  readonly subject: MoveSubject;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The machine already picked where the dialog was opened from, such as the composer tray. */
  readonly initialTarget?: TargetKey | null;
}) {
  const { thread } = subject;
  const navigate = useNavigate();
  const pathId = useId();
  const [linked, retryLinked] = useLinkedEnvironments(open);
  const machine = useLocalMachine();
  const environments = remoteEnvironments(machine, linkedList(linked));
  const currentId = thread.environment?.id ?? null;
  const currentLocal = currentId === null;
  const [targetChoice, setTarget] = useState<TargetKey | null>(null);
  const target = targetChoice ?? initialTarget ?? (currentLocal ? null : LOCAL_TARGET);
  const [pathDraft, setPath] = useState<string | null>(null);
  const path = pathDraft ?? (target === null || target === LOCAL_TARGET ? "" : thread.cwd);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetEnvironment = target === LOCAL_TARGET ? null : findLinked(linked, target);
  const targetName = target === null ? null : (targetEnvironment?.name ?? machine.label);
  const trimmed = path.trim();
  const pathInvalid = trimmed.length > 0 && !isWorkspacePath(trimmed);
  const subjectName = subject.kind === "bot" ? subject.agent.name : thread.title;

  const choose = (next: TargetKey) => {
    setTarget(next);
    setPath(null);
    setError(null);
  };

  const reset = () => {
    setTarget(null);
    setPath(null);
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
    try {
      await moveSubject(subject, {
        targetEnvironmentId: target === LOCAL_TARGET ? null : target,
        ...(trimmed.length > 0 ? { targetCwd: trimmed } : {}),
      });
      setMoving(false);
      onOpenChange(false);
    } catch (cause) {
      setError(describeApiError(cause, "Couldn’t move this conversation."));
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
        <div className="flex shrink-0 flex-col gap-1.5 px-5 pt-5 pb-4">
          <DialogTitle>Move to environment</DialogTitle>
          <Dialog.Description className="text-label leading-5 text-pretty text-fg-muted">
            {MOVE_COPY}
          </Dialog.Description>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3.5 pb-4">
          <p className={SECTION_LABEL}>From</p>
          <div className="flex h-11 items-center gap-3 rounded-row bg-fg/4 px-3">
            <span className="grid size-4 shrink-0 place-items-center text-fg-muted">
              {currentLocal ? (
                <Icon icon={machine.viewerIsHere ? MonitorIcon : ServersIcon} className="size-4" />
              ) : (
                <EnvironmentStatusDot
                  status={findLinked(linked, currentId)?.status ?? "offline"}
                  className="size-2"
                />
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body leading-5 font-medium text-fg">
                {bindingLabel(machine, thread.environment)}
              </span>
              <span className="truncate font-mono text-meta text-fg-muted" title={thread.cwd}>
                {thread.cwd}
              </span>
            </span>
            <span
              className="max-w-32 shrink-0 truncate text-meta text-fg-muted"
              title={subjectName}
            >
              {subjectName}
            </span>
          </div>

          <span aria-hidden className="grid h-7 place-items-center text-fg-faint">
            <Icon icon={ArrowDownIcon} className="size-3.5" />
          </span>

          <p className={SECTION_LABEL}>To</p>
          <EnvironmentTargetList
            value={target}
            onValueChange={choose}
            currentId={currentId}
            environments={environments}
          />
          {linked.kind === "loading" && (
            <p className="px-3 pt-2 text-meta text-fg-faint">Checking linked machines…</p>
          )}
          {linked.kind === "error" && (
            <div className="mt-1.5 flex items-center gap-2 px-3">
              <p role="alert" className="min-w-0 flex-1 text-label text-danger">
                {linked.message}
              </p>
              <Button type="button" variant="ghost" size="sm" onClick={retryLinked}>
                Retry
              </Button>
            </div>
          )}
          {(linked.kind === "signed-out" ||
            (linked.kind === "ready" && environments.length === 0)) && (
            <button
              type="button"
              tabIndex={0}
              onClick={openSettings}
              className="mt-1.5 flex h-9 items-center gap-2 rounded-row px-3 text-left text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
            >
              <Icon icon={LinkIcon} className="size-[0.9375rem]" />
              {linked.kind === "signed-out"
                ? "Sign in to Scuttle Connect to link another machine"
                : "Link another machine in Settings"}
            </button>
          )}

          {target !== null && targetName !== null && (
            <div className="mt-4 flex flex-col gap-1.5 px-1">
              <label htmlFor={pathId} className="text-label text-fg-muted">
                Workspace path on {targetName}
                <span className="text-fg-faint"> · optional</span>
              </label>
              <input
                id={pathId}
                value={path}
                onChange={(event) => {
                  setPath(event.target.value);
                  setError(null);
                }}
                placeholder={
                  target === LOCAL_TARGET ? "Use the project folder here" : "/home/user/repo"
                }
                spellCheck={false}
                autoComplete="off"
                aria-invalid={pathInvalid}
                className={cn(
                  "h-8 w-full rounded-control bg-fg/4 px-2.5 font-mono text-label text-fg outline-none transition-shadow duration-(--dur-hover) placeholder:font-sans placeholder:text-fg-faint focus-visible:shadow-focus",
                  pathInvalid && "shadow-[inset_0_0_0_1px_var(--color-danger)]",
                )}
              />
              {pathInvalid && (
                <p className="text-meta text-danger">
                  Enter an absolute path, such as /home/you/repo or ~/repo.
                </p>
              )}
              {target !== LOCAL_TARGET && (
                <p className="text-meta text-pretty text-fg-muted">
                  Scuttle can’t start turns on {targetName} from here yet. The conversation waits
                  there with its handoff until you move it back.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-dialog-line py-3 pr-4 pl-5">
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
            variant="primary"
            size="dialog"
            disabled={target === null || moving || pathInvalid}
            className="px-3.5 font-medium"
          >
            {moving && <DotSpinner variant="working" label="Handing off" />}
            {moving ? "Handing off…" : "Move & hand off"}
          </Button>
        </div>
      </form>
    </DialogShell>
  );
}
