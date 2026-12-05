import type { ThreadLive } from "@scuttle/contracts";
import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { isOpenAsk, type LiveTapeEntry } from "@/lib/liveStore.ts";
import { fadeSwap, spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { FACE_RING } from "./CrewRailRow.tsx";

export type TapeFilter = "all" | "needs-me" | "workers";

export interface TapeActor {
  readonly name: string;
  readonly avatar: BotAvatar;
  readonly seed: string;
  readonly isLead: boolean;
}

const FILTERS: ReadonlyArray<{ readonly id: TapeFilter; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "needs-me", label: "Needs me" },
  { id: "workers", label: "Workers" },
];

export const filterTape = (
  tape: ReadonlyArray<LiveTapeEntry>,
  actors: ReadonlyMap<string, TapeActor>,
  byThread: ReadonlyMap<string, ThreadLive>,
  filter: TapeFilter,
): ReadonlyArray<LiveTapeEntry> =>
  tape.filter((entry) => {
    const actor = actors.get(entry.threadId);
    if (actor === undefined) return false;
    if (filter === "needs-me") return isOpenAsk(entry, byThread);
    if (filter === "workers") return !actor.isLead;
    return true;
  });

const EMPTY: Record<TapeFilter, string> = {
  all: "Activity shows here as it happens.",
  "needs-me": "Nothing is waiting on you.",
  workers: "Activity shows here as it happens.",
};

const CLOCK = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export function CrewTape({
  tape,
  byThread,
  actors,
}: {
  readonly tape: ReadonlyArray<LiveTapeEntry>;
  readonly byThread: ReadonlyMap<string, ThreadLive>;
  readonly actors: ReadonlyMap<string, TapeActor>;
}) {
  const [filter, setFilter] = useState<TapeFilter>("all");
  const counts = new Map(
    FILTERS.map(({ id }) => [id, filterTape(tape, actors, byThread, id).length]),
  );
  const entries = filterTape(tape, actors, byThread, filter).toReversed();
  const [drained, setDrained] = useState(entries.length === 0);
  if (entries.length > 0 && drained) setDrained(false);
  const empty = entries.length === 0 && drained ? EMPTY[filter] : null;
  const [shownEmpty, setShownEmpty] = useState(empty);
  const [afterEmpty, setAfterEmpty] = useState(false);
  if (shownEmpty !== empty) {
    setShownEmpty(empty);
    if (empty === null) setAfterEmpty(true);
  }

  return (
    <section aria-labelledby="crew-tape-heading" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2">
        <h3 id="crew-tape-heading" className="text-label font-semibold text-fg">
          Activity
        </h3>
      </div>
      <div
        role="group"
        aria-label="Filter activity"
        className="mx-3 mb-2 grid grid-cols-3 gap-0.5 rounded-control bg-fg/5 p-0.5"
      >
        {FILTERS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            tabIndex={0}
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
            className={cn(
              "relative isolate flex h-7 cursor-pointer items-center justify-center gap-1 rounded-chip text-label outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus motion-reduce:transition-none",
              filter === id ? "font-medium text-fg" : "text-fg-secondary hover:text-fg",
            )}
          >
            {filter === id && (
              <motion.span
                layoutId="crew-tape-filter"
                aria-hidden
                transition={spring.snappy}
                className="absolute inset-0 -z-10 rounded-chip bg-raised shadow-raised"
              />
            )}
            {label}
            <span
              className={cn(
                "tabular-nums",
                id === "needs-me" && (counts.get(id) ?? 0) > 0 ? "text-input" : "text-fg-muted",
              )}
            >
              {counts.get(id)}
            </span>
          </button>
        ))}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ol
          aria-label="Activity"
          className="scrollbar-none relative min-h-0 flex-1 overflow-y-auto px-2 pb-3"
        >
          <AnimatePresence initial={false} mode="popLayout" onExitComplete={() => setDrained(true)}>
            {entries.map((entry) => {
              const actor = actors.get(entry.threadId);
              if (actor === undefined) return null;
              return (
                <motion.li
                  key={entry.id}
                  layout="position"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={
                    afterEmpty
                      ? { ...spring.smooth, delay: fadeSwap.exit.transition.duration }
                      : spring.smooth
                  }
                  className="flex min-w-0 items-center gap-2.5 rounded-chip px-2 py-1"
                >
                  <time
                    dateTime={new Date(entry.at).toISOString()}
                    className="shrink-0 font-mono text-[0.75rem] text-fg-muted tabular-nums"
                  >
                    {CLOCK.format(entry.at)}
                  </time>
                  <BotIdenticon
                    avatar={actor.avatar}
                    seed={actor.seed}
                    size="sm"
                    still
                    className={FACE_RING}
                  />
                  <p className="min-w-0 flex-1 truncate text-label text-fg-secondary">
                    <span className="font-medium text-fg">{actor.name}</span>{" "}
                    <span className={isOpenAsk(entry, byThread) ? "text-input" : undefined}>
                      {lowerFirst(entry.phrase)}
                    </span>
                  </p>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
        <AnimatePresence initial={false} mode="wait" onExitComplete={() => setAfterEmpty(false)}>
          {empty !== null && (
            <motion.p
              key={empty}
              {...fadeSwap}
              className="pointer-events-none absolute inset-x-0 top-0 px-4 py-3 text-label text-fg-muted"
            >
              {empty}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
