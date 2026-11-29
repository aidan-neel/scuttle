import { describeApiError } from "@scuttle/client-runtime";
import type { UpdateWorktreeSettingsInput, WorktreeSettings } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { SettingsGroup, SettingsRow, TextField } from "./primitives.tsx";

const BRANCH_PREFIX_PATTERN = /^[A-Za-z0-9._/-]{0,40}$/;

export const worktreeSettingsPatch = (
  saved: WorktreeSettings,
  draft: Pick<WorktreeSettings, "worktreeRoot" | "branchPrefix">,
): UpdateWorktreeSettingsInput | null => {
  const root = draft.worktreeRoot.trim();
  const prefix = draft.branchPrefix.trim();
  const patch: { worktreeRoot?: string; branchPrefix?: string } = {};
  if (root.length > 0 && root !== saved.worktreeRoot) patch.worktreeRoot = root;
  if (prefix !== saved.branchPrefix && BRANCH_PREFIX_PATTERN.test(prefix)) {
    patch.branchPrefix = prefix;
  }
  return Object.keys(patch).length > 0 ? patch : null;
};

export function WorktreeSettingsGroup() {
  const [saved, setSaved] = useState<WorktreeSettings | null>(null);
  const [root, setRoot] = useState("");
  const [prefix, setPrefix] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const apply = (next: WorktreeSettings) => {
    setSaved(next);
    setRoot(next.worktreeRoot);
    setPrefix(next.branchPrefix);
  };

  useEffect(() => {
    let active = true;
    void getPlatformApi()
      .then((api) => api.getWorktreeSettings())
      .then(
        (next) => {
          if (active) apply(next);
        },
        (cause: unknown) => {
          if (active) setError(describeApiError(cause, "Could not load worktree settings."));
        },
      );
    return () => {
      active = false;
    };
  }, []);

  const save = async (patch: UpdateWorktreeSettingsInput) => {
    setSaving(true);
    setError(null);
    try {
      apply(await (await getPlatformApi()).updateWorktreeSettings(patch));
    } catch (cause) {
      setError(describeApiError(cause, "Could not save worktree settings."));
    } finally {
      setSaving(false);
    }
  };

  const patch =
    saved === null
      ? null
      : worktreeSettingsPatch(saved, { worktreeRoot: root, branchPrefix: prefix });
  const prefixInvalid = !BRANCH_PREFIX_PATTERN.test(prefix.trim());

  return (
    <SettingsGroup
      title="Worktrees"
      action={
        patch !== null && (
          <Button variant="primary" size="sm" disabled={saving} onClick={() => void save(patch)}>
            {saving ? "Saving…" : "Save"}
          </Button>
        )
      }
    >
      <SettingsRow
        title="Worktree folder"
        description="Where new worktrees are created. Existing ones stay where they are."
        control={
          <TextField
            label="Worktree folder"
            value={root}
            onChange={setRoot}
            placeholder="~/.scuttle/worktrees"
            {...(patch !== null ? { onEnter: () => void save(patch) } : {})}
          />
        }
      />
      <SettingsRow
        title="Branch prefix"
        description={
          prefixInvalid
            ? "Letters, digits, and . _ / - only."
            : `New branches look like ${prefix.trim() || ""}add-composer-history.`
        }
        control={
          <TextField
            label="Branch prefix"
            value={prefix}
            onChange={setPrefix}
            placeholder="scuttle/"
            className="sm:w-40"
            {...(patch !== null ? { onEnter: () => void save(patch) } : {})}
          />
        }
      />
      <SettingsRow
        title="Start new worktrees from origin"
        description="Fetch the base branch and branch from the remote copy, not your local one."
        control={
          <Switch
            aria-label="Start new worktrees from origin"
            checked={saved?.startFromOrigin ?? false}
            disabled={saved === null || saving}
            onCheckedChange={(startFromOrigin) => void save({ startFromOrigin })}
          />
        }
      />
      {error !== null && (
        <div className="px-4 py-2">
          <FeedbackLine feedback={{ tone: "error", text: error }} />
        </div>
      )}
    </SettingsGroup>
  );
}
