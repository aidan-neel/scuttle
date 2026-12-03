import type { Database } from "bun:sqlite";
import type { AcceptGithubVersionInput, AgentIssue, GithubIssueField } from "@scuttle/contracts";
import type { AgentId, AgentIssueId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { readIssueById, updateIssueRow } from "../agent/agentWorkStore.ts";
import { GithubSyncError } from "./errors.ts";
import { readLinkByIssueId, saveLink } from "./linkStore.ts";

export const makeAgentIssueGithubOps =
  (deps: {
    readonly db: Database;
    readonly publish: (issue: AgentIssue) => void;
    readonly now: () => number;
  }) =>
  (agentId: AgentId, issueId: AgentIssueId, input: AcceptGithubVersionInput) =>
    Effect.suspend(() => {
      const { db } = deps;
      const issue = readIssueById(db, agentId, issueId);
      const link = issue === null ? null : readLinkByIssueId(db, issueId);
      const remote = issue?.github?.remote;
      if (issue === null || link === null) {
        return Effect.fail(notFound(`Issue "${issueId}" is not linked to a GitHub issue.`));
      }
      const wanted: ReadonlyArray<GithubIssueField> = input.fields ?? [
        "title",
        "description",
        "labels",
      ];
      const take = (field: GithubIssueField) => remote !== undefined && wanted.includes(field);
      const updated: AgentIssue = {
        ...issue,
        ...(take("title") && remote?.title !== undefined ? { title: remote.title } : {}),
        ...(take("description") && remote?.description !== undefined
          ? { description: remote.description }
          : {}),
        ...(take("labels") && remote?.labels !== undefined ? { labels: [...remote.labels] } : {}),
        updatedAt: new Date(deps.now()).toISOString(),
      };
      db.transaction(() => {
        updateIssueRow(db, updated);
        saveLink(db, {
          ...link,
          baseTitle:
            take("title") && remote?.title !== undefined ? link.remoteTitle : link.baseTitle,
          baseBody:
            take("description") && remote?.description !== undefined
              ? link.remoteBody
              : link.baseBody,
          baseLabels:
            take("labels") && remote?.labels !== undefined ? link.remoteLabels : link.baseLabels,
        });
      })();
      const fresh = readIssueById(db, agentId, issueId) ?? updated;
      deps.publish(fresh);
      return Effect.succeed(fresh);
    });

const notFound = (detail: string) => new GithubSyncError({ reason: "not-found", detail });
