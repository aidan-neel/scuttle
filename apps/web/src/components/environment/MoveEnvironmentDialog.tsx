import { Dialog } from "@base-ui/react/dialog";
import { Link as LinkIcon } from "@mynaui/icons-react";
import { describeApiError, ServerFetchError, type WorkspaceTarget } from "@scuttle/client-runtime";
import {
  type Agent,
  type CloudAgent,
  type CloudThread,
  EnvironmentId,
  isSshEnvironmentId,
  type Thread,
} from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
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
import { agentComposerId, threadComposerId, COMPOSER_ID } from "@/components/shell/composerIds.ts";
import { focusWhenMounted } from "@/lib/editorReturnFocus.ts";
import { useServerOnline } from "@/lib/serverLink.ts";
import { useSyncedHistory } from "./OfflineDock.tsx";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { LOCAL, agentLocation, threadLocation, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import {
  useFleet,
  hasTransportRoute,
  isReachable,
  environmentConnectionState,
} from "@/lib/fleet.tsx";
import { moveSubject, isMovingAfterTurn } from "./environmentClient.ts";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";
import {
  EnvironmentTargetList,
  LOCAL_TARGET,
  LocalMachineIcon,
  moveDestinations,
  type TargetKey,
} from "./EnvironmentTargetList.tsx";
import { linkedList, linkSettingsSection, useLinkedEnvironments } from "./linkedEnvironments.ts";
import { MoveFolderRow, useMoveFolder } from "./MoveFolderRow.tsx";
import { MoveRoutePill } from "./MoveRoutePill.tsx";

export type MoveSubject =
  | { readonly kind: "thread"; readonly thread: Thread; readonly environmentId?: string | null }
  | {
      readonly kind: "bot";
      readonly agent: Agent;
      readonly thread: Thread;
      readonly environmentId?: string | null;
    }
  | { readonly kind: "cloud-thread"; readonly thread: CloudThread }
  | { readonly kind: "cloud-agent"; readonly agent: CloudAgent };

export type LiveMoveSubject = Extract<MoveSubject, { kind: "thread" | "bot" }>;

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
  readonly initialTarget?: TargetKey | null;
}) {
  const navigate = useNavigate();
  const workspace = useWorkspaceTarget();
  const { cloud, machines, selfId, local, remotes, refreshFleet } = useFleet();
  const online = useServerOnline();
  const machine = useLocalMachine();
  const [linked, retryLinked] = useLinkedEnvironments(open && !machines.length);
  const [targetChoice, setTarget] = useState<TargetKey | null>(null);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finishing = mode === "finish";
  const discarding = mode === "discard";
  const recovery = finishing || discarding;

  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) refreshFleet();
    wasOpenRef.current = open;
  });

  const live = subject.kind === "thread" || subject.kind === "bot" ? subject : null;
  const record = syncedRecord(subject, cloud);
  const source = live ? sourceWorkspace(live, workspace, selfId) : LOCAL;
  const binding = live?.thread.environment;
  const hostId = source.kind === "remote" ? source.environmentId : binding?.id;
  const sourceId = live ? hostId : record?.environmentId;
  const currentId = !sourceId || sourceId === selfId ? null : sourceId;
  const host = machines.find((m) => m.environment.id === currentId);
  const sourceName =
    currentId === null
      ? machine.label
      : (host?.environment.name ?? binding?.name ?? record?.environmentName ?? "Unknown machine");
  const subjectName = "agent" in subject ? subject.agent.name : subject.thread.title;
  const offline = !live || (!recovery && !!host && environmentConnectionState(host) === "offline");
  const synced = offline ? record : undefined;
  const { label } = useSyncedHistory(open ? synced : undefined);
  const description = synced
    ? `Continues from the last sync at ${label}. Newer work stays on ${sourceName}.`
    : MOVE_COPY;

  /** Only this server knows its SSH hosts, so moves made by Connect or another machine skip them. */
  const canTarget = (id: EnvironmentId) =>
    !isSshEnvironmentId(id) || (!offline && source.kind === "local");
  const environments = machines.length
    ? machines
        .filter((m) => canTarget(m.environment.id))
        .map((m) => ({
          ...m.environment,
          status:
            isReachable(m) || m.environment.status === "online"
              ? ("online" as const)
              : m.environment.status,
        }))
    : linkedList(linked).filter(({ id }) => canTarget(id));
  const destinations = moveDestinations(machine, environments, currentId);
  const onlyLocal = destinations.every((d) => d.kind === "local");
  const target = finishing
    ? (binding?.id ?? null)
    : (targetChoice ?? initialTarget ?? (currentId === null ? null : LOCAL_TARGET));
  const here = target === LOCAL_TARGET;
  const destination = environments.find((e) => e.id === target);
  const destinationMachine = machines.find((m) => m.environment.id === target);
  const canProbeDestination =
    here ||
    destinationMachine === undefined ||
    destinationMachine.environment.status === "idle" ||
    hasTransportRoute(destinationMachine);
  const targetName = here ? machine.label : (destination?.name ?? null);
  const reachable = here
    ? online && currentId !== null
    : !!destination && destination.status !== "offline" && (finishing || target !== currentId);
  const afterTurn = !!live && !offline && isMovingAfterTurn(live.thread);
  const folder = useMoveFolder(
    source,
    offline ? null : live,
    record,
    open && reachable && !recovery && !afterTurn ? target : null,
    canProbeDestination,
  );
  const disabled =
    moving ||
    !reachable ||
    (!recovery && !afterTurn && !folder.valid) ||
    (offline && (!synced || !cloud?.userId)) ||
    (!offline && here && source.kind === "remote" && !selfId);

  const confirmLabel = afterTurn
    ? "Move after this turn"
    : targetName
      ? `Move to ${targetName}`
      : "Move";

  const endMarker = (key: string | null) =>
    key === null || key === LOCAL_TARGET ? (
      <LocalMachineIcon machine={machine} />
    ) : (
      <EnvironmentStatusDot
        status={environments.find((e) => e.id === key)?.status ?? "offline"}
        className="size-2"
      />
    );

  const choose = (next: TargetKey | null) => {
    if (next !== target) folder.reset();
    setTarget(next);
    setError(null);
  };

  const reset = () => {
    choose(null);
    setMoving(false);
  };

  const requestOpenChange = (next: boolean) => {
    if (!moving) onOpenChange(next);
  };

  const moveFromSync = async (saved: CloudThread | CloudAgent) => {
    if (!cloud?.userId) throw new Error("Sign in to Scuttle Connect to move this conversation.");
    const input = {
      targetEnvironmentId: destination?.id ?? null,
      targetEnvironmentName: destination?.name ?? null,
      targetCwd: folder.cwd || null,
      expectedBindingVersion: saved.bindingVersion,
      ...(folder.choice && saved.cloudProjectId && { targetCloudProjectId: null }),
    };

    if ("primaryThreadId" in saved) {
      const agent = await cloud.moveCloudAgentEnvironment(saved.id, input);
      return agentLocation(agent.id);
    }

    const thread = await cloud.moveCloudThreadEnvironment(saved.id, input);
    return threadLocation(thread.id);
  };

  const moveLive = async (item: LiveMoveSubject, key: TargetKey) => {
    const targetEnvironmentId =
      key !== LOCAL_TARGET ? key : source.kind === "remote" ? selfId : null;
    const input = {
      targetEnvironmentId,
      ...(discarding && { discardRemoteWork: true }),
      ...(finishing && { finishMove: true }),
    };
    const project =
      folder.selected && targetEnvironmentId
        ? { targetProjectId: folder.selected.id }
        : { targetCwd: folder.cwd };
    const handoff = !recovery && !afterTurn && folder.cwd ? { ...input, ...project } : input;

    try {
      const result = await moveSubject(source, item, handoff);
      if (item.kind === "bot") return agentLocation(item.agent.id);

      return threadLocation(result.thread.remoteThreadId ?? result.thread.id);
    } catch (cause) {
      const proxyOffline =
        source.kind === "remote" && cause instanceof ServerFetchError && cause.status === 503;
      const pointerOffline =
        binding && describeApiError(cause, "").includes(`${binding.name} is offline`);
      if (
        !record ||
        record.environmentId !== currentId ||
        recovery ||
        isSshEnvironmentId(targetEnvironmentId) ||
        !(proxyOffline || pointerOffline)
      )
        throw cause;

      return moveFromSync(record);
    }
  };

  const move = async () => {
    if (disabled || target === null) return;
    const leaving = document.activeElement?.closest('[role="dialog"]') ?? null;
    setMoving(true);
    setError(null);

    try {
      const route = synced ? await moveFromSync(synced) : live && (await moveLive(live, target));
      if (!route) return;

      refreshFleet();
      const controller = here ? local : remotes.get(target);
      if (!afterTurn) await controller?.actions.refreshWorkspace();

      onOpenChange(false);
      await navigate(route);
      const composerId =
        "agentId" in route.params
          ? agentComposerId(route.params.agentId)
          : threadComposerId(route.params.threadId);
      focusWhenMounted(document.getElementById(COMPOSER_ID) ? COMPOSER_ID : composerId, leaving);
    } catch (cause) {
      setError(describeApiError(cause, "Couldn’t move this conversation."));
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
            from={{ name: sourceName, marker: endMarker(currentId) }}
            to={
              target === null || targetName === null
                ? null
                : { name: targetName, marker: endMarker(target) }
            }
          />
          <Dialog.Description className="text-label leading-5 text-pretty text-fg-muted">
            {discarding
              ? "Work since the last handoff won’t be included. Move back using the last saved conversation?"
              : description}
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
          {!machines.length && linked.kind === "loading" && (
            <p className="px-4 text-meta text-fg-faint">Checking linked machines…</p>
          )}
          {!machines.length && linked.kind === "error" && (
            <div className="flex items-center gap-2 pl-4">
              <p role="alert" className="min-w-0 flex-1 text-label text-danger">
                {linked.message}
              </p>
              <Button type="button" variant="ghost" size="sm" onClick={retryLinked}>
                Retry
              </Button>
            </div>
          )}

          {reachable &&
            targetName &&
            !recovery &&
            (afterTurn ? (
              <p className="px-3 text-meta text-fg-muted">
                Scuttle will match the project when this turn ends.
              </p>
            ) : (
              <MoveFolderRow
                targetName={targetName}
                folder={folder}
                disabled={moving}
                onChange={() => setError(null)}
              />
            ))}
          {!machines.length &&
            (linked.kind === "signed-out" || (linked.kind === "ready" && onlyLocal)) && (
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
            variant="primary"
            size="dialog"
            disabled={disabled}
            className="px-3.5 font-medium"
          >
            {moving && <DotSpinner variant="working" label="Moving" />}
            {moving ? "Moving…" : confirmLabel}
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

function syncedRecord(subject: MoveSubject, cloud: ReturnType<typeof useFleet>["cloud"]) {
  switch (subject.kind) {
    case "cloud-agent":
      return subject.agent;
    case "cloud-thread":
      return subject.thread;
    case "bot":
      return cloud?.cloudAgents.find((a) => a.id === subject.agent.id);
    case "thread":
      return cloud?.cloudThreads.find(
        (t) => t.id === (subject.thread.remoteThreadId ?? subject.thread.id),
      );
  }
}

function sourceWorkspace(
  subject: LiveMoveSubject,
  workspace: WorkspaceTarget,
  selfId: EnvironmentId | null,
): WorkspaceTarget {
  if (subject.environmentId === undefined) return workspace;
  if (!subject.environmentId || subject.environmentId === selfId) return LOCAL;
  return { kind: "remote", environmentId: EnvironmentId.make(subject.environmentId) };
}
