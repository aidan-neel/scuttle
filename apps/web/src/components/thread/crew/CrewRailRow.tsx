import { GitBranch as GitBranchIcon } from "@mynaui/icons-react";
import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { motion } from "motion/react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { Presence } from "@/lib/livePresence.ts";
import { spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { presenceMood } from "./CrewWorkerRow.tsx";
import { LiveElapsed } from "./PresenceLine.tsx";

const TONE = { default: "text-fg-secondary", input: "text-input", danger: "text-danger" } as const;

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
}: {
  readonly branch: string | undefined;
  readonly runtime: string | undefined;
}) {
  if (branch === undefined) return null;
  return (
    <p className="flex min-w-0 items-center gap-1 font-mono text-[0.75rem] text-fg-muted">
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
  avatar,
  seed,
  presence,
  branch,
  runtime,
  selected,
  done,
  onSelect,
  onOpen,
}: {
  readonly name: string;
  readonly avatar: BotAvatar;
  readonly seed: string;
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
      className="relative isolate flex min-w-0 gap-2.5 rounded-row px-2 py-1.5"
    >
      {selected && (
        <motion.span
          layoutId="crew-rail-selected"
          aria-hidden
          transition={spring.snappy}
          className="absolute inset-0 -z-10 rounded-row bg-fg/6"
        />
      )}
      <BotIdenticon
        avatar={avatar}
        seed={seed}
        size="md"
        mood={presence === null ? "idle" : presenceMood(presence)}
        still
        ringed
        className="mt-0.5"
      />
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
          {done ? (
            <span className="shrink-0 text-meta text-success">Done</span>
          ) : (
            presence?.since != null && (
              <LiveElapsed since={presence.since} className="shrink-0 text-meta text-fg-muted" />
            )
          )}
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
        <Location branch={branch} runtime={runtime} />
      </div>
    </div>
  );
}
