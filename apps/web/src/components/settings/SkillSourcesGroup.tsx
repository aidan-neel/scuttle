import {
  Folder as FolderIcon,
  Plus as PlusIcon,
  Refresh as RefreshIcon,
  Trash as TrashIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { useState } from "react";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { useSkillSources } from "@/lib/skillSources.ts";
import { SettingsGroup, SettingsRow, TextField } from "./primitives.tsx";

function PathText({ path }: { readonly path: string }) {
  return <code className="font-mono text-label break-all text-fg-muted select-text">{path}</code>;
}

export function SkillSourcesGroup() {
  const { view, busy, actionError, addDir, removeDir, rescan } = useSkillSources();
  const [draft, setDraft] = useState("");
  const [openError, setOpenError] = useState<string | null>(null);
  const openFolder = getDesktopBridge()?.openFolder;

  const add = () => {
    if (draft.trim().length === 0) return;
    void addDir(draft).then((added) => {
      if (added) setDraft("");
    });
  };

  const open = (path: string) => {
    setOpenError(null);
    openFolder?.(path).catch((cause: unknown) => {
      setOpenError(describeApiError(cause, "Could not open the folder."));
    });
  };

  if (view.kind === "error") {
    return (
      <SettingsGroup title="Skill folders">
        <div className="px-4 py-3">
          <FeedbackLine feedback={{ tone: "error", text: view.message }} />
        </div>
      </SettingsGroup>
    );
  }

  const sources = view.kind === "ready" ? view.sources : null;
  const feedback = actionError ?? openError;

  return (
    <div className="space-y-4">
      <SettingsGroup
        title="Skill folders"
        action={
          <Button variant="ghost" size="sm" disabled={busy || sources === null} onClick={rescan}>
            <Icon icon={RefreshIcon} />
            Rescan
          </Button>
        }
      >
        <SettingsRow
          title="Personal skills"
          description={
            <span className="block space-y-0.5">
              <span className="block">
                Each folder with a SKILL.md loads as /scuttle:&lt;folder&gt; and replaces a built-in
                skill with the same name.
              </span>
              {sources !== null && <PathText path={sources.personalDir} />}
            </span>
          }
          control={
            openFolder !== undefined && sources !== null ? (
              <Button variant="secondary" size="md" onClick={() => open(sources.personalDir)}>
                <Icon icon={FolderIcon} />
                Open folder
              </Button>
            ) : undefined
          }
        />
        {sources?.extraDirs.map((dir) => (
          <div key={dir} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <PathText path={dir} />
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${dir}`}
              disabled={busy}
              onClick={() => void removeDir(dir)}
            >
              <Icon icon={TrashIcon} />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
          <TextField
            value={draft}
            onChange={setDraft}
            onEnter={add}
            label="Add a skills folder"
            placeholder="~/.claude/skills"
            className="flex-1 sm:w-auto"
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || sources === null || draft.trim().length === 0}
            onClick={add}
          >
            <Icon icon={PlusIcon} />
            Add folder
          </Button>
        </div>
        {feedback !== null && (
          <div className="px-3 py-2">
            <FeedbackLine feedback={{ tone: "error", text: feedback }} />
          </div>
        )}
      </SettingsGroup>
      {sources !== null && sources.errors.length > 0 && (
        <SettingsGroup title={`${sources.errors.length} skipped`}>
          <ul aria-label="Skills that did not load" className="divide-y divide-line">
            {sources.errors.map((error) => (
              <li key={`${error.path}:${error.reason}`} className="space-y-0.5 px-4 py-2.5">
                <PathText path={error.path} />
                <p className="text-label text-danger">{error.reason}</p>
              </li>
            ))}
          </ul>
        </SettingsGroup>
      )}
    </div>
  );
}
