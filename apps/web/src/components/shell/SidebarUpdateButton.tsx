import { Download as DownloadIcon, Refresh as RefreshIcon } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  installDesktopUpdate,
  isSidebarUpdateVisible,
  resolveScuttleUpdate,
  type ScuttleUpdateView,
  useUpdateSnapshot,
} from "@/lib/appUpdate.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { cn } from "@/lib/utils";

const ROW_CLASS =
  "relative mb-1.5 flex h-8 w-full min-w-0 items-center gap-2 overflow-hidden rounded-row bg-fg/[0.04] pr-1.5 pl-2.5 text-left text-label text-fg-secondary shadow-[inset_0_0_0_1px_var(--color-edge)] outline-none";
const ACTION_CLASS =
  "cursor-pointer transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus";

const versionLabel = (prefix: string, version: string | undefined, fallback: string) =>
  version === undefined ? fallback : `${prefix} v${version}`;

function RowContent({ icon, label }: { readonly icon: ReactNode; readonly label: string }) {
  return (
    <>
      <span className="grid size-[0.9375rem] shrink-0 place-items-center text-fg-muted">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </>
  );
}

function Status({ label, progress }: { readonly label: string; readonly progress?: number }) {
  return (
    <div role="status" className={ROW_CLASS}>
      <RowContent icon={<DotSpinner variant="working" label={label} />} label={label} />
      {progress !== undefined && (
        <span
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-primary transition-transform duration-200"
          style={{ transform: `scaleX(${progress / 100})` }}
        />
      )}
    </div>
  );
}

function ActionButton({
  label,
  icon,
  onClick,
}: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <button type="button" tabIndex={0} onClick={onClick} className={cn(ROW_CLASS, ACTION_CLASS)}>
      <RowContent icon={icon} label={label} />
    </button>
  );
}

function SettingsLink({ label }: { readonly label: string }) {
  return (
    <Link
      to="/settings/$section"
      params={{ section: "updates" }}
      tabIndex={0}
      className={cn(ROW_CLASS, ACTION_CLASS)}
    >
      <RowContent icon={<Icon icon={DownloadIcon} className="size-[0.9375rem]" />} label={label} />
    </Link>
  );
}

export function SidebarUpdateView({ view }: { readonly view: ScuttleUpdateView }) {
  if (!isSidebarUpdateVisible(view)) return null;

  const install = () => void installDesktopUpdate().catch(() => undefined);
  const downloadIcon = <Icon icon={DownloadIcon} className="size-[0.9375rem]" />;
  const restartIcon = <Icon icon={RefreshIcon} className="size-[0.9375rem]" />;
  switch (view.kind) {
    case "install":
      return (
        <ActionButton
          label={versionLabel(
            view.switchesTrack ? "Switch to" : "Update to",
            view.version,
            "Update now",
          )}
          icon={downloadIcon}
          onClick={install}
        />
      );
    case "downloading":
      return (
        <Status
          label={view.progress === undefined ? "Updating…" : `Updating… ${view.progress}%`}
          progress={view.progress ?? 0}
        />
      );
    case "restart":
      return <ActionButton label="Restart to update" icon={restartIcon} onClick={install} />;
    case "restarting":
      return <Status label="Restarting…" />;
    case "reload":
      return (
        <ActionButton
          label="Reload to update"
          icon={restartIcon}
          onClick={() => window.location.reload()}
        />
      );
    case "self-update":
      return <SettingsLink label="Update Scuttle" />;
    case "manual":
    case "blocked":
      return <SettingsLink label={versionLabel("Update", view.version, "Update available")} />;
    default:
      return null;
  }
}

export function SidebarUpdateButton() {
  const { desktopState, overview } = useUpdateSnapshot();
  const isDesktop = getDesktopBridge() !== null;

  return <SidebarUpdateView view={resolveScuttleUpdate({ isDesktop, desktopState, overview })} />;
}
