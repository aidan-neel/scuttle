import type { PullRequestReview, PullRequestStatus } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type ForgeTransport,
  forgeCall,
  listOpenPullRequests,
  UNKNOWN_STATUS,
} from "./pullRequests.ts";

const STATUS_FIELDS = `number additions deletions changedFiles mergeable reviewDecision
    commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
      __typename
      ... on CheckRun { status conclusion }
      ... on StatusContext { state }
    } } } } } }`;

const statusQuery = (owner: string, repo: string, numbers: ReadonlyArray<number>): string => {
  const fields = numbers.map(
    (number) => `pr${number}: pullRequest(number: ${number}) { ${STATUS_FIELDS} }`,
  );

  return `query {
  repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {
    ${fields.join("\n    ")}
  }
}`;
};

const CheckContext = Schema.Struct({
  __typename: Schema.String,
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
  conclusion: Schema.optionalKey(Schema.NullOr(Schema.String)),
  state: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const Rollup = Schema.NullOr(
  Schema.Struct({ contexts: Schema.Struct({ nodes: Schema.Array(CheckContext) }) }),
);

const PullNode = Schema.Struct({
  number: Schema.Number,
  additions: Schema.Number,
  deletions: Schema.Number,
  changedFiles: Schema.Number,
  mergeable: Schema.String,
  reviewDecision: Schema.NullOr(Schema.String),
  commits: Schema.Struct({
    nodes: Schema.Array(Schema.Struct({ commit: Schema.Struct({ statusCheckRollup: Rollup }) })),
  }),
});

const StatusResponse = Schema.Struct({
  data: Schema.Struct({
    repository: Schema.NullOr(Schema.Record(Schema.String, Schema.NullOr(PullNode))),
  }),
});

const decodeStatusResponse = Schema.decodeUnknownOption(StatusResponse);

type CheckOutcome = "passed" | "failed" | "pending" | "ignored";

const FAILED_CONCLUSIONS = new Set([
  "FAILURE",
  "TIMED_OUT",
  "CANCELLED",
  "ACTION_REQUIRED",
  "STARTUP_FAILURE",
]);

export const checkOutcome = (context: typeof CheckContext.Type): CheckOutcome => {
  if (context.__typename === "StatusContext") {
    if (context.state === "SUCCESS") return "passed";
    if (context.state === "FAILURE" || context.state === "ERROR") return "failed";
    return "pending";
  }
  if (context.status !== "COMPLETED") return "pending";
  if (context.conclusion === "SUCCESS") return "passed";
  if (FAILED_CONCLUSIONS.has(context.conclusion ?? "")) return "failed";
  return "ignored";
};

const REVIEW: Record<string, PullRequestReview> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes-requested",
  REVIEW_REQUIRED: "review-required",
};

const MERGEABLE: Record<string, "mergeable" | "conflicting"> = {
  MERGEABLE: "mergeable",
  CONFLICTING: "conflicting",
};

export const toPullRequestStatus = (node: typeof PullNode.Type): PullRequestStatus => {
  const checks = { passed: 0, failed: 0, pending: 0 };
  const contexts = node.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
  for (const context of contexts) {
    const outcome = checkOutcome(context);
    if (outcome !== "ignored") checks[outcome] += 1;
  }

  return {
    kind: "known",
    checks,
    mergeable: MERGEABLE[node.mergeable] ?? "unknown",
    review: REVIEW[node.reviewDecision ?? ""] ?? "none",
    additions: node.additions,
    deletions: node.deletions,
    changedFiles: node.changedFiles,
  };
};

export const parsePullRequestStatuses = (
  payload: unknown,
): ReadonlyMap<number, PullRequestStatus> | null => {
  const decoded = decodeStatusResponse(payload);
  if (decoded._tag === "None" || decoded.value.data.repository === null) return null;

  const nodes = Object.values(decoded.value.data.repository).filter((node) => node !== null);

  return new Map(nodes.map((node) => [node.number, toPullRequestStatus(node)]));
};

export const fetchPullRequestStatuses = (
  transport: ForgeTransport,
  owner: string,
  repo: string,
  numbers: ReadonlyArray<number>,
): Effect.Effect<ReadonlyMap<number, PullRequestStatus>> => {
  if (transport.forge !== "github" || numbers.length === 0) return Effect.succeed(new Map());

  const query = statusQuery(owner, repo, numbers);
  return forgeCall(transport, "POST", "graphql", { query }).pipe(
    Effect.map((payload) => parsePullRequestStatuses(payload) ?? new Map()),
    Effect.catch(() => Effect.succeed(new Map())),
  );
};

export const listOpenPullRequestsWithStatus = (
  transport: ForgeTransport,
  owner: string,
  repo: string,
) =>
  Effect.gen(function* () {
    const pulls = yield* listOpenPullRequests(transport, owner, repo);
    const numbers = pulls.map((pull) => pull.number);
    const statuses = yield* fetchPullRequestStatuses(transport, owner, repo, numbers);

    return pulls.map((pull) => ({ ...pull, status: statuses.get(pull.number) ?? UNKNOWN_STATUS }));
  });
