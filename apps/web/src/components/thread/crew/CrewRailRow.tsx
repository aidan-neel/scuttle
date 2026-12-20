import { GitBranch as GitBranchIcon } from "@mynaui/icons-react";
import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { Presence } from "@/lib/livePresence.ts";
import { cn } from "@/lib/utils.ts";
import { WorkerMachine } from "./WorkerMachine.tsx";
import type { RemoteWorkerRef } from "@scuttle/contracts";
import { presenceMood } from "./CrewWorkerRow.tsx";

const TONE = {
  default: "text-fg-secondary",
  input: "text-attention",
  danger: "text-danger",
} as const;

function Phrase({ presence }: { readonly presence: Presence }) {
  if (presence.tone !== "input") return <span className="block truncate">{presence.phrase}</span>;
  return (
    <span className="line-clamp-2 text-balance">
      {presence.phrase.replaceAll(" · ", "\u00a0· ")}
    </span>
  );
}

function Location({
  branch,
  runtime,
  agent,
}: {
  readonly agent: boolean;
  readonly branch: string | undefined;
  readonly runtime: string | undefined;
}) {
  if (branch === undefined) return null;
  return (
    <p
      className={cn(
        "flex min-w-0 items-center gap-1 text-[0.75rem] text-fg-muted",
        agent && "font-mono",
      )}
    >
      <Icon icon={GitBranchIcon} className="size-3 shrink-0" />
      <span className="truncate">{branch}</span>
      {runtime !== undefined && (
        <span className="shrink-0 font-sans">
          · {runtime === "worktree" ? "Worktree" : "Local"}
        </span>
      )}
    </p>
  );
}

export function RailRow({
  name,
  remote,
  avatar,
  presence,
  branch,
  runtime,
  selected,
  done,
  onSelect,
  onOpen,
}: {
  readonly name: string;
  readonly remote?: RemoteWorkerRef | undefined;
  readonly avatar: BotAvatar | null;
  readonly presence: Presence | null;
  readonly branch?: string | undefined;
  readonly runtime?: string | undefined;
  readonly selected: boolean;
  readonly done: boolean;
  readonly onSelect?: (() => void) | undefined;
  readonly onOpen: () => void;
}) {
  return (
    <div
      data-selected={selected ? "" : undefined}
      className={cn(
        "relative isolate flex min-w-0 gap-2.5 rounded-row px-2 py-1.5",
        selected && "bg-fg/6",
      )}
    >
      {avatar && (
        <BotIdenticon
          avatar={avatar}
          size="rail"
          mood={presence === null ? "idle" : presenceMood(presence)}
          className="mt-px"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2">
          <button
            type="button"
            tabIndex={0}
            onClick={onOpen}
            className="min-w-0 flex-1 cursor-pointer truncate rounded-chip text-left text-label font-semibold text-fg outline-none hover:underline focus-visible:shadow-focus"
          >
            {name}
          </button>
          <WorkerMachine remote={remote} />
          {done && <span className="shrink-0 text-meta text-success">Done</span>}
        </div>
        {presence !== null &&
          (onSelect === undefined ? (
            <p className={cn("text-label", TONE[presence.tone])}>
              <Phrase presence={presence} />
            </p>
          ) : (
            <button
              type="button"
              tabIndex={0}
              aria-pressed={selected}
              title="Show latest output"
              onClick={onSelect}
              className={cn(
                "cursor-pointer rounded-chip text-left text-label outline-none hover:text-fg focus-visible:shadow-focus",
                TONE[presence.tone],
              )}
            >
              <Phrase presence={presence} />
            </button>
          ))}
        <Location agent={avatar !== null} branch={branch} runtime={runtime} />
      </div>
    </div>
  );
}
