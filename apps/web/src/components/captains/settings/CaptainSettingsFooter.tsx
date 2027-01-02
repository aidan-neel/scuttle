import { Check as CheckIcon } from "@mynaui/icons-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DialogAlert, DialogFooter } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { CaptainDraftState } from "./useCaptainDraft.ts";

export interface DangerActions {
  readonly onDemote: () => Promise<void> | void;
  readonly onArchive: () => Promise<void> | void;
}

export function CaptainSettingsFooter({
  name,
  danger,
  showSave,
  canSave,
  phase,
  save,
}: Pick<CaptainDraftState, "canSave" | "phase" | "save"> & {
  readonly name: string;
  readonly danger: DangerActions;
  readonly showSave: boolean;
}) {
  const [confirming, setConfirming] = useState<"demote" | "archive" | null>(null);
  const close = () => setConfirming(null);
  const busy = phase === "saving" || phase === "saved";

  return (
    <DialogFooter>
      <Button
        type="button"
        variant="destructive"
        size="dialog"
        disabled={busy}
        onClick={() => setConfirming("archive")}
      >
        Archive
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="dialog"
        disabled={busy}
        onClick={() => setConfirming("demote")}
      >
        Demote to thread
      </Button>
      <div className="flex min-w-0 flex-1 justify-end">
        {phase === "failed" && <DialogAlert message="Couldn't save" />}
      </div>
      {showSave && (
        <Button
          type="button"
          variant="primary"
          size="dialog"
          disabled={!canSave && phase !== "saved"}
          onClick={() => void save()}
          className="px-3.5"
        >
          {phase === "saved" ? (
            <>
              <Icon icon={CheckIcon} className="text-on-primary motion-safe:animate-check-pop" />
              Saved
            </>
          ) : (
            "Save"
          )}
        </Button>
      )}
      <ConfirmDialog
        open={confirming === "demote"}
        onOpenChange={close}
        title={`Demote ${name}?`}
        description="Its Crew become separate threads, and its limits and models are deleted. The chat stays."
        confirmLabel="Demote"
        onConfirm={danger.onDemote}
      />
      <ConfirmDialog
        open={confirming === "archive"}
        onOpenChange={close}
        title={`Archive ${name}?`}
        description="The Captain and its chat leave the sidebar."
        confirmLabel="Archive"
        onConfirm={danger.onArchive}
      />
    </DialogFooter>
  );
}
