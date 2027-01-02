import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { HarnessSyncState } from "@scuttle/contracts";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { HarnessMark } from "../HarnessMark.tsx";
import { conflictPrompt, skillsLabel, standardsLabel, type SyncLabel } from "./syncStatus.ts";

const COLUMNS =
  "grid w-full grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_1rem] items-center gap-2 px-2 md:grid-cols-[minmax(9rem,1fr)_minmax(7rem,11rem)_minmax(7rem,11rem)_1rem] md:gap-4 md:px-4";

interface HarnessTableProps {
  readonly harnesses: ReadonlyArray<HarnessSyncState>;
  readonly onAskAgent: (prompt: string) => void;
}

export function HarnessTable({ harnesses, onAskAgent }: HarnessTableProps) {
  const installed = harnesses.filter((harness) => harness.status !== "not-installed");
  const missing = harnesses.filter((harness) => harness.status === "not-installed");

  return (
    <div>
      <div aria-hidden className={cn(COLUMNS, "h-8 text-meta text-fg-muted")}>
        <span>Harness</span>
        <span>Skills</span>
        <span>Instructions</span>
      </div>
      <ul aria-label="Harnesses">
        {installed.map((harness) => (
          <HarnessRow key={harness.id} harness={harness} onAskAgent={onAskAgent} />
        ))}
        {missing.map((harness) => (
          <li key={harness.id} className={cn(COLUMNS, "h-10 text-label text-fg-faint")}>
            <HarnessName harness={harness} dimmed />
            <span>{skillsLabel(harness).text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HarnessRow({
  harness,
  onAskAgent,
}: {
  readonly harness: HarnessSyncState;
  readonly onAskAgent: (prompt: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const prompt = conflictPrompt(harness);
  const { standards } = harness;

  return (
    <li>
      <button
        type="button"
        tabIndex={0}
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          COLUMNS,
          "h-10 cursor-pointer rounded-control text-left text-label outline-none transition-colors duration-(--dur-hover) hover:bg-fg/4 focus-visible:shadow-focus",
        )}
      >
        <HarnessName harness={harness} />
        <Status subject="Skills" label={skillsLabel(harness)} />
        <Status subject="Instructions" label={standardsLabel(harness)} />
        <Icon
          icon={ChevronRightIcon}
          className={cn(
            "size-3.5 text-fg-faint transition-transform duration-150 ease-out",
            open && "rotate-90",
          )}
        />
      </button>

      {open && (
        <div
          id={detailsId}
          className="mt-1 mb-3 rounded-card bg-panel shadow-raised px-4 py-3 text-label"
        >
          <dl className="space-y-2">
            <Detail label="Skills">
              <Path path={harness.path} />
              <p className="text-fg-muted">
                {harness.linkedCount === 1 ? "1 skill" : `${harness.linkedCount} skills`}
              </p>
              {harness.conflictDetail !== undefined && (
                <p className="text-pretty text-warning">{harness.conflictDetail}</p>
              )}
            </Detail>
            {standards.kind !== "unsupported" && (
              <Detail label="Instructions">
                <Path path={standards.path} />
                {standards.hasAstackBlock && (
                  <p className="text-fg-muted">Shared with an astack block</p>
                )}
                {standards.kind === "conflict" && (
                  <p className="text-pretty text-warning">{standards.detail}</p>
                )}
              </Detail>
            )}
          </dl>
          {prompt !== null && (
            <Button variant="secondary" className="mt-3" onClick={() => onAskAgent(prompt)}>
              Ask agent to resolve
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function HarnessName({
  harness,
  dimmed = false,
}: {
  readonly harness: HarnessSyncState;
  readonly dimmed?: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className={cn("grid size-4 shrink-0 place-items-center", dimmed && "opacity-40")}>
        <HarnessMark harnessId={harness.id} />
      </span>
      <span className={cn("truncate", !dimmed && "text-fg")}>{harness.name}</span>
    </span>
  );
}

function Status({ subject, label }: { readonly subject: string; readonly label: SyncLabel }) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-2",
        label.tone === "quiet" && "text-fg-faint",
        label.tone === "ok" && "text-fg-muted",
        label.tone === "attention" && "text-fg",
      )}
    >
      {label.tone === "attention" && (
        <span aria-hidden className="size-1.5 shrink-0 rotate-45 rounded-[1px] bg-warning" />
      )}
      <span className="sr-only">{subject}: </span>
      <span className="truncate">{label.text}</span>
    </span>
  );
}

function Detail({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="gap-4 md:flex">
      <dt className="w-24 shrink-0 text-fg-muted">{label}</dt>
      <dd className="min-w-0 space-y-0.5">{children}</dd>
    </div>
  );
}

function Path({ path }: { readonly path: string }) {
  return <p className="break-all text-fg select-text">{path}</p>;
}
