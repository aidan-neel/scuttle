import { Dialog } from "@base-ui/react/dialog";
import { describeApiError } from "@scuttle/client-runtime";
import type { Project } from "@scuttle/contracts";
import { useState } from "react";
import { GitInput, GitTextarea } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogShell,
} from "@/components/ui/DialogShell.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";

const THREAD_CODE_PATTERN = /^[A-Z0-9]{2,8}$/;

export const normalizeThreadCode = (value: string): string =>
  value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);

type ThreadCodeCheck =
  | { readonly kind: "clear" }
  | { readonly kind: "valid"; readonly code: string }
  | { readonly kind: "invalid"; readonly message: string };

export const checkThreadCode = (value: string): ThreadCodeCheck => {
  const code = value.trim();
  if (code.length === 0) return { kind: "clear" };
  return THREAD_CODE_PATTERN.test(code)
    ? { kind: "valid", code }
    : { kind: "invalid", message: "Use 2–8 letters or digits." };
};

function SetupForm({
  project,
  onClose,
}: {
  readonly project: Project;
  readonly onClose: () => void;
}) {
  const { refreshWorkspace } = useWorkspaceActions();
  const [threadCode, setThreadCode] = useState(project.threadCode ?? "");
  const [script, setScript] = useState(project.worktreeSetupScript ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeCheck = checkThreadCode(threadCode);
  const dirty =
    threadCode !== (project.threadCode ?? "") || script !== (project.worktreeSetupScript ?? "");
  const example = codeCheck.kind === "valid" ? `${codeCheck.code}-12` : "SCUT-12";

  const save = async () => {
    if (codeCheck.kind === "invalid" || saving) return;
    setSaving(true);
    setError(null);
    try {
      await (
        await getPlatformApi()
      ).updateProject(project.id, {
        threadCode: codeCheck.kind === "valid" ? codeCheck.code : null,
        worktreeSetupScript: script.trim().length > 0 ? script : null,
      });
      await refreshWorkspace();
      onClose();
    } catch (cause) {
      setError(describeApiError(cause, "Could not save project setup."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogCloseButton />
      <div className="flex items-center gap-2.5 px-5 pt-4 pb-3">
        <Identicon name={project.name} size="md" />
        <div className="min-w-0">
          <Dialog.Title className="truncate text-body font-semibold text-fg">
            {project.name} setup
          </Dialog.Title>
          <p title={project.path} className="truncate font-mono text-meta text-fg-faint">
            {project.path}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-4 px-5 pb-5">
        <label className="flex flex-col gap-1.5">
          <span className="text-label font-medium text-fg-secondary">Thread code</span>
          <GitInput
            value={threadCode}
            onChange={(event) => setThreadCode(normalizeThreadCode(event.target.value))}
            placeholder="SCUT"
            aria-invalid={codeCheck.kind === "invalid"}
            className="w-40 font-mono uppercase"
          />
          <span
            className={
              codeCheck.kind === "invalid" ? "text-meta text-danger" : "text-meta text-fg-muted"
            }
          >
            {codeCheck.kind === "invalid"
              ? codeCheck.message
              : `Prefixes issue and worker keys, like ${example}.`}
          </span>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-label font-medium text-fg-secondary">Worktree setup script</span>
            <span className="font-mono text-meta text-fg-faint">initialize.sh</span>
          </span>
          <GitTextarea
            value={script}
            onChange={(event) => setScript(event.target.value)}
            placeholder="bun install"
            rows={6}
            spellCheck={false}
            className="font-mono text-[0.78125rem]"
          />
          <span className="text-meta text-fg-muted">
            Runs in every new worktree before the agent starts, with $SCUTTLE_PROJECT_ROOT and
            $SCUTTLE_WORKTREE_PATH set. Leave empty to run nothing.
          </span>
        </label>
      </div>
      <DialogFooter>
        <div className="min-w-0 flex-1">{error !== null && <DialogAlert message={error} />}</div>
        <Button type="button" variant="ghost" size="dialog" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="dialog"
          disabled={!dirty || saving || codeCheck.kind === "invalid"}
          className="px-3.5"
        >
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ProjectSetupDialog({
  project,
  onOpenChange,
}: {
  readonly project: Project | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogShell
      open={project !== null}
      onOpenChange={onOpenChange}
      className="top-[12vh] w-[min(30rem,calc(100vw-2rem))]"
    >
      {project !== null && (
        <SetupForm key={project.id} project={project} onClose={() => onOpenChange(false)} />
      )}
    </DialogShell>
  );
}
