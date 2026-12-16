import { Dialog } from "@base-ui/react/dialog";
import { describeApiError } from "@scuttle/client-runtime";
import { type CloudAgent, type CloudThread, isWorkspacePath } from "@scuttle/contracts";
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
import { isReachable, useFleet } from "@/lib/fleet.tsx";
import { threadLocation } from "@/lib/workspaceScope.ts";
import { EnvironmentTargetList, LOCAL_TARGET, type TargetKey } from "./EnvironmentTargetList.tsx";
import { MoveFolderRow } from "./MoveFolderRow.tsx";

interface Props {
  readonly record: CloudAgent | CloudThread;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function CloudSwapDialog({ record, open, onOpenChange }: Props) {
  const { cloud, machines, local, remotes } = useFleet();
  const navigate = useNavigate();
  const [target, setTarget] = useState<TargetKey>(LOCAL_TARGET);
  const [path, setPath] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const environments = machines
    .filter((machine) => machine.environment.id !== record.environmentId && isReachable(machine))
    .map(({ environment }) => ({ ...environment, status: "online" as const }));
  const here = target === LOCAL_TARGET;
  const destination = here
    ? undefined
    : environments.find((environment) => environment.id === target);
  const cwd = path.trim();
  const invalid = cwd !== "" && !isWorkspacePath(cwd);
  const disabled = saving || invalid || (!here && !destination) || !cloud?.userId;
  const choose = (value: TargetKey) => {
    setTarget(value);
    setPath("");
    setError(null);
  };

  const swap = async () => {
    if (disabled || !cloud) return;
    setSaving(true);
    setError(null);

    const input = {
      targetEnvironmentId: destination?.id ?? null,
      ...(destination && { targetEnvironmentName: destination.name }),
      ...(cwd && { targetCwd: cwd }),
      expectedBindingVersion: record.bindingVersion,
    };

    try {
      const saved =
        "primaryThreadId" in record
          ? await cloud.swapCloudAgentEnvironment(record.id, input)
          : await cloud.swapCloudThreadEnvironment(record.id, input);
      const workspace = destination ? remotes.get(destination.id) : local;
      await workspace?.actions.refreshWorkspace();
      onOpenChange(false);

      if ("primaryThreadId" in saved && here) {
        await navigate({ to: "/agents/$agentId", params: { agentId: saved.id } });
        return;
      }

      const threadId = "primaryThreadId" in saved ? saved.primaryThreadId : saved.id;
      await navigate(threadLocation(threadId, destination?.id));
    } catch (cause) {
      setError(
        describeApiError(cause, "Couldn’t swap environments. Check the connection and try again."),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => !saving && onOpenChange(next)}
      onExitComplete={() => choose(LOCAL_TARGET)}
      className="top-[12vh] max-h-[calc(88dvh-1rem)] w-[min(28.25rem,calc(100vw-2rem))]"
    >
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void swap();
        }}
      >
        <DialogCloseButton />
        <div className="flex flex-col gap-2 px-5 pt-5 pb-4">
          <DialogTitle className="pr-8">Swap environment</DialogTitle>
          <Dialog.Description className="text-label leading-5 text-fg-muted">
            Choose where to continue from the last sync. Changes that haven’t synced will stay on
            the old machine.
          </Dialog.Description>
        </div>
        <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-5 pb-4">
          <EnvironmentTargetList
            value={target}
            onValueChange={choose}
            environments={environments}
            disabled={saving}
          />
          <MoveFolderRow
            targetName={destination?.name ?? "This machine"}
            local={here}
            value={path}
            invalid={invalid}
            edited={path !== ""}
            disabled={saving}
            onChange={setPath}
            onReset={() => setPath("")}
          />
          {!here && !destination && (
            <DialogAlert message="This machine went offline. Choose another destination." wrap />
          )}
          {error && <DialogAlert message={error} wrap />}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            size="dialog"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="dialog" disabled={disabled}>
            {saving ? "Swapping…" : "Confirm swap"}
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}
