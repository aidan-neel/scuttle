import { ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import { useId, useState } from "react";
import { Kbd } from "@/components/settings/primitives.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { BrowserQuickOpen } from "./BrowserQuickOpen.tsx";
import { type GitAvailability, isSurfaceDisabled, type LaunchableSurface } from "./sidebarModel.ts";
import type { SurfaceMeta } from "./surfaces.ts";

interface SurfaceLauncherProps {
  readonly threadId: string;
  readonly surfaces: ReadonlyArray<SurfaceMeta>;
  readonly git: GitAvailability;
  readonly onShow: (surface: LaunchableSurface) => void;
}

export function SurfaceLauncher({ threadId, surfaces, git, onShow }: SurfaceLauncherProps) {
  const [quickOpen, setQuickOpen] = useState(false);
  const headingId = useId();
  const drawerId = useId();
  const noteId = useId();
  const gitMissing = git === "not-a-repo";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-10">
      <nav aria-labelledby={headingId} className="m-auto flex w-full max-w-72 flex-col">
        <h2 id={headingId} className="mb-3 text-center text-title font-medium text-fg">
          Open a surface
        </h2>
        <ul className="flex flex-col gap-0.5">
          {surfaces.map((surface) => {
            const disabled = isSurfaceDisabled(surface.id, git);
            const isBrowser = surface.id === "browser";
            return (
              <li key={surface.id}>
                <div
                  className={cn(
                    "group/row relative flex h-9 items-center gap-1 rounded-control pr-1.5 transition-colors duration-(--dur-hover) ease-hover max-md:h-11",
                    disabled ? "text-fg-faint" : "text-fg hover:bg-(--wash)",
                  )}
                >
                  <button
                    type="button"
                    tabIndex={0}
                    disabled={disabled}
                    aria-keyshortcuts={surface.shortcut}
                    aria-describedby={disabled ? noteId : undefined}
                    onClick={() => onShow(surface.id)}
                    className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-control pl-2.5 text-left text-body outline-none after:absolute after:inset-0 after:rounded-control focus-visible:after:shadow-focus active:after:bg-(--wash) disabled:cursor-default"
                  >
                    <Icon
                      icon={surface.icon}
                      className={cn(
                        "size-[1.0625rem] shrink-0",
                        disabled ? "text-fg-faint" : "text-fg-secondary group-hover/row:text-fg",
                      )}
                    />
                    <span className="truncate">{surface.label}</span>
                  </button>
                  {isBrowser && (
                    <button
                      type="button"
                      tabIndex={0}
                      aria-label="Quick open a port or URL"
                      aria-expanded={quickOpen}
                      aria-controls={drawerId}
                      onClick={() => setQuickOpen((open) => !open)}
                      className="relative z-10 flex size-6 cursor-pointer items-center justify-center rounded-chip text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash-strong) hover:text-fg focus-visible:shadow-focus max-md:size-11"
                    >
                      <Icon
                        icon={ChevronDownIcon}
                        className={cn(
                          "size-[0.9375rem] transition-transform duration-150 ease-out",
                          quickOpen && "rotate-180",
                        )}
                      />
                    </button>
                  )}
                  <span
                    aria-hidden
                    className={cn(
                      "pointer-events-none relative max-md:hidden",
                      disabled && "opacity-50",
                    )}
                  >
                    <Kbd>{surface.shortcut}</Kbd>
                  </span>
                </div>
                {isBrowser && quickOpen && (
                  <div
                    id={drawerId}
                    className="px-2.5 pt-1.5 pb-3 transition-[opacity,translate] duration-160 ease-out starting:-translate-y-1 starting:opacity-0"
                  >
                    <BrowserQuickOpen
                      threadId={threadId}
                      autoFocus
                      onCancel={() => setQuickOpen(false)}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {gitMissing && (
          <p id={noteId} className="mt-4 px-2.5 text-center text-meta text-fg-muted">
            Changes and pull requests need a Git repository.
          </p>
        )}
      </nav>
    </div>
  );
}
