import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import {
  fetchPullRequestStatuses,
  parsePullRequestStatuses,
} from "../../../src/services/gitForge/pullRequestStatus.ts";

const node = (number: number, contexts: ReadonlyArray<Record<string, string | null>>) => ({
  number,
  additions: 257,
  deletions: 112,
  changedFiles: 9,
  mergeable: "MERGEABLE",
  reviewDecision: "APPROVED",
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: contexts } } } }] },
});

const payload = (nodes: ReadonlyArray<{ readonly number: number } | null>) => ({
  data: {
    repository: Object.fromEntries(nodes.map((entry, index) => [`pr${index}`, entry])),
  },
});

describe("parsePullRequestStatuses", () => {
  it("counts check runs and status contexts by outcome and maps review and mergeability", () => {
    const statuses = parsePullRequestStatuses(
      payload([
        node(175, [
          { __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" },
          { __typename: "CheckRun", status: "COMPLETED", conclusion: "FAILURE" },
          { __typename: "CheckRun", status: "IN_PROGRESS", conclusion: null },
          { __typename: "CheckRun", status: "COMPLETED", conclusion: "SKIPPED" },
          { __typename: "StatusContext", state: "SUCCESS" },
          { __typename: "StatusContext", state: "PENDING" },
          { __typename: "StatusContext", state: "ERROR" },
        ]),
      ]),
    );

    expect(statuses?.get(175)).toEqual({
      kind: "known",
      checks: { passed: 2, failed: 2, pending: 2 },
      mergeable: "mergeable",
      review: "approved",
      additions: 257,
      deletions: 112,
      changedFiles: 9,
    });
  });

  it("treats a missing rollup, unknown mergeability, and no review decision as neutral", () => {
    const bare = {
      ...node(80, []),
      mergeable: "UNKNOWN",
      reviewDecision: null,
      commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
    };

    expect(parsePullRequestStatuses(payload([bare]))?.get(80)).toMatchObject({
      checks: { passed: 0, failed: 0, pending: 0 },
      mergeable: "unknown",
      review: "none",
    });
  });

  it("skips aliases GitHub resolved to null", () => {
    const statuses = parsePullRequestStatuses(payload([node(175, []), null]));

    expect([...(statuses?.keys() ?? [])]).toEqual([175]);
  });

  it("returns null when the repository is missing or the response has another shape", () => {
    expect(parsePullRequestStatuses({ data: { repository: null } })).toBeNull();
    expect(parsePullRequestStatuses({ errors: [{ message: "Bad credentials" }] })).toBeNull();
  });
});

describe("fetchPullRequestStatuses", () => {
  it("skips GitLab without calling the forge", async () => {
    const calls: Array<string> = [];
    const statuses = await Effect.runPromise(
      fetchPullRequestStatuses(
        {
          kind: "http",
          forge: "gitlab",
          host: "gitlab.com",
          token: "glpat-test",
          authSource: "token",
          fetch: async (url) => {
            calls.push(url);
            return Response.json({});
          },
        },
        "group",
        "project",
        [1],
      ),
    );

    expect(statuses.size).toBe(0);
    expect(calls).toEqual([]);
  });

  it("falls back to no statuses when GitHub rejects the query", async () => {
    const statuses = await Effect.runPromise(
      fetchPullRequestStatuses(
        {
          kind: "http",
          forge: "github",
          host: "github.com",
          token: "ghp_test",
          authSource: "token",
          fetch: async () => Response.json({ message: "Server Error" }, { status: 502 }),
        },
        "acme",
        "scuttle",
        [175, 176],
      ),
    );

    expect(statuses.size).toBe(0);
  });

  it("posts one GraphQL query that asks for each listed pull request by number", async () => {
    const sent: Array<{ url: string; body: string }> = [];
    const statuses = await Effect.runPromise(
      fetchPullRequestStatuses(
        {
          kind: "http",
          forge: "github",
          host: "github.com",
          token: "ghp_test",
          authSource: "token",
          fetch: async (url, init) => {
            sent.push({ url, body: String(init?.body) });
            return Response.json(payload([node(175, [])]));
          },
        },
        "acme",
        "scuttle",
        [175, 176],
      ),
    );

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("https://api.github.com/graphql");
    expect(sent[0]?.body).toContain('repository(owner: \\"acme\\", name: \\"scuttle\\")');
    expect(sent[0]?.body).toContain("pr175: pullRequest(number: 175)");
    expect(sent[0]?.body).toContain("pr176: pullRequest(number: 176)");
    expect(statuses.has(175)).toBe(true);
  });

  it("skips the forge call when there are no pull requests to look up", async () => {
    const calls: Array<string> = [];
    const statuses = await Effect.runPromise(
      fetchPullRequestStatuses(
        {
          kind: "http",
          forge: "github",
          host: "github.com",
          token: "ghp_test",
          authSource: "token",
          fetch: async (url) => {
            calls.push(url);
            return Response.json({});
          },
        },
        "acme",
        "scuttle",
        [],
      ),
    );

    expect(statuses.size).toBe(0);
    expect(calls).toEqual([]);
  });
});
