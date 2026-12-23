import type { ThreadLive } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { WorkerFace } from "@/components/agents/WorkerFace.tsx";
import type { WorkerLook } from "@/components/agents/workerLook.ts";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { SegmentedControl, type SegmentOption } from "@/components/ui/SegmentedControl.tsx";
import { isOpenAsk, type LiveTapeEntry } from "@/lib/liveStore.ts";
import { plainPhrase } from "@/lib/livePresence.ts";
import { fadeSwap, spring } from "@/lib/motion.ts";

export type TapeFilter = "all" | "needs-me" | "workers";

export interface TapeActor {
  readonly name: string;
  readonly look: WorkerLook;
  readonly isLead: boolean;
}

const FILTERS: ReadonlyArray<SegmentOption<TapeFilter>> = [
  { value: "all", label: "All" },
  { value: "needs-me", label: "Needs me" },
  { value: "workers", label: "Workers" },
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
  const hasActivity = filterTape(tape, actors, byThread, "all").length > 0;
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
      <h3 id="crew-tape-heading" className="px-4 pb-2 text-label font-medium text-fg-muted">
        Activity
      </h3>
      <AnimatePresence initial={false}>
        {hasActivity && (
          <HeightReveal key="filter" className="shrink-0">
            <SegmentedControl
              label="Filter activity"
              value={filter}
              options={FILTERS}
              onValueChange={setFilter}
              className="mx-4 mb-2"
            />
          </HeightReveal>
        )}
      </AnimatePresence>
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
                  <WorkerFace look={actor.look} size="sm" />
                  <p className="min-w-0 flex-1 truncate text-label text-fg-muted">
                    <span className="text-fg">{actor.name}</span>{" "}
                    <span className={isOpenAsk(entry, byThread) ? "text-attention" : undefined}>
                      {lowerFirst(plainPhrase(entry.phrase))}
                    </span>
                  </p>
                  <time
                    dateTime={new Date(entry.at).toISOString()}
                    className="shrink-0 text-meta text-fg-muted tabular-nums"
                  >
                    {CLOCK.format(entry.at)}
                  </time>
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
