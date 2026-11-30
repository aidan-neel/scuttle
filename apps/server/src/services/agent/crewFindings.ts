import type { Database } from "bun:sqlite";
import type { ProviderKind, Thread } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { checkAntigravityOrchestrationPolicy } from "../../providers/antigravityPolicy.ts";
import { targetProviderKind } from "../antigravityOrchestration.ts";
import { readThreadById } from "../threadStore.ts";
import { crewMemberLabel, crewRoot } from "./agentCrew.ts";
import { type CrewFinding, listFindings, saveFinding } from "./crewFindingStore.ts";
import { AgentServiceError } from "./errors.ts";
import { type ContextItem, hashContext } from "./turnContextItems.ts";

export const MAX_FINDING_CHARS = 400;
export const LISTED_FINDINGS = 20;
const INJECTED_FINDINGS = 8;
const INJECTED_AGE_MS = 24 * 60 * 60 * 1000;

export interface CrewFindingView {
  readonly from: string;
  readonly text: string;
  readonly sharedAt: string;
}

interface Reader {
  readonly threadId: ThreadId;
  readonly providerKind: ProviderKind;
}

// A finding can shape what its readers do, so the rule for messaging an Antigravity worker holds
// here too. The crew's root reads them all, as it reads all of its workers' results.
const listReadable = (db: Database, reader: Reader): ReadonlyArray<CrewFinding> => {
  const root = crewRoot(db, reader.threadId);
  return listFindings(db, root).filter(
    (finding) =>
      root === reader.threadId ||
      finding.authorThreadId === reader.threadId ||
      checkAntigravityOrchestrationPolicy({
        callerProviderKind: finding.authorKind,
        targetProviderKind: reader.providerKind,
        actionLabel: "a crew finding",
      }) === null,
  );
};

// Keeps a finding from closing the block it is shown in.
const inertTags = (text: string): string => text.replace(/<(?=\/?scuttle_)/gi, "&lt;");

/** What the rest of the crew shared lately, oldest first. */
export const recentFindingItems = (
  db: Database,
  thread: Pick<Thread, "id" | "modelSelection">,
): ReadonlyArray<ContextItem> => {
  const since = new Date(Date.now() - INJECTED_AGE_MS).toISOString();
  return listReadable(db, {
    threadId: thread.id,
    providerKind: targetProviderKind(db, thread.modelSelection),
  })
    .filter((finding) => finding.authorThreadId !== thread.id && finding.createdAt >= since)
    .slice(0, INJECTED_FINDINGS)
    .reverse()
    .map((finding) => ({
      key: `finding:${hashContext(finding.content)}`,
      text: inertTags(`- ${crewMemberLabel(db, finding.authorThreadId)}: ${finding.content}`),
    }));
};

export const makeCrewFindingOps = (db: Database) => {
  const crewFindings = Effect.fn("AgentService.crewFindings")(function* (
    callerThreadId: ThreadId,
    share: string,
    callerProviderKind?: ProviderKind,
  ) {
    const thread = readThreadById(db, callerThreadId);
    if (!thread)
      return yield* new AgentServiceError({
        reason: "not-found",
        detail: `Thread "${callerThreadId}" was not found.`,
      });
    const content = share.trim().replace(/\s+/g, " ");
    if (content.length > MAX_FINDING_CHARS)
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: `A finding holds at most ${MAX_FINDING_CHARS} characters, and this one has ${content.length}. Share the conclusion and name the file or commit with the detail.`,
      });
    if (content.length > 0)
      saveFinding(db, {
        crewThreadId: crewRoot(db, callerThreadId),
        authorThreadId: callerThreadId,
        authorKind: callerProviderKind ?? null,
        content,
        createdAt: new Date().toISOString(),
      });
    const readable = listReadable(db, {
      threadId: callerThreadId,
      // A thread row can already hold a pending switch away from the Antigravity session running now.
      providerKind:
        callerProviderKind === "antigravity"
          ? callerProviderKind
          : targetProviderKind(db, thread.modelSelection),
    });
    return readable.slice(0, LISTED_FINDINGS).map((finding): CrewFindingView => ({
      from:
        finding.authorThreadId === callerThreadId
          ? "you"
          : crewMemberLabel(db, finding.authorThreadId),
      text: finding.content,
      sharedAt: finding.createdAt,
    }));
  });

  return { crewFindings };
};
