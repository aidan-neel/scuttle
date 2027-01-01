import type { ExternalSkill, UpdateExternalSkillInput } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { repositoryLabel, shortCommit } from "@/lib/externalSkills.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { ACTIVATION_OPTIONS, checkIntervalOptions } from "./options.ts";

const MAX_LISTED_FILES = 4;

interface ExternalSkillDetailsProps {
  readonly skill: ExternalSkill;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onUpdate: (input: UpdateExternalSkillInput) => void;
  readonly onCheck: () => void;
  readonly onMovePin: () => void;
}

export function ExternalSkillDetails({
  skill,
  busy,
  error,
  onUpdate,
  onCheck,
  onMovePin,
}: ExternalSkillDetailsProps) {
  const pinned = skill.pinnedCommit !== null;

  return (
    <section aria-label="Git source" className="text-label">
      <StateNotice
        skill={skill}
        busy={busy}
        error={error}
        onCheck={onCheck}
        onMovePin={onMovePin}
      />
      <dl>
        <Row label="Repository">
          <RepositoryLink repoUrl={skill.repoUrl} />
        </Row>
        <Row label="Branch">
          <span className="truncate">{skill.branch}</span>
        </Row>
        <Row label="Commit">
          <code title={skill.commit} className="font-mono text-meta">
            {shortCommit(skill.commit)}
          </code>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => onUpdate({ pinned: !pinned })}
          >
            {pinned ? "Unpin" : "Pin"}
          </Button>
        </Row>
        <Row label="Checked">
          <CheckedAge at={skill.lastCheckedAt} />
          <Button variant="secondary" size="sm" disabled={busy} onClick={onCheck}>
            {busy ? "Checking…" : "Check now"}
          </Button>
        </Row>
        <Row label="Activation">
          <Picker
            label="Activation"
            variant="bare"
            className="-mr-1.5 text-fg"
            value={skill.activation}
            options={ACTIVATION_OPTIONS}
            disabled={busy}
            onValueChange={(activation) => onUpdate({ activation })}
          />
        </Row>
        <Row label="Check for updates">
          <Picker
            label="Check for updates"
            variant="bare"
            className="-mr-1.5 text-fg"
            value={String(skill.checkIntervalHours)}
            options={checkIntervalOptions(skill.checkIntervalHours)}
            disabled={busy || pinned}
            onValueChange={(hours) => onUpdate({ checkIntervalHours: Number(hours) })}
          />
        </Row>
        <Row label="Install updates automatically">
          <Switch
            checked={skill.autoUpdate}
            disabled={busy || pinned}
            aria-label="Install updates automatically"
            onCheckedChange={(autoUpdate) => onUpdate({ autoUpdate })}
          />
        </Row>
      </dl>
    </section>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex h-8 items-center justify-between gap-3">
      <dt className="shrink-0 text-fg-muted">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2.5 text-fg">{children}</dd>
    </div>
  );
}

function RepositoryLink({ repoUrl }: { readonly repoUrl: string }) {
  const label = repositoryLabel(repoUrl);
  if (!repoUrl.startsWith("https://")) {
    return (
      <span title={repoUrl} className="truncate">
        {label}
      </span>
    );
  }

  return (
    <a
      href={repoUrl}
      target="_blank"
      rel="noreferrer"
      tabIndex={0}
      className="truncate rounded-chip underline-offset-2 outline-none hover:underline focus-visible:shadow-focus"
    >
      {label}
    </a>
  );
}

function CheckedAge({ at }: { readonly at: string | null }) {
  if (at === null) return <span>Never</span>;
  const age = formatRelativeAge(at);
  return <time dateTime={at}>{age === "now" ? "Just now" : `${age} ago`}</time>;
}

function StateNotice({
  skill,
  busy,
  error,
  onCheck,
  onMovePin,
}: {
  readonly skill: ExternalSkill;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onCheck: () => void;
  readonly onMovePin: () => void;
}) {
  const { state } = skill;
  if (state.kind === "dirty") {
    const listed = state.changedFiles.slice(0, MAX_LISTED_FILES);
    const rest = state.changedFiles.length - listed.length;
    return (
      <Notice title="Local edits are blocking updates">
        <ul className="mt-1 font-mono text-meta text-fg-muted">
          {listed.map((file) => (
            <li key={file} className="truncate" title={file}>
              {file}
            </li>
          ))}
        </ul>
        {rest > 0 && <p className="text-meta text-fg-muted">{rest} more</p>}
      </Notice>
    );
  }
  if (error !== null) return <Notice title={error} />;

  switch (state.kind) {
    case "current":
      return null;
    case "update-available":
      return (
        <Notice
          title="Update available"
          action={
            <Button
              variant="keycap"
              size="sm"
              disabled={busy}
              onClick={skill.pinnedCommit === null ? onCheck : onMovePin}
            >
              {busy ? "Updating…" : `Update to ${shortCommit(state.commit)}`}
            </Button>
          }
        />
      );
    case "missing":
      return (
        <Notice
          title="The local copy is gone"
          action={
            <Button variant="secondary" size="sm" disabled={busy} onClick={onCheck}>
              Clone again
            </Button>
          }
        />
      );
    case "error":
      return <Notice title={state.detail} />;
  }
}

function Notice({
  title,
  action,
  children,
}: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div role="status" className="mb-2 rounded-control bg-fg/[0.045] px-3 py-2">
      <div className="flex min-h-6 items-center gap-2.5">
        <span aria-hidden className="size-1.5 shrink-0 rotate-45 rounded-[1px] bg-warning" />
        <p className="min-w-0 flex-1 text-pretty break-words text-fg">{title}</p>
        {action}
      </div>
      {children !== undefined && <div className="pl-4">{children}</div>}
    </div>
  );
}
