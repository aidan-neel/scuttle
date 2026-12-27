import { Link as LinkIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import {
  type CloudAgent,
  type CloudThread,
  type EnvironmentId,
  isSshEnvironmentId,
} from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { agentComposerId, COMPOSER_ID, threadComposerId } from "@/components/shell/composerIds.ts";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogBody,
  DialogCloseButton,
  DialogFooter,
  DialogSettings,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { focusWhenMounted } from "@/lib/editorReturnFocus.ts";
import {
  environmentConnectionState,
  hasTransportRoute,
  isReachable,
  useFleet,
} from "@/lib/fleet.tsx";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { agentLocation, LOCAL, threadLocation, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { getEnvironmentApi, isMovingAfterTurn } from "./environmentClient.ts";
import {
  EnvironmentTargetList,
  LOCAL_TARGET,
  onlyReachable,
  type TargetKey,
  useMoveDestinations,
} from "./EnvironmentTargetList.tsx";
import {
  type LinkedEnvironments,
  linkedList,
  linkSettingsSection,
  useLinkedEnvironments,
} from "./linkedEnvironments.ts";
import { MoveFolderRow, useMoveFolder } from "./MoveFolderRow.tsx";
import { moveNotes, MoveNotes } from "./MoveNotes.tsx";
import {
  inSentence,
  liveSubject,
  type LiveMoveSubject,
  type MoveSubject,
  moveSubjectName,
  sourceWorkspace,
  syncedRecord,
} from "./moveSubject.ts";
import { useSyncedHistory } from "./OfflineDock.tsx";
import { useMovePreview } from "./useMovePreview.ts";
import { useSignedOutForges } from "./useSignedOutForges.ts";

export function MoveEnvironmentDialog({
  subject,
  open,
  onOpenChange,
  initialTarget = null,
}: {
  readonly subject: MoveSubject;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly initialTarget?: TargetKey | null;
}) {
  const navigate = useNavigate();
  const workspace = useWorkspaceTarget();
  const { cloud, machines, selfId, local, remotes, refreshFleet } = useFleet();
  const machine = useLocalMachine();
  const [linked, retryLinked] = useLinkedEnvironments(open && !machines.length);
  const [targetChoice, setTarget] = useState<TargetKey | null>(null);
  const [moving, setMoving] = useState(false);
  const [failures, setFailures] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) refreshFleet();
    wasOpenRef.current = open;
  });

  const live = liveSubject(subject);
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
      : (host?.environment.name ?? binding?.name ?? record?.environmentName ?? "the other machine");

  const hostOffline = !live || (!!host && environmentConnectionState(host) === "offline");
  const preview = useMovePreview(source, hostOffline ? null : live, open, failures);
  const canUseRecord = !!record && record.environmentId === currentId;
  const offline = hostOffline || (preview.kind === "unreachable" && canUseRecord);
  const synced = offline ? record : undefined;
  const { label: syncedAt } = useSyncedHistory(open ? synced : undefined);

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
  const destinations = useMoveDestinations(environments, currentId);
  const target = targetChoice ?? initialTarget ?? onlyReachable(destinations);
  const destination = destinations.find(({ key }) => key === target);
  const targetMachine = machines.find((m) => m.environment.id === target);
  const reachable = destination?.online === true;
  const folder = useMoveFolder(
    source,
    offline ? null : live,
    record,
    open && reachable ? target : null,
    targetMachine === undefined ||
      targetMachine.environment.status === "idle" ||
      hasTransportRoute(targetMachine),
  );

  const signedOutForges = useSignedOutForges(
    open && reachable ? target : null,
    preview.kind === "ready" ? preview.watchedForges : [],
  );
  const notes = moveNotes({
    preview,
    sourceName,
    syncedAt: synced ? syncedAt : null,
    destination: destination ? { name: destination.name, signedOutForges } : null,
  });

  const afterTurn = !!live && !offline && isMovingAfterTurn(live.thread);
  const blocked =
    !reachable ||
    !folder.valid ||
    preview.kind === "loading" ||
    (offline && (!synced || !cloud?.userId)) ||
    (!offline && target === LOCAL_TARGET && source.kind === "remote" && !selfId);

  const reset = () => {
    folder.reset();
    setTarget(null);
    setError(null);
    setMoving(false);
  };

  const choose = (next: TargetKey) => {
    if (next !== target) folder.reset();
    setTarget(next);
    setError(null);
  };

  const requestOpenChange = (next: boolean) => {
    if (!moving) onOpenChange(next);
  };

  const moveFromSync = async (saved: CloudThread | CloudAgent) => {
    if (!cloud?.userId) throw new Error("Sign in to Scuttle Connect to move this conversation.");
    const input = {
      targetEnvironmentId: target === LOCAL_TARGET ? null : target,
      targetEnvironmentName: target === LOCAL_TARGET ? null : (destination?.name ?? null),
      targetCwd: folder.cwd || null,
      expectedBindingVersion: saved.bindingVersion,
      ...(folder.choice && saved.cloudProjectId && { targetCloudProjectId: null }),
    };
    if ("primaryThreadId" in saved) {
      return agentLocation((await cloud.moveCloudAgentEnvironment(saved.id, input)).id);
    }

    return threadLocation((await cloud.moveCloudThreadEnvironment(saved.id, input)).id);
  };

  /** Where the conversation is once it moved, or null while it waits for the turn to end. */
  const moveLive = async (item: LiveMoveSubject, key: TargetKey) => {
    const targetEnvironmentId =
      key !== LOCAL_TARGET ? key : source.kind === "remote" ? selfId : null;
    const place =
      folder.selected && targetEnvironmentId
        ? { targetProjectId: folder.selected.id }
        : folder.cwd
          ? { targetCwd: folder.cwd }
          : {};
    const api = await getEnvironmentApi(source);
    const result = await api.moveThread(item.thread.id, {
      targetEnvironmentId,
      ...place,
      ...(preview.kind === "unreachable" && { discardRemoteWork: true }),
    });
    if (result.kind !== "moved") return null;

    return item.kind === "bot"
      ? agentLocation(item.agent.id)
      : threadLocation(result.thread.remoteThreadId ?? result.thread.id);
  };

  const move = async () => {
    if (blocked || moving || target === null) return;
    const leaving = document.activeElement?.closest('[role="dialog"]') ?? null;
    setMoving(true);
    setError(null);

    try {
      const route = synced ? await moveFromSync(synced) : live && (await moveLive(live, target));
      if (!route) {
        onOpenChange(false);
        return;
      }

      refreshFleet();
      const controller = target === LOCAL_TARGET ? local : remotes.get(target);
      await controller?.actions.refreshWorkspace();
      onOpenChange(false);
      await navigate(route);
      const composerId =
        "agentId" in route.params
          ? agentComposerId(route.params.agentId)
          : threadComposerId(route.params.threadId);
      focusWhenMounted(document.getElementById(COMPOSER_ID) ? COMPOSER_ID : composerId, leaving);
    } catch (cause) {
      const reason = describeApiError(cause, "The other machine didn’t answer.");
      setError(`Still on ${inSentence(sourceName)}. ${reason}`);
      setFailures((total) => total + 1);
    } finally {
      setMoving(false);
    }
  };

  const openSettings = () => {
    onOpenChange(false);
    void navigate({ to: "/settings/$section", params: { section: linkSettingsSection(linked) } });
  };

  const name = moveSubjectName(subject);
  const confirmLabel = afterTurn
    ? "Move after this turn"
    : error !== null
      ? "Try again"
      : destination
        ? `Move to ${inSentence(destination.name)}`
        : "Move";

  return (
    <DialogShell
      open={open}
      onOpenChange={requestOpenChange}
      onExitComplete={reset}
      className="top-[12vh] max-h-[calc(88dvh-1rem)] w-[min(26.25rem,calc(100vw-2rem))]"
    >
      <form
        aria-busy={moving}
        onSubmit={(event) => {
          event.preventDefault();
          void move();
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <DialogCloseButton />
        <DialogTitle className="shrink-0 truncate pt-5 pr-14 pb-3 pl-5">
          <span title={name}>Move {name}</span>
        </DialogTitle>

        <DialogBody>
          <div className="px-2 pb-3">
            <EnvironmentTargetList
              value={target}
              onValueChange={choose}
              destinations={destinations}
              disabled={moving}
            />
            {!machines.length && (
              <NoMachines
                linked={linked}
                empty={destinations.every(({ key }) => key === LOCAL_TARGET)}
                onRetry={retryLinked}
                onOpenSettings={openSettings}
              />
            )}
          </div>
          {reachable && (
            <DialogSettings>
              <MoveFolderRow targetName={destination.name} folder={folder} disabled={moving} />
            </DialogSettings>
          )}
          <MoveNotes notes={notes} />
          {error !== null && (
            <div className="px-5 pb-4">
              <DialogAlert message={error} wrap />
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <span className="flex-1" />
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
            disabled={moving || blocked}
            className="max-w-64 min-w-0"
          >
            {moving && <DotSpinner variant="working" label="Moving" />}
            <span className="truncate leading-normal">{moving ? "Moving…" : confirmLabel}</span>
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

function NoMachines({
  linked,
  empty,
  onRetry,
  onOpenSettings,
}: {
  readonly linked: LinkedEnvironments;
  readonly empty: boolean;
  readonly onRetry: () => void;
  readonly onOpenSettings: () => void;
}) {
  if (linked.kind === "loading") {
    return (
      <p role="status" className="px-3 py-2 text-label text-fg-muted">
        Looking for machines…
      </p>
    );
  }
  if (linked.kind === "error") {
    return (
      <div className="flex items-center gap-2 pr-1 pl-3">
        <p role="alert" className="min-w-0 flex-1 text-label text-danger">
          {linked.message}
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  }
  if (linked.kind === "ready" && !empty) return null;

  return (
    <button
      type="button"
      tabIndex={0}
      onClick={onOpenSettings}
      className="flex h-10 w-full items-center gap-2.5 rounded-row px-3 text-left text-body text-fg outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-focus"
    >
      <Icon icon={LinkIcon} className="size-4 text-fg-muted" />
      {linked.kind === "signed-out" ? "Sign in to link a machine" : "Link a machine"}
    </button>
  );
}
