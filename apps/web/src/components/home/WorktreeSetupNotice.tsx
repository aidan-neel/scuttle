import { Danger as DangerIcon, X as XIcon } from "@mynaui/icons-react";
import type { WorktreeSetupResult } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";

const EXCERPT_LINES = 8;

export const setupFailed = (setup: WorktreeSetupResult | undefined): setup is WorktreeSetupResult =>
  setup !== undefined && (setup.timedOut || setup.exitCode !== 0);

export const setupFailureReason = (setup: WorktreeSetupResult): string => {
  if (setup.timedOut) return `timed out after ${Math.round(setup.durationMs / 1000)}s`;
  return setup.exitCode === null ? "could not start" : `failed with exit code ${setup.exitCode}`;
};

export const setupOutputExcerpt = (output: string): string =>
  output.trimEnd().split("\n").slice(-EXCERPT_LINES).join("\n");

export function WorktreeSetupNotice({
  setup,
  onDismiss,
}: {
  readonly setup: WorktreeSetupResult;
  readonly onDismiss: () => void;
}) {
  const excerpt = setupOutputExcerpt(setup.output);
  return (
    <div
      role="status"
      data-worktree-setup-notice
      className="rounded-control border border-warning/30 bg-warning/10 px-3 py-2 text-label text-fg"
    >
      <div className="flex items-start gap-2">
        <Icon icon={DangerIcon} className="mt-0.5 size-[0.9375rem] shrink-0 text-warning" />
        <p className="min-w-0 flex-1">
          Moved to the new worktree, but its setup script {setupFailureReason(setup)}. Fix the
          script in Settings → Projects → Setup, or run it yourself in the worktree.
        </p>
        <button
          type="button"
          tabIndex={0}
          aria-label="Dismiss setup warning"
          onClick={onDismiss}
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-chip text-fg-muted outline-none hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
        >
          <Icon icon={XIcon} className="size-3.5" />
        </button>
      </div>
      <p className="mt-1 truncate pl-6 font-mono text-meta text-fg-muted" title={setup.script}>
        $ {setup.script}
      </p>
      {excerpt.length > 0 && (
        <pre className="mt-1 ml-6 max-h-32 overflow-auto rounded-chip bg-(--wash) px-2 py-1.5 font-mono text-[0.6875rem] leading-relaxed whitespace-pre-wrap text-fg-secondary">
          {excerpt}
        </pre>
      )}
    </div>
  );
}
