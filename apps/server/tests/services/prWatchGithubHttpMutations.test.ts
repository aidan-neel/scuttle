import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import {
  API,
  graphqlRoute,
  HEAD,
  json,
  PR_URL,
  type Route,
  type SeenRequest,
  snapshotRoutes,
  TOKEN,
  withGithubHttp,
} from "../support/githubPrHttpHarness.ts";

const ok = () => json({ data: {} });

const pullRoute: Route = {
  method: "GET",
  match: /\/repos\/acme\/widgets\/pulls\/42$/,
  reply: () => json({ node_id: "PR_node42", body: "" }),
};

const routes = (...extra: ReadonlyArray<Route>): ReadonlyArray<Route> => [
  ...extra,
  ...snapshotRoutes(),
  pullRoute,
];

const writes = (requests: ReadonlyArray<SeenRequest>) =>
  requests
    .filter((r) => r.method !== "GET")
    .filter((r) => !JSON.stringify(r.body).includes("statusCheckRollup"))
    .map((r) => ({ method: r.method, url: r.url, body: r.body }));

const variablesOf = (request: { readonly body: unknown } | undefined) =>
  typeof request?.body === "object" && request.body !== null && "variables" in request.body
    ? request.body.variables
    : undefined;

describe("PR merge over GitHub HTTP without gh", () => {
  it("merges with the expected head commit", async () => {
    const merge: Route = {
      method: "PUT",
      match: /\/pulls\/42\/merge$/,
      reply: () => json({ merged: true, sha: "merged-sha" }),
    };
    await withGithubHttp({ routes: routes(merge) }, async ({ svc, run, requests, cliCalls }) => {
      const result = await run(svc.mergePr({ url: PR_URL, expectedHeadSha: HEAD }));

      expect(result).toMatchObject({ state: "merged", method: "squash", headSha: HEAD });
      expect(writes(requests)).toEqual([
        {
          method: "PUT",
          url: `${API}/pulls/42/merge`,
          body: { merge_method: "squash", sha: HEAD },
        },
      ]);
      expect(cliCalls.filter((argv) => argv[0] === "gh")).toEqual([]);
    });
  });

  it("refuses to merge when the head moved, before sending any write", async () => {
    await withGithubHttp({ routes: routes() }, async ({ svc, run, requests }) => {
      const error = await run(
        Effect.flip(svc.mergePr({ url: PR_URL, expectedHeadSha: "fffffff1234" })),
      );

      expect(error.reason).toBe("conflict");
      expect(writes(requests)).toEqual([]);
    });
  });

  it("reports a head mismatch from GitHub as a conflict without leaking the token", async () => {
    const merge: Route = {
      method: "PUT",
      match: /\/pulls\/42\/merge$/,
      reply: () => json({ message: `Head branch was modified (${TOKEN})` }, 409),
    };
    await withGithubHttp({ routes: routes(merge) }, async ({ svc, run }) => {
      const error = await run(Effect.flip(svc.mergePr({ url: PR_URL, expectedHeadSha: HEAD })));

      expect(error.reason).toBe("conflict");
      expect(error.detail).toContain("Head branch was modified");
      expect(error.detail).not.toContain(TOKEN);
    });
  });

  it("turns on auto-merge through GraphQL with the expected head", async () => {
    const auto = graphqlRoute("enablePullRequestAutoMerge", ok);
    await withGithubHttp({ routes: routes(auto) }, async ({ svc, run, requests }) => {
      const result = await run(
        svc.mergePr({ url: PR_URL, expectedHeadSha: HEAD, method: "rebase", auto: true }),
      );

      expect(result.state).toBe("auto-merge");
      const sent = requests.find((r) => JSON.stringify(r.body).includes("AutoMerge"));
      expect(variablesOf(sent)).toEqual({ id: "PR_node42", method: "REBASE", head: HEAD });
    });
  });
});

describe("PR edits, replies, and reviews over GitHub HTTP", () => {
  it("edits the title and body and converts the PR to draft", async () => {
    const patch: Route = { method: "PATCH", match: /\/pulls\/42$/, reply: () => json({}) };
    const draft = graphqlRoute("convertPullRequestToDraft", ok);
    await withGithubHttp({ routes: routes(patch, draft) }, async ({ svc, run, requests }) => {
      await run(svc.updatePr({ url: PR_URL, title: "New title", body: "New body", ready: false }));

      const sent = writes(requests);
      expect(sent[0]).toEqual({
        method: "PATCH",
        url: `${API}/pulls/42`,
        body: { title: "New title", body: "New body" },
      });
      expect(variablesOf(requests.find((r) => JSON.stringify(r.body).includes("Draft")))).toEqual({
        id: "PR_node42",
      });
    });
  });

  it("comments on the PR when no review thread is given", async () => {
    const comment: Route = {
      method: "POST",
      match: /\/issues\/42\/comments$/,
      reply: () => json({ id: 1 }, 201),
    };
    await withGithubHttp({ routes: routes(comment) }, async ({ svc, run, requests }) => {
      const result = await run(svc.respondPr({ url: PR_URL, body: "Fixed in the last push." }));

      expect(result).toMatchObject({ replied: true, resolved: null });
      expect(writes(requests)).toEqual([
        {
          method: "POST",
          url: `${API}/issues/42/comments`,
          body: { body: "Fixed in the last push." },
        },
      ]);
    });
  });

  it("replies to and resolves a review thread through GraphQL", async () => {
    const reply = graphqlRoute("addPullRequestReviewThreadReply", ok);
    const resolve = graphqlRoute("resolveReviewThread", ok);
    await withGithubHttp({ routes: routes(reply, resolve) }, async ({ svc, run, requests }) => {
      const result = await run(
        svc.respondPr({ url: PR_URL, reviewThreadId: "PRRT_1", body: "Done.", resolved: true }),
      );

      expect(result).toMatchObject({ replied: true, resolved: true });
      expect(writes(requests).map((r) => variablesOf(r))).toEqual([
        { threadId: "PRRT_1", body: "Done." },
        { threadId: "PRRT_1" },
      ]);
    });
  });

  it("submits an approving review with line comments at the checked head", async () => {
    const review: Route = {
      method: "POST",
      match: /\/pulls\/42\/reviews$/,
      reply: () => json({ id: 9 }),
    };
    await withGithubHttp({ routes: routes(review) }, async ({ svc, run, requests, cliCalls }) => {
      await run(
        svc.reviewPr({
          url: PR_URL,
          event: "APPROVE",
          expectedHeadSha: HEAD,
          body: "Ship it.",
          comments: [{ path: "src/a.ts", line: 9, startLine: 7, side: "old", body: "Nit." }],
        }),
      );

      expect(writes(requests)).toEqual([
        {
          method: "POST",
          url: `${API}/pulls/42/reviews`,
          body: {
            event: "APPROVE",
            commit_id: HEAD,
            body: "Ship it.",
            comments: [{ path: "src/a.ts", line: 9, side: "LEFT", start_line: 7, body: "Nit." }],
          },
        },
      ]);
      expect(cliCalls.filter((argv) => argv[0] === "gh")).toEqual([]);
    });
  });
});
