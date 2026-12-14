import { Dialog } from "@base-ui/react/dialog";
import { describeApiError } from "@scuttle/client-runtime";
import type { Thread } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { useWorkspaceActions } from "@/lib/workspace.tsx";

export const PROMOTE_NAME_MAX = 120;
export const PROMOTE_PURPOSE_MAX = 400;
export const PROMOTE_COPY =
  "This thread keeps its history, checkout, and workers, and becomes the Scuttlehead’s home.";
export const SEED_LABEL = "Seed persona, memories & scratchpad from thread history";

const FIELD_CLASS =
  "h-9 w-full rounded-control bg-chrome px-3 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus disabled:opacity-50";

export function PromoteThreadDialog({
  thread,
  open,
  onOpenChange,
}: {
  readonly thread: Thread;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { promoteThreadToAgent } = useWorkspaceActions();
  const navigate = useNavigate();
  const nameRef = useRef<HTMLInputElement>(null);
  const [nameDraft, setName] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  const [seed, setSeed] = useState(true);
  const [promoting, setPromoting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const name = (nameDraft ?? thread.title).trim();

  const reset = () => {
    setName(null);
    setPurpose("");
    setSeed(true);
    setPromoting(false);
    setError(null);
  };

  const requestOpenChange = (next: boolean) => {
    if (promoting && !next) return;
    onOpenChange(next);
  };

  const promote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (promoting) return;
    setPromoting(true);
    setError(null);
    try {
      const { agent } = await promoteThreadToAgent(thread.id, {
        ...(name.length > 0 ? { name } : {}),
        ...(purpose.trim().length > 0 ? { purpose: purpose.trim() } : {}),
        seedFromHistory: seed,
      });
      setPromoting(false);
      onOpenChange(false);
      await navigate({ to: "/bots/$agentId", params: { agentId: agent.id } });
    } catch (cause) {
      setError(describeApiError(cause, "Couldn’t promote this thread."));
      setPromoting(false);
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={requestOpenChange}
      onExitComplete={reset}
      initialFocus={nameRef}
      className="top-[15vh] w-[min(28.25rem,calc(100vw-2rem))]"
    >
      <form onSubmit={(event) => void promote(event)}>
        <DialogCloseButton />
        <div className="flex flex-col gap-3 px-5 pt-5 pb-4">
          <DialogTitle className="pr-8">Promote to Scuttlehead</DialogTitle>
          <Dialog.Description className="text-label leading-5 text-pretty text-fg-muted">
            {PROMOTE_COPY}
          </Dialog.Description>
          <input
            ref={nameRef}
            type="text"
            aria-label="Scuttlehead name"
            maxLength={PROMOTE_NAME_MAX}
            value={nameDraft ?? thread.title}
            disabled={promoting}
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            placeholder="Scuttlehead name"
            className={FIELD_CLASS}
          />
          <input
            type="text"
            aria-label="Purpose (optional)"
            maxLength={PROMOTE_PURPOSE_MAX}
            value={purpose}
            disabled={promoting}
            onChange={(event) => setPurpose(event.target.value)}
            placeholder="Purpose (optional)"
            className={FIELD_CLASS}
          />
          <div className="flex items-center justify-between gap-4 pt-1 text-label text-fg-muted">
            <span className="min-w-0 text-pretty">{SEED_LABEL}</span>
            <Switch
              checked={seed}
              onCheckedChange={setSeed}
              disabled={promoting}
              aria-label={SEED_LABEL}
            />
          </div>
        </div>
        <DialogFooter>
          <div className="min-w-0 flex-1">
            {error !== null && <DialogAlert message={error} wrap />}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="dialog"
            disabled={promoting}
            onClick={() => requestOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="dialog"
            disabled={promoting || name.length === 0}
            className="px-3.5"
          >
            {promoting && <DotSpinner variant="working" label="Promoting" />}
            {promoting ? "Promoting…" : "Promote"}
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}
