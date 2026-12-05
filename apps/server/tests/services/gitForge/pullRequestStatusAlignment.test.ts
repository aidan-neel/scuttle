import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { listOpenPullRequestsWithStatus } from "../../../src/services/gitForge/pullRequestStatus.ts";

const OPEN_PULLS = Array.from({ length: 40 }, (_, index) => {
  const number = 9001 + index;
  return { number, createdRank: index, updatedRank: (index * 7) % 40 };
});

const FAILING = new Set([9015, 9035, 9040]);

const restPull = (number: number) => ({
  number,
  title: `PR ${number}`,
  html_url: `https://github.com/acme/router/pull/${number}`,
  state: "open",
  draft: false,
  merged_at: null,
  user: { login: "dev" },
  head: { ref: `feature/${number}` },
  base: { ref: "main" },
  updated_at: "2026-12-01T00:00:00Z",
});

const statusNode = (number: number) => ({
  number,
  additions: 1,
  deletions: 1,
  changedFiles: 1,
  mergeable: "MERGEABLE",
  reviewDecision: null,
  commits: {
    nodes: [
      {
        commit: {
          statusCheckRollup: {
            contexts: {
              nodes: [
                {
                  __typename: "CheckRun",
                  status: "COMPLETED",
                  conclusion: FAILING.has(number) ? "FAILURE" : "SUCCESS",
                },
              ],
            },
          },
        },
      },
    ],
  },
});

const graphqlResponse = (query: string) => {
  const requested = [...query.matchAll(/(\w+): pullRequest\(number: (\d+)\)/g)];
  if (requested.length > 0) {
    const repository = Object.fromEntries(
      requested.map(([, alias, number]) => [alias, statusNode(Number(number))]),
    );
    return { data: { repository } };
  }
  const recentlyUpdated = OPEN_PULLS.toSorted((a, b) => a.updatedRank - b.updatedRank)
    .slice(0, 30)
    .map((pull) => statusNode(pull.number));
  return { data: { repository: { pullRequests: { nodes: recentlyUpdated } } } };
};

const githubForge = () => {
  const requests: Array<string> = [];
  const fetch = async (url: string, init?: RequestInit) => {
    requests.push(url);
    if (url.endsWith("/graphql")) {
      const body = JSON.parse(String(init?.body)) as { query: string };
      return Response.json(graphqlResponse(body.query));
    }
    const newestCreated = OPEN_PULLS.toSorted((a, b) => b.createdRank - a.createdRank)
      .slice(0, 30)
      .map((pull) => restPull(pull.number));
    return Response.json(newestCreated);
  };

  return {
    requests,
    transport: {
      kind: "http" as const,
      forge: "github" as const,
      host: "github.com",
      token: "ghp_test",
      authSource: "token" as const,
      fetch,
    },
  };
};

describe("listOpenPullRequestsWithStatus", () => {
  it("gives every listed PR its own status when created and updated order differ past 30 open PRs", async () => {
    const forge = githubForge();
    const pulls = await Effect.runPromise(
      listOpenPullRequestsWithStatus(forge.transport, "acme", "router"),
    );

    expect(pulls).toHaveLength(30);
    expect(
      pulls.filter((pull) => pull.status.kind === "unknown").map((pull) => pull.number),
    ).toEqual([]);
    for (const number of FAILING) {
      expect(pulls.find((pull) => pull.number === number)?.status).toMatchObject({
        kind: "known",
        checks: { passed: 0, failed: 1, pending: 0 },
      });
    }
  });

  it("keeps the list with unknown statuses when the GraphQL call fails", async () => {
    const forge = githubForge();
    const transport = {
      ...forge.transport,
      fetch: async (url: string, init?: RequestInit) =>
        url.endsWith("/graphql")
          ? Response.json({ message: "Server Error" }, { status: 502 })
          : forge.transport.fetch(url, init),
    };
    const pulls = await Effect.runPromise(
      listOpenPullRequestsWithStatus(transport, "acme", "router"),
    );

    expect(pulls).toHaveLength(30);
    expect(pulls.every((pull) => pull.status.kind === "unknown")).toBe(true);
  });
});
