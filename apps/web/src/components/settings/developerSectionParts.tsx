import { DangerTriangle as DangerTriangleIcon } from "@mynaui/icons-react";
import type { SelfDevActiveBuild, SelfDevRuntimeMode, SelfDevStatus } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { selfDevStatusLabel } from "@/lib/selfDevRuntimeLogic.ts";
import { SettingsRow, StatusPill } from "./primitives.tsx";

const RUNTIME_MODE_LABEL: Record<SelfDevRuntimeMode, string> = {
  desktop: "Desktop",
  standalone: "Standalone",
  "vite-dev": "Vite dev",
};

const MAX_NATIVE_FILES = 8;

const statusTone = (status: SelfDevStatus): "success" | "neutral" | "danger" => {
  if (status.state === "building" || status.state === "verifying") return "neutral";
  if (status.state === "failed" || status.state === "rolled-back") return "danger";
  if (status.state === "applied" || status.activeBuild !== null) return "success";
  return "neutral";
};

const layersLabel = (build: SelfDevActiveBuild | null): string => {
  if (build === null || build.layers.length === 0) return "No live layers";
  return build.layers.map((layer) => (layer === "web" ? "Web" : "Server")).join(" + ");
};

export const buildRefLabel = (build: SelfDevActiveBuild): string => {
  const branch = build.branch ?? "detached";
  const sha = build.headSha === null ? null : build.headSha.slice(0, 7);
  return sha === null ? branch : `${branch} · ${sha}`;
};

export function ErrorBanner({ message }: { readonly message: string }) {
  return (
    <div
      role="alert"
      className="wrap-anywhere rounded-row border border-danger/30 bg-danger/10 px-3 py-2 text-label text-danger"
    >
      {message}
    </div>
  );
}

export function NativeRebuildNotice({ files }: { readonly files: ReadonlyArray<string> }) {
  const visible = files.slice(0, MAX_NATIVE_FILES);
  const remaining = files.length - visible.length;

  return (
    <div className="px-4 py-3">
      <div className="flex items-start gap-2.5 rounded-control border border-warning/30 bg-warning/10 px-3 py-2.5 text-label text-fg">
        <Icon icon={DangerTriangleIcon} className="mt-0.5 size-[0.9375rem] shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p>
            Native changes need a desktop rebuild. Run{" "}
            <code className="font-mono">bun run desktop:install</code> to apply them.
          </p>
          {visible.length > 0 && (
            <ul className="mt-1.5 flex flex-col gap-0.5 font-mono text-meta text-fg-muted">
              {visible.map((file) => (
                <li key={file} className="wrap-anywhere">
                  {file}
                </li>
              ))}
              {remaining > 0 && <li>+{remaining} more</li>}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export function StatusSummaryRow({ status }: { readonly status: SelfDevStatus }) {
  const { activeBuild } = status;
  const label = selfDevStatusLabel(status);

  return (
    <SettingsRow
      title="Status"
      description={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {activeBuild === null ? (
            <span>Installed baseline</span>
          ) : (
            <>
              <span className="font-mono">{buildRefLabel(activeBuild)}</span>
              {activeBuild.dirty && <StatusPill tone="neutral">uncommitted</StatusPill>}
              <span>{layersLabel(activeBuild)}</span>
            </>
          )}
          <span>{RUNTIME_MODE_LABEL[status.runtimeMode]}</span>
        </span>
      }
      control={<StatusPill tone={statusTone(status)}>{label}</StatusPill>}
    />
  );
}
