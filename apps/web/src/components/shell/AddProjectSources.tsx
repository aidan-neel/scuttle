import { DangerTriangle as DangerTriangleIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { parseRepoInput, type Project } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { getCloudApi } from "@/components/settings/cloudClient.ts";
import {
  availableEntries,
  repoLabel,
  useCloudProjects,
} from "@/components/settings/cloudProjects.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import type { SegmentOption } from "@/components/ui/SegmentedControl.tsx";
import { PlaceholderRows } from "@/components/ui/SkeletonSamples.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { useCloudAccount } from "@/lib/cloudAccount.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

export type ProjectSource = "folder" | "connect" | "github" | "git";

export const PROJECT_SOURCES: ReadonlyArray<SegmentOption<ProjectSource>> = [
  { value: "folder", label: "Local folder" },
  { value: "connect", label: "Scuttle Connect" },
  { value: "github", label: "GitHub" },
  { value: "git", label: "Git URL" },
];

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "error"; readonly message: string };

const IDLE: Phase = { kind: "idle" };

interface PanelProps {
  readonly onAdded: (project: Project) => void;
}

const FIELD =
  "h-8 w-full rounded-control bg-chrome px-2.5 font-mono text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus";

/** The folder most existing projects live in, so a clone lands beside them. */
export const useCloneParent = () =>
  useWorkspaceSelector((state) => {
    const counts = new Map<string, number>();
    for (const project of state.projects) {
      if (project.isScratch || project.environment !== undefined) continue;
      const parent = project.path.replace(/[\\/][^\\/]+[\\/]?$/, "");
      counts.set(parent, (counts.get(parent) ?? 0) + 1);
    }

    return [...counts.entries()].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? "~/Projects";
  });

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-meta font-medium text-fg-secondary">{label}</span>
      {children}
    </label>
  );
}

function Notice({ children }: { readonly children: ReactNode }) {
  return (
    <p className="grid h-full place-items-center px-8 text-center text-label text-fg-muted">
      {children}
    </p>
  );
}

function SourceFooter({
  phase,
  name,
  detail,
  label,
  disabled,
  onSubmit,
}: {
  readonly phase: Phase;
  readonly name: string | null;
  readonly detail: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly onSubmit: () => void;
}) {
  return (
    <footer className="flex h-14 shrink-0 items-center gap-3 border-t border-dialog-line px-3.5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {phase.kind === "error" ? (
          <p role="alert" className="flex min-w-0 flex-1 items-center gap-2 text-label text-danger">
            <Icon icon={DangerTriangleIcon} className="size-[0.9375rem] shrink-0" />
            <span className="min-w-0 flex-1 truncate" title={phase.message}>
              {phase.message}
            </span>
          </p>
        ) : name !== null ? (
          <>
            <Identicon name={name} size="md" className="shrink-0" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-body font-medium text-fg">{name}</span>
              <span className="truncate text-meta text-fg-muted">{detail}</span>
            </span>
          </>
        ) : null}
      </div>
      <Button
        type="button"
        variant="primary"
        size="md"
        disabled={disabled || phase.kind === "busy"}
        onClick={onSubmit}
        className="shrink-0"
      >
        {phase.kind === "busy" && <DotSpinner variant="working" label="Working" />}
        {label}
      </Button>
    </footer>
  );
}

export function CloudInstallPanel({ onAdded }: PanelProps) {
  const account = useCloudAccount();
  const signedIn = account.kind === "ready" && account.status.account.kind === "signed-in";
  const { load } = useCloudProjects(signedIn);
  const entries = availableEntries(load);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [destinations, setDestinations] = useState<Readonly<Record<string, string>>>({});
  const [phase, setPhase] = useState<Phase>(IDLE);
  const selected = entries.find((entry) => entry.project.id === selectedId) ?? entries[0];
  const destination =
    selected === undefined ? "" : (destinations[selected.project.id] ?? selected.suggestedPath);

  const install = async () => {
    if (selected === undefined || destination.trim().length === 0) return;
    setPhase({ kind: "busy" });
    try {
      const api = await getCloudApi();
      const result = await api.installCloudProject(selected.project.id, {
        destinationDir: destination.trim(),
      });
      setPhase(IDLE);
      onAdded(result.project);
    } catch (error) {
      const message = describeApiError(error, `Couldn’t install ${selected.project.name}.`);
      setPhase({ kind: "error", message });
    }
  };

  const notice = !signedIn
    ? "Sign in under Settings → Connect & Account to install projects from your other machines."
    : load.kind === "failed"
      ? load.message
      : load.kind === "ready" && load.view.kind === "unsupported"
        ? load.view.message
        : load.kind === "ready" && entries.length === 0
          ? "Every synced project is already on this machine."
          : null;

  return (
    <>
      <div className="flex h-[23rem] shrink-0 flex-col border-t border-dialog-line">
        {notice !== null ? (
          <Notice>{notice}</Notice>
        ) : load.kind !== "ready" ? (
          <div className="p-1.5">
            <PlaceholderRows count={5} />
          </div>
        ) : (
          <>
            <div
              role="listbox"
              aria-label="Synced projects not on this machine"
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
            >
              {entries.map((entry) => (
                <div
                  key={entry.project.id}
                  role="option"
                  aria-selected={entry === selected}
                  onClick={() => setSelectedId(entry.project.id)}
                  className={cn(
                    "flex h-11 cursor-pointer items-center gap-2.5 rounded-chip px-2",
                    entry === selected ? "bg-selected" : "hover:bg-(--wash)",
                  )}
                >
                  <Identicon name={entry.project.name} size="sm" className="shrink-0" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body text-fg">{entry.project.name}</span>
                    <span className="truncate font-mono text-meta text-fg-muted">
                      {repoLabel(entry)}
                    </span>
                  </span>
                </div>
              ))}
            </div>
            {selected !== undefined && (
              <div className="border-t border-dialog-line p-3.5">
                <Field label="Clone into">
                  <input
                    type="text"
                    value={destination}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(event) =>
                      setDestinations((all) => ({
                        ...all,
                        [selected.project.id]: event.target.value,
                      }))
                    }
                    onKeyDown={(event) => event.key === "Enter" && void install()}
                    className={FIELD}
                  />
                </Field>
              </div>
            )}
          </>
        )}
      </div>
      <SourceFooter
        phase={phase}
        name={selected?.project.name ?? null}
        detail="From Scuttle Connect"
        label="Install"
        disabled={selected === undefined || destination.trim().length === 0}
        onSubmit={() => void install()}
      />
    </>
  );
}

export function GitClonePanel({ onAdded }: PanelProps) {
  const account = useCloudAccount();
  const signedIn = account.kind === "ready" && account.status.account.kind === "signed-in";
  const parent = useCloneParent();
  const [url, setUrl] = useState("");
  const [folder, setFolder] = useState<string | null>(null);
  const [sync, setSync] = useState(true);
  const [phase, setPhase] = useState<Phase>(IDLE);
  const parsed = url.trim().length === 0 ? null : parseRepoInput(url);
  const remote = parsed?.ok === true ? parsed.remote : null;
  const destination = folder ?? (remote === null ? "" : `${parent}/${remote.name}`);

  const clone = async () => {
    if (remote === null || destination.trim().length === 0) return;
    setPhase({ kind: "busy" });
    try {
      const api = await getCloudApi();
      const result = await api.addCloudProject({
        repoUrl: url.trim(),
        install: true,
        sync: signedIn && sync,
        destinationDir: destination.trim(),
      });
      setPhase(IDLE);
      if (result.kind === "installed") onAdded(result.project);
    } catch (error) {
      setPhase({
        kind: "error",
        message: describeApiError(error, "Couldn’t clone that repository."),
      });
    }
  };

  const submitOnEnter = (key: string) => key === "Enter" && void clone();

  return (
    <>
      <div className="h-[23rem] shrink-0 space-y-4 border-t border-dialog-line p-3.5">
        <Field label="Repository">
          <input
            type="text"
            value={url}
            autoFocus
            spellCheck={false}
            autoComplete="off"
            placeholder="https://github.com/owner/repo or owner/repo"
            onChange={(event) => {
              setUrl(event.target.value);
              if (phase.kind === "error") setPhase(IDLE);
            }}
            onKeyDown={(event) => submitOnEnter(event.key)}
            className={FIELD}
          />
        </Field>
        {parsed !== null && !parsed.ok && (
          <p className="-mt-2.5 text-label text-danger">{parsed.reason}</p>
        )}
        <Field label="Clone into">
          <input
            type="text"
            value={destination}
            spellCheck={false}
            autoComplete="off"
            placeholder={`${parent}/repo`}
            onChange={(event) => setFolder(event.target.value)}
            onKeyDown={(event) => submitOnEnter(event.key)}
            className={FIELD}
          />
        </Field>
        <div className="flex items-center justify-between gap-4 rounded-control bg-(--wash) px-3 py-2.5">
          <span className="min-w-0">
            <span className="block text-body text-fg">Sync to Scuttle Connect</span>
            <span className="block text-label text-fg-muted">
              {signedIn
                ? "Install it on your other machines in one click. The URL syncs, never credentials or paths."
                : "Sign in under Settings → Connect & Account to sync projects."}
            </span>
          </span>
          <Switch
            checked={signedIn && sync}
            disabled={!signedIn}
            onCheckedChange={setSync}
            aria-label="Sync to Scuttle Connect"
          />
        </div>
      </div>
      <SourceFooter
        phase={phase}
        name={remote === null ? null : remote.name}
        detail={remote === null ? "" : (remote.githubRepo ?? remote.host)}
        label="Clone project"
        disabled={remote === null || destination.trim().length === 0}
        onSubmit={() => void clone()}
      />
    </>
  );
}
