import {
  ArrowUpRight,
  Dots,
  Folder as FolderIcon,
  Plus as PlusIcon,
  Refresh as RefreshIcon,
  Trash as TrashIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { Menu } from "@base-ui/react/menu";
import { MENU_ITEM_CLASS, MENU_ITEM_DANGER_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { DialogShell, DialogTitle, DialogCloseButton } from "@/components/ui/DialogShell.tsx";
import { useState } from "react";
import { FeedbackLine } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { useSkillSources } from "@/lib/skillSources.ts";
import { SettingsGroup, TextField } from "./primitives.tsx";

function PathText({ path }: { readonly path: string }) {
  return <code className="font-mono text-label break-all text-fg-muted select-text">{path}</code>;
}

export function SkillSourcesGroup() {
  const { view, busy, actionError, addDir, removeDir, rescan } = useSkillSources();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [openError, setOpenError] = useState<string | null>(null);
  const openFolder = getDesktopBridge()?.openFolder;

  const add = () => {
    if (busy || draft.trim().length === 0) return;
    void addDir(draft).then((added) => {
      if (added) {
        setDraft("");
        setAdding(false);
      }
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="mr-auto text-body font-medium text-fg">Skill folders</h2>
        <Button variant="ghost" size="md" disabled={busy || !sources} onClick={rescan}>
          <Icon icon={RefreshIcon} />
          Rescan
        </Button>
        <Button
          variant="primary"
          size="lg"
          disabled={busy || !sources}
          onClick={() => setAdding(true)}
        >
          <Icon icon={PlusIcon} />
          Add folder
        </Button>
      </div>
      <SettingsGroup className="divide-y divide-edge border border-edge py-0">
        <div className="flex min-h-14 items-center gap-3 px-4">
          <Icon icon={FolderIcon} className="size-5 text-[#429ba9]" />
          <span className="flex-1 text-body font-medium" title={sources?.personalDir}>
            Personal skills
          </span>
          {openFolder && sources && (
            <Button variant="ghost" onClick={() => open(sources.personalDir)}>
              <Icon icon={ArrowUpRight} />
              Open
            </Button>
          )}
        </div>
        {sources?.extraDirs.map((dir) => {
          const name = dir.split(/[\\/]/).filter(Boolean).at(-1) ?? dir;
          return (
            <div key={dir} className="flex min-h-14 items-center gap-3 px-4">
              <Icon icon={FolderIcon} className="size-5 text-fg-muted" />
              <span className="min-w-0 flex-1 truncate text-body" title={dir}>
                {name}
              </span>
              <Menu.Root>
                <Menu.Trigger
                  render={<Button variant="ghost" size="icon" aria-label={`Actions for ${name}`} />}
                >
                  <Icon icon={Dots} />
                </Menu.Trigger>
                <MenuPopup label="Folder actions" align="end">
                  {openFolder && (
                    <Menu.Item className={MENU_ITEM_CLASS} onClick={() => open(dir)}>
                      <Icon icon={ArrowUpRight} />
                      Open
                    </Menu.Item>
                  )}
                  <Menu.Item
                    className={MENU_ITEM_DANGER_CLASS}
                    disabled={busy}
                    onClick={() => void removeDir(dir)}
                  >
                    <Icon icon={TrashIcon} />
                    Remove folder
                  </Menu.Item>
                </MenuPopup>
              </Menu.Root>
            </div>
          );
        })}
      </SettingsGroup>
      {!adding && feedback !== null && (
        <FeedbackLine feedback={{ tone: "error", text: feedback }} />
      )}
      <DialogShell
        open={adding}
        onOpenChange={setAdding}
        className="top-[25vh] w-[min(28rem,calc(100vw-2rem))] gap-4 p-5"
      >
        <header className="flex items-center">
          <DialogTitle>Add folder</DialogTitle>
          <DialogCloseButton />
        </header>
        <TextField
          value={draft}
          onChange={setDraft}
          onEnter={add}
          label="Add a skills folder"
          placeholder="Folder path"
          className="sm:w-full"
        />
        {actionError && <FeedbackLine feedback={{ tone: "error", text: actionError }} />}
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={() => setAdding(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !draft.trim()} onClick={add}>
            Add folder
          </Button>
        </div>
      </DialogShell>
      {sources !== null && sources.errors.length > 0 && (
        <SettingsGroup title={`${sources.errors.length} skipped`}>
          <ul aria-label="Skills that did not load">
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
