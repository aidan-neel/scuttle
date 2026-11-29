import {
  MaximizeOne as MaximizeIcon,
  MinimizeOne as MinimizeIcon,
  PanelRightClose as PanelRightCloseIcon,
  Plus as PlusIcon,
  Swatches as SwatchesIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { type DesignFileId, isProjectId, isThreadId } from "@scuttle/shared/ids";
import { type FormEvent, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils.ts";
import { nextUntitledName } from "./designCanvasModel.ts";
import { DesignWorkspace } from "./DesignWorkspace.tsx";
import type { ThreadDesign } from "./useThreadDesign.ts";

interface ThreadDesignPanelProps {
  readonly design: ThreadDesign;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly fullscreen: boolean;
  readonly onToggleFullscreen: () => void;
  readonly onClose: () => void;
  readonly onSelectFile: (fileId: DesignFileId | null) => void;
  readonly onSendToThread: (message: string) => Promise<void>;
}

export function ThreadDesignPanel({
  design,
  threadId,
  projectId,
  fullscreen,
  onToggleFullscreen,
  onClose,
  onSelectFile,
  onSendToThread,
}: ThreadDesignPanelProps) {
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const { files, activeFile, detail } = design;

  const createFile = async (name: string) => {
    if (!isThreadId(threadId) || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await (
        await getPlatformApi()
      ).createDesignFile({
        name,
        threadId,
        ...(projectId !== null && isProjectId(projectId) ? { projectId } : {}),
      });
      design.addFile(created);
      onSelectFile(created.file.id);
    } catch (error) {
      setCreateError(describeApiError(error, "Couldn't create the design file."));
    } finally {
      setCreating(false);
    }
  };
  const createUntitled = () => void createFile(nextUntitledName(files));

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col bg-chrome">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line pr-2 pl-2">
        <div
          role="tablist"
          aria-label="Design files"
          className="scrollbar-none flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
          {files.map((file) => {
            const active = file.id === activeFile?.id;
            return (
              <button
                key={file.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectFile(file.id)}
                className={cn(
                  "flex h-7 max-w-52 shrink-0 cursor-pointer items-center gap-1.5 rounded-control px-2.5 text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
                  active
                    ? "bg-panel text-fg shadow-[inset_0_0_0_1px_var(--color-edge-strong)]"
                    : "text-fg-muted hover:bg-(--wash) hover:text-fg",
                )}
              >
                <Icon
                  icon={SwatchesIcon}
                  className={cn("size-3.5 shrink-0", active ? "text-[#a598fa]" : "")}
                />
                <span className="truncate">{file.name}</span>
              </button>
            );
          })}
          <Button
            variant="ghost"
            size="icon"
            aria-label="New design file"
            disabled={creating || !design.available}
            onClick={createUntitled}
          >
            <Icon icon={PlusIcon} />
          </Button>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={fullscreen ? "Exit full screen" : "Full screen"}
          aria-pressed={fullscreen}
          onClick={onToggleFullscreen}
        >
          <Icon icon={fullscreen ? MinimizeIcon : MaximizeIcon} />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Close design pane" onClick={onClose}>
          <Icon icon={PanelRightCloseIcon} />
        </Button>
      </div>

      {createError !== null && (
        <p
          role="alert"
          className="border-b border-line bg-danger/8 px-4 py-2 text-meta text-danger"
        >
          {createError}
        </p>
      )}

      {files.length === 0 ? (
        <DesignLauncher
          creating={creating}
          onCreate={(name) => void createFile(name)}
          placeholder={nextUntitledName(files)}
        />
      ) : detail.kind === "ready" ? (
        <DesignWorkspace
          key={detail.detail.file.id}
          detail={detail.detail}
          files={files}
          presence={design.presence}
          updateDetail={design.updateDetail}
          onSelectFile={onSelectFile}
          onCreateFile={createUntitled}
          onSendToThread={onSendToThread}
        />
      ) : detail.kind === "error" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p role="alert" className="max-w-72 text-label text-fg-secondary">
            {detail.message}
          </p>
          <Button variant="secondary" onClick={design.reload}>
            Retry
          </Button>
        </div>
      ) : (
        <Skeleton loading label="Loading design" className="skullet-fill">
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <span skullet-own="" hidden />
            <div className="flex flex-1 items-center justify-center p-8">
              <div skullet-block="" className="h-72 w-full max-w-md rounded-card" />
            </div>
            <div className="hidden w-72 shrink-0 flex-col gap-3 border-l border-line bg-sidebar p-4 lg:flex">
              <div className="text-label font-medium text-fg">Artboard</div>
              <div skullet-block="" className="h-7 w-full rounded-control" />
              <div className="grid grid-cols-2 gap-2">
                <div skullet-block="" className="h-7 rounded-control" />
                <div skullet-block="" className="h-7 rounded-control" />
              </div>
              <div skullet-block="" className="h-32 w-full rounded-row" />
            </div>
          </div>
        </Skeleton>
      )}
    </div>
  );
}

function DesignLauncher({
  creating,
  placeholder,
  onCreate,
}: {
  readonly creating: boolean;
  readonly placeholder: string;
  readonly onCreate: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onCreate(name.trim() || placeholder);
  };

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-12">
      <form onSubmit={submit} className="flex w-full max-w-80 flex-col gap-3">
        <h2 className="text-title font-medium text-fg">New design file</h2>
        <div className="flex gap-2">
          <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control bg-canvas px-2.5 shadow-[inset_0_0_0_1px_var(--color-edge)] focus-within:shadow-[inset_0_0_0_1px_var(--color-edge-strong),var(--shadow-focus)]">
            <Icon icon={SwatchesIcon} className="size-3.5 shrink-0 text-fg-faint" />
            <span className="sr-only">File name</span>
            <input
              value={name}
              maxLength={160}
              onChange={(event) => setName(event.target.value)}
              placeholder={placeholder}
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-faint"
            />
          </label>
          <Button type="submit" variant="primary" size="lg" disabled={creating}>
            {creating ? "Creating…" : "Create"}
          </Button>
        </div>
      </form>
    </div>
  );
}
