import { Dialog } from "@base-ui/react/dialog";
import { Link as LinkIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import {
  type Agent,
  isWorkspacePath,
  type MoveEnvironmentInput,
  type Thread,
} from "@scuttle/contracts";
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
import { getEnvironmentApi } from "./environmentClient.ts";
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
  const [linked, retryLinked] = useLinkedEnvironments(open);
  const machine = useLocalMachine();
  const environments = remoteEnvironments(machine, linkedList(linked));
  const currentId = thread.environment?.id ?? null;
  const destinations = moveDestinations(machine, environments, currentId);
  const [targetChoice, setTarget] = useState<TargetKey | null>(null);
  const target = targetChoice ?? initialTarget ?? (currentId === null ? null : LOCAL_TARGET);
  const [pathDraft, setPath] = useState<string | null>(null);
  const path = pathDraft ?? (target === null || target === LOCAL_TARGET ? "" : thread.cwd);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetEnvironment = target === LOCAL_TARGET ? null : findLinked(linked, target);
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
        <div className="flex shrink-0 flex-col gap-2.5 px-5 pt-5 pb-4">
          <DialogTitle className="truncate pr-8">
            <span title={subjectName}>Move {subjectName}</span>
          </DialogTitle>
          <MoveRoutePill
            from={{ name: bindingLabel(machine, thread.environment), marker: endMarker(currentId) }}
            to={
              target === null || targetName === null
                ? null
                : { name: targetName, marker: endMarker(target) }
            }
          />
          <Dialog.Description className="text-label leading-5 text-pretty text-fg-muted">
            {MOVE_COPY}
          </Dialog.Description>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-5 pb-4">
          <EnvironmentTargetList
            value={target}
            onValueChange={choose}
            currentId={currentId}
            environments={environments}
            disabled={moving}
          />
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

          {target !== null && targetName !== null && (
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
          {target !== null && target !== LOCAL_TARGET && targetName !== null && (
            <p className="px-4 text-meta text-pretty text-fg-muted">
              Scuttle can’t start turns on {targetName} from here yet. It waits there until you move
              it back.
            </p>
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
            disabled={target === null || moving || pathInvalid}
            className="px-3.5 font-medium"
          >
            {moving && <DotSpinner variant="working" label="Moving" />}
            {moving ? "Moving…" : "Move"}
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}
