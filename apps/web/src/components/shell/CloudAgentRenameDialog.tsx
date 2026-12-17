import type { CloudAgent } from "@scuttle/contracts";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert, DialogShell, DialogTitle } from "@/components/ui/DialogShell.tsx";

function CloudAgentRenameForm({
  agent,
  onClose,
  onRename,
}: {
  readonly agent: CloudAgent;
  readonly onClose: () => void;
  readonly onRename: (agent: CloudAgent, name: string) => Promise<unknown> | void;
}) {
  const [name, setName] = useState(agent.name);
  const [failed, setFailed] = useState(false);
  const trimmed = name.trim();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (trimmed.length === 0) return;
    onClose();
    void Promise.resolve(onRename(agent, trimmed)).catch(() => setFailed(true));
  };

  return (
    <form onSubmit={submit}>
      <div className="flex flex-col gap-3 px-5 pt-5 pb-1">
        <DialogTitle>Rename agent</DialogTitle>
        <input
          type="text"
          aria-label="Agent name"
          maxLength={200}
          value={name}
          autoFocus
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          placeholder="Agent name"
          className="h-9 w-full rounded-control bg-chrome px-3 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus"
        />
        {failed && <DialogAlert message="Could not rename agent." />}
      </div>
      <div className="flex items-center gap-2 py-4 pr-4 pl-5">
        <div className="flex-1" />
        <Button type="button" variant="ghost" size="dialog" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="dialog" disabled={trimmed.length === 0}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function CloudAgentRenameDialog({
  agent,
  onOpenChange,
  onRename,
}: {
  readonly agent: CloudAgent | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRename: (agent: CloudAgent, name: string) => Promise<unknown> | void;
}) {
  return (
    <DialogShell
      open={agent !== null}
      onOpenChange={(next) => !next && onOpenChange(false)}
      className="top-[22vh] w-[min(25.625rem,calc(100vw-2rem))]"
    >
      {agent !== null && (
        <CloudAgentRenameForm
          key={agent.id}
          agent={agent}
          onClose={() => onOpenChange(false)}
          onRename={onRename}
        />
      )}
    </DialogShell>
  );
}
