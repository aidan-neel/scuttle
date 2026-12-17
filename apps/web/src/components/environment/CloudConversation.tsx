import { resourceValue } from "@scuttle/client-runtime";
import type {
  CloudAgent,
  CloudThread,
  CloudThreadDetailResponse,
  CloudTurn,
} from "@scuttle/contracts";
import { useState, type ReactNode } from "react";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { useFleet } from "@/lib/fleet.tsx";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
import { CloudSwapDialog } from "./CloudSwapDialog.tsx";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";
import { useCloudHost } from "./FleetRows.tsx";

type Subject = { readonly agentId: string } | { readonly threadId: string };

export function CloudConversation(subject: Subject) {
  const { cloud } = useFleet();
  if (cloud?.loading) return <Loading />;
  if (!cloud?.userId)
    return <UnavailablePage message="Sign in to Scuttle Connect to view synced conversations." />;

  const agent =
    "agentId" in subject ? cloud.cloudAgents.find((a) => a.id === subject.agentId) : undefined;
  const threadId = "threadId" in subject ? subject.threadId : agent?.primaryThreadId;
  if (!threadId)
    return (
      <UnavailablePage message="This agent is unavailable. Check your connection and try again." />
    );

  return (
    <SyncedHistory
      key={JSON.stringify([cloud.userId, threadId])}
      agent={agent}
      threadId={threadId}
      getDetail={cloud.getCloudThreadDetail}
    />
  );
}

function Loading() {
  return (
    <p role="status" className="m-auto p-4 text-label text-fg-muted">
      Loading synced conversation…
    </p>
  );
}

function SyncedHistory({
  agent,
  threadId,
  getDetail,
}: {
  agent: CloudAgent | undefined;
  threadId: string;
  getDetail: (id: string) => Promise<CloudThreadDetailResponse>;
}) {
  const [cache] = useState(() =>
    createResourceCache({
      fetch: getDetail,
      describeError: () => "Couldn’t load the synced history. Check your connection and try again.",
    }),
  );
  const state = useResource(cache, threadId);
  const detail = resourceValue(state);
  const { cloud } = useFleet();
  const thread = detail?.thread ?? cloud?.cloudThreads.find((t) => t.id === threadId);
  const record = agent ?? thread;
  const retry = state.kind === "failed" && (
    <div
      role="alert"
      className="m-auto flex flex-wrap items-center gap-2 p-4 text-label text-fg-muted"
    >
      {state.error}
      <Button onClick={() => cache.refresh(threadId)}>Retry</Button>
    </div>
  );
  if (thread?.deletedAt && !agent)
    return <UnavailablePage message="This conversation has been deleted." />;
  if (!record) return retry || <Loading />;

  return (
    <ReadOnlyPage record={record}>
      {agent && <AgentProfile agent={agent} />}
      {!thread?.deletedAt &&
        thread?.activeSummary &&
        thread.activeSummary !== agent?.lastSummary && (
          <Field label="Conversation summary">{thread.activeSummary}</Field>
        )}
      {detail ? (
        <Transcript turns={detail.thread.deletedAt ? [] : detail.turns} />
      ) : (
        retry || <Loading />
      )}
    </ReadOnlyPage>
  );
}

function ReadOnlyPage({
  record,
  children,
}: {
  record: CloudAgent | CloudThread;
  children: ReactNode;
}) {
  const { name, online } = useCloudHost(record);
  const [open, setOpen] = useState(false);
  const title = "name" in record ? record.name : record.title;

  return (
    <>
      <header className="desktop-drag flex h-11 shrink-0 items-center gap-2 border-b border-edge pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-2">
        <ExpandSidebarButton />
        <h1 title={title} className="min-w-0 flex-1 truncate px-1 text-body font-medium text-fg">
          {title}
        </h1>
        <Button className="desktop-no-drag" variant="secondary" onClick={() => setOpen(true)}>
          Swap environment…
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6 text-body leading-6 wrap-anywhere text-fg-secondary sm:px-8">
          <p className="flex items-center gap-2 text-label text-fg-muted">
            <EnvironmentStatusDot status={online ? "online" : "offline"} />
            <span>
              {online ? name : `${name} is offline`} · Read-only copy from Scuttle Connect
            </span>
          </p>
          {children}
        </div>
      </div>
      <CloudSwapDialog record={record} open={open} onOpenChange={setOpen} />
    </>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1 text-label font-medium text-fg-muted">{label}</h2>
      <div className="whitespace-pre-wrap">{children || "None"}</div>
    </section>
  );
}

function AgentProfile({ agent }: { agent: CloudAgent }) {
  const memories = agent.memories.filter((memory) => !memory.deletedAt);
  const issues = agent.issues.filter((issue) => !issue.deletedAt);

  return (
    <>
      <Field label="Purpose">{agent.purpose}</Field>
      {agent.lastSummary && <Field label="Last summary">{agent.lastSummary}</Field>}
      <details className="border-y border-edge">
        <summary className="cursor-pointer rounded-control py-3 font-medium text-fg focus-visible:shadow-focus">
          Agent profile
        </summary>
        <div className="flex flex-col gap-4 pb-5">
          <Field label="Instructions">{agent.instructionsMd}</Field>
          <Field label="Global context">
            {agent.useGlobalContext !== false ? "Enabled" : "Disabled"}
          </Field>
          <Field label="Memories">
            {memories.length > 0 && (
              <ul className="space-y-2">
                {memories.map((memory) => (
                  <li key={memory.id}>{memory.content}</li>
                ))}
              </ul>
            )}
          </Field>
          <Field label="Scratchpad">{agent.scratchpad?.content}</Field>
          <Field label="Issues">
            {issues.length > 0 && (
              <ul className="space-y-2">
                {issues.map((issue) => (
                  <li key={issue.id}>
                    <p className="font-medium text-fg">
                      {issue.key} · {issue.title} · {issue.state}
                    </p>
                    {issue.description}
                  </li>
                ))}
              </ul>
            )}
          </Field>
        </div>
      </details>
    </>
  );
}

function Transcript({ turns }: { turns: readonly CloudTurn[] }) {
  if (!turns.length) return <p className="text-label text-fg-muted">No turns have synced yet.</p>;

  return (
    <ol aria-label="Synced conversation" className="flex flex-col gap-8">
      {turns
        .toSorted((a, b) => a.seq - b.seq)
        .map((turn) => (
          <li key={turn.turnId} className="flex flex-col gap-4 whitespace-pre-wrap">
            {turn.userMessage && (
              <p className="max-w-[90%] self-end rounded-canvas bg-fg/5 px-4 py-2 text-fg">
                <span className="sr-only">You said </span>
                {turn.userMessage}
              </p>
            )}
            {turn.assistantMessage && (
              <p>
                <span className="sr-only">Assistant said </span>
                {turn.assistantMessage}
              </p>
            )}
            {turn.finalReport && turn.finalReport !== turn.assistantMessage && (
              <Field label="Final report">{turn.finalReport}</Field>
            )}
            {turn.errorMessage && <p className="text-danger">{turn.errorMessage}</p>}
          </li>
        ))}
    </ol>
  );
}
