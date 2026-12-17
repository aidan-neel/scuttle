import type { CloudAgent, CloudThread, CloudTurn } from "@scuttle/contracts";
import { resolveBotAvatar } from "@scuttle/shared/botAvatar";
import type { ReactNode } from "react";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { useFleet } from "@/lib/fleet.tsx";
import { OfflineDock, useSyncedHistory } from "./OfflineDock.tsx";

type Subject = { kind: "thread"; thread: CloudThread } | { kind: "agent"; agent: CloudAgent };

export function OfflineConversation({ subject, hostName }: { subject: Subject; hostName: string }) {
  const { cloud } = useFleet();
  if (cloud?.loading) return <Loading />;
  if (!cloud?.userId)
    return <UnavailablePage message="Sign in to Scuttle Connect to view synced conversations." />;

  const record = subject.kind === "agent" ? subject.agent : subject.thread;
  return (
    <History
      key={JSON.stringify([cloud.userId, subject.kind, record.id])}
      record={record}
      hostName={hostName}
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

function History({ record, hostName }: { record: CloudAgent | CloudThread; hostName: string }) {
  const { state, detail, turns, label, retry } = useSyncedHistory(record);
  const agent = "primaryThreadId" in record ? record : undefined;
  const title = "name" in record ? record.name : record.title;
  const summary = detail?.thread.activeSummary;

  if (detail?.thread.deletedAt && !agent)
    return <UnavailablePage message="This conversation has been deleted." />;

  return (
    <>
      <header className="desktop-drag flex h-11 shrink-0 items-center gap-2 border-b border-edge pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-2">
        <ExpandSidebarButton />
        {agent && (
          <BotIdenticon
            avatar={resolveBotAvatar(agent.identiconStyle, agent.id)}
            size="sm"
            mood="waiting"
          />
        )}
        <h1 title={title} className="min-w-0 flex-1 truncate px-1 text-body font-medium text-fg">
          {title}
        </h1>
      </header>
      <div
        data-transcript-scroller=""
        className="scroll-fade-y flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-8 [scrollbar-gutter:stable_both-edges]"
      >
        <div
          data-reading-column=""
          className="relative mx-auto flex w-full max-w-composer flex-col gap-6 text-body leading-6 wrap-anywhere text-fg-secondary"
        >
          {agent && <AgentProfile agent={agent} />}
          {summary && summary !== agent?.lastSummary && (
            <details>
              <summary className="cursor-pointer text-label text-fg-muted">
                Conversation summary
              </summary>
              <MarkdownView content={summary} />
            </details>
          )}
          {detail ? (
            <Transcript turns={turns} hostName={hostName} />
          ) : state.kind === "failed" ? (
            <div role="alert">
              {state.error} <Button onClick={retry}>Retry</Button>
            </div>
          ) : (
            <Loading />
          )}
        </div>
      </div>
      {label && <OfflineDock record={record} hostName={hostName} syncedLabel={label} />}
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
    <details className="border-y border-edge">
      <summary className="cursor-pointer rounded-control py-3 font-medium text-fg focus-visible:shadow-focus">
        Agent profile
      </summary>
      <div className="flex flex-col gap-4 pb-5">
        <Field label="Purpose">{agent.purpose}</Field>
        {agent.lastSummary && <Field label="Last summary">{agent.lastSummary}</Field>}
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
  );
}

function Transcript({ turns, hostName }: { turns: readonly CloudTurn[]; hostName: string }) {
  if (!turns.length) return <p className="text-label text-fg-muted">No turns have synced yet.</p>;

  return (
    <>
      <ol aria-label="Synced conversation" className="flex flex-col gap-8">
        {turns
          .toSorted((a, b) => a.seq - b.seq)
          .map((turn) => (
            <li key={turn.turnId} className="flex min-w-0 flex-col gap-4">
              {turn.userMessage && (
                <p
                  data-user-bubble=""
                  className="max-w-[90%] self-end rounded-canvas bg-bubble px-3.5 py-2 text-[0.90625rem] leading-[1.5] whitespace-pre-wrap text-fg"
                >
                  <span className="sr-only">You said </span>
                  {turn.userMessage}
                </p>
              )}
              {turn.assistantMessage && <MarkdownView content={turn.assistantMessage} />}
              {turn.finalReport && turn.finalReport !== turn.assistantMessage && (
                <MarkdownView content={turn.finalReport} />
              )}
              {turn.errorMessage && <p className="text-danger">{turn.errorMessage}</p>}
            </li>
          ))}
      </ol>
      <p className="text-meta text-fg-muted">Diffs and tool output are on {hostName}.</p>
    </>
  );
}
