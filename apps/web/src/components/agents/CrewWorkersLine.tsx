import { AvatarStack } from "@/components/thread/crew/AvatarStack.tsx";
import { LiveElapsed } from "@/components/thread/crew/PresenceLine.tsx";
import type { CrewMember } from "@/components/thread/crew/useCrew.ts";
import { SubagentInlineLink } from "@/components/thread/SubagentInlineLink.tsx";
import { useWorkerFocus } from "@/components/thread/WaitingLine.tsx";
import { isMemberActive } from "@/lib/livePresence.ts";
import { InlineSwap } from "./InlineMotion.tsx";

const SEPARATOR = <span className="shrink-0 text-fg-faint">{" · "}</span>;

const workerCount = (count: number) => (count === 1 ? "1 worker" : `${count} workers`);

function WorkerName({ member }: { readonly member: CrewMember }) {
  return (
    <span
      data-waiting-worker={member.childThreadId}
      className="grid min-w-0 grid-cols-[minmax(0,max-content)]"
    >
      <SubagentInlineLink
        threadId={member.childThreadId}
        glyph="none"
        label={<span className="block truncate">{member.name}</span>}
      />
    </span>
  );
}

/**
 * "2 workers working · Ada needs you · 2m 14s": the crew's one summary and its one clock. Any
 * change swaps the whole summary with one crossfade and one width spring, so the clock after it
 * moves on a single curve however many parts changed. The summary leaves room for a clock as
 * wide as "59m 59s".
 */
export function CrewWorkersLine({
  members,
  asking,
  returnFocusId,
}: {
  readonly members: ReadonlyArray<CrewMember>;
  readonly asking: ReadonlyArray<CrewMember>;
  readonly returnFocusId: string;
}) {
  const active = members.filter(isMemberActive);
  const working = active.filter((member) => member.ask === undefined);
  const soleWorker = working.length === 1 ? working[0] : undefined;
  const soleAsker = asking.length === 1 ? asking[0] : undefined;
  const who = soleWorker?.delegationId ?? workerCount(working.length);
  const needs = soleAsker?.delegationId ?? `${asking.length} need you`;
  const summary = `${working.length > 0 ? who : ""}|${asking.length > 0 ? needs : ""}`;
  const workerFocus = useWorkerFocus<HTMLSpanElement>(summary, returnFocusId);
  const since = active.map((member) => member.createdAt).toSorted()[0];
  if (since === undefined) return null;

  return (
    <p
      data-crew-workers=""
      className="flex h-7 min-w-0 items-center gap-2 text-label text-fg-muted"
    >
      <AvatarStack faces={active.map((member) => ({ ...member, id: member.delegationId }))} />
      <span {...workerFocus} className="@container flex min-w-0 flex-1 items-center whitespace-pre">
        <InlineSwap text={summary}>
          <span className="flex w-max max-w-[calc(100cqw-7.5ch)] items-center">
            {working.length > 0 && (
              <>
                {soleWorker === undefined ? (
                  <span className="shrink-0 font-medium text-fg-secondary">{who}</span>
                ) : (
                  <WorkerName member={soleWorker} />
                )}
                <span className="shrink-0">{" working"}</span>
                {SEPARATOR}
              </>
            )}
            {asking.length > 0 && (
              <>
                {soleAsker === undefined ? (
                  <span className="shrink-0 text-warning">{needs}</span>
                ) : (
                  <>
                    <WorkerName member={soleAsker} />
                    <span className="shrink-0 text-warning">{" needs you"}</span>
                  </>
                )}
                {SEPARATOR}
              </>
            )}
          </span>
        </InlineSwap>
        <span data-crew-clock="" className="shrink-0">
          <LiveElapsed since={since} className="text-fg-faint" />
        </span>
      </span>
    </p>
  );
}
