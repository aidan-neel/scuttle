import { StatusRing } from "@/components/ui/StatusRing.tsx";
import { LANE_RING, WORK_LANES, type WorkCard, type WorkLane } from "./workBoardModel.ts";
import { WorkCardView } from "./WorkCardView.tsx";

export function WorkBoard({
  lanes,
  onOpen,
}: {
  readonly lanes: Readonly<Record<WorkLane, ReadonlyArray<WorkCard>>>;
  readonly onOpen: (card: WorkCard) => void;
}) {
  const projects = new Set(
    Object.values(lanes).flatMap((cards) => cards.map((card) => card.projectName)),
  );

  return (
    <div className="scrollbar-thin flex min-h-0 flex-1 gap-1 overflow-x-auto px-2">
      {WORK_LANES.map(({ id, label }) => (
        <section
          key={id}
          aria-label={label}
          data-work-lane={id}
          className="flex h-full max-w-[24rem] min-w-[15.5rem] flex-1 flex-col px-1"
        >
          <h2 className="flex h-9 shrink-0 items-center gap-2 px-2 text-label font-medium text-fg-secondary">
            <StatusRing status={LANE_RING[id]} label="" />
            {label}
            {id === "blocked" && lanes.blocked.length > 0 && (
              <span
                data-blocked-count=""
                className="grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-full bg-attention/14 px-1.5 text-meta leading-none text-attention tabular-nums"
              >
                {lanes.blocked.length}
              </span>
            )}
          </h2>
          <div className="scrollbar-none flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pb-4">
            {lanes[id].map((card) => (
              <WorkCardView
                key={card.id}
                card={card}
                showProject={projects.size > 1}
                onOpen={onOpen}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
