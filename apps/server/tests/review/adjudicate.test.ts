import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  type FindingVote,
  MAX_RANKED_FINDINGS,
  type ProofBundle,
  type ReviewFinding,
  type ReviewProof,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, ReviewFindingId, ReviewId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import {
  adjudicate,
  agreementOf,
  isOverruled,
  reviewVerdict,
  withVotes,
} from "../../src/services/review/reviewAdjudicate.ts";
import { makeDismissalStore } from "../../src/services/review/reviewDismissals.ts";

const reviewId = ReviewId.make("review");
let made = 0;

const finding = (
  rest: Partial<ReviewFinding> = {},
  votes: ReadonlyArray<FindingVote> = [],
): ReviewFinding => {
  made += 1;
  return withVotes(
    {
      id: ReviewFindingId.make(`finding-${made}`),
      reviewId,
      severity: "medium",
      category: "bug",
      title: `Unhandled rejection in worker ${made}`,
      summary: "",
      filePath: "src/a.ts",
      evidenceKind: "traced",
      evidence: "",
      verificationStatus: "verified",
      state: "open",
      createdAt: "now",
      updatedAt: "now",
      ...rest,
    },
    votes,
  );
};

const vote = (vendor: string, stance: FindingVote["stance"] = "flagged"): FindingVote => ({
  voter: {
    kind: "model",
    vendor,
    selection: { providerId: ProviderId.make(vendor), providerKind: "codex", model: vendor },
  },
  stance,
});

const proof = (
  status: ProofBundle["status"],
  options: { excerpt?: string; stale?: boolean } = {},
): ReviewProof => ({
  kind: "ready",
  freshness: options.stale ? { kind: "stale", reason: "commit" } : { kind: "current" },
  bundle: {
    reviewId,
    binding: { worktreePath: "/repo", branch: "main", headSha: "a", treeHash: "b", dirty: false },
    status,
    checks: [
      {
        kind: "typecheck",
        directory: ".",
        command: "bun run typecheck",
        status: status === "failed" ? "failed" : "passed",
        excerpt: options.excerpt ?? "",
      },
    ],
    startedAt: "now",
  },
});

const notRun: ReviewProof = { kind: "not-run" };
const settle = (findings: ReadonlyArray<ReviewFinding>, now: ReviewProof = notRun) =>
  adjudicate(findings, { patterns: [], proof: now });
const placement = (item: ReviewFinding | undefined) => item?.adjudication?.placement;

describe("adjudicate", () => {
  it("caps the ranked list and keeps the strongest claims on it", () => {
    const mediums = Array.from({ length: 7 }, () => finding());
    const high = finding({ severity: "high" });
    const agreed = finding({}, [vote("openai"), vote("google")]);
    const settled = settle([...mediums, agreed, high]);

    const ranked = settled.filter((item) => placement(item) === "ranked");
    expect(ranked).toHaveLength(MAX_RANKED_FINDINGS);
    expect(ranked.slice(0, 2).map((item) => item.id)).toEqual([high.id, agreed.id]);
    expect(settled.filter((item) => placement(item) === "collapsed")).toHaveLength(4);
  });

  it("collapses nits and disputed medium claims, but not disputed high ones", () => {
    const disputed = [vote("openai"), vote("google", "refuted")];
    const [low, medium, high] = [
      finding({ severity: "low" }),
      finding({}, disputed),
      finding({ severity: "high" }, disputed),
    ];
    const settled = settle([low, medium, high]);
    const at = (id: string) => placement(settled.find((item) => item.id === id));
    expect([at(low.id), at(medium.id), at(high.id)]).toEqual(["collapsed", "collapsed", "ranked"]);
  });

  it("counts a vendor once, whichever of its models agree", () => {
    expect(agreementOf([vote("openai"), vote("openai", "confirmed")])).toBe("single");
    expect(agreementOf([vote("openai"), vote("google", "confirmed")])).toBe("consensus");
    expect(agreementOf([vote("openai"), vote("google"), vote("anthropic", "refuted")])).toBe(
      "dissent",
    );
  });

  it("drops a refuted claim only one vendor made", () => {
    const refuted = { verificationStatus: "refuted" } as const;
    expect(isOverruled(finding(refuted, [vote("openai")]))).toBe(true);
    expect(isOverruled(finding(refuted, [vote("openai"), vote("google")]))).toBe(false);
  });

  it("lets a failing check vote for a finding in the file it names", () => {
    const failed = proof("failed", { excerpt: "src/a.ts(3,1): error TS2322" });
    const [named, other] = settle(
      [finding({}, [vote("openai")]), finding({ filePath: "src/b.ts" }, [vote("openai")])],
      failed,
    );
    expect(named?.adjudication?.agreement).toBe("consensus");
    expect(other?.adjudication?.agreement).toBe("single");

    const [withdrawn] = settle(named ? [named] : [], proof("passed"));
    expect(withdrawn?.adjudication?.agreement).toBe("single");
  });
});

describe("reviewVerdict", () => {
  it("needs passing local checks before it calls a change ready", () => {
    expect(reviewVerdict([], notRun).outcome).toBe("unproven");
    expect(reviewVerdict([], proof("passed")).outcome).toBe("ready");
    expect(reviewVerdict([], proof("passed", { stale: true })).outcome).toBe("unproven");
  });

  it("is blocked by failing checks or a ranked finding", () => {
    expect(reviewVerdict([], proof("failed"))).toMatchObject({
      outcome: "needs-work",
      checks: "failed",
    });
    expect(reviewVerdict(settle([finding()]), proof("passed"))).toMatchObject({
      outcome: "needs-work",
      ranked: 1,
    });
  });
});

describe("dismiss-learning", () => {
  const project = ProjectId.make("project");
  const setup = () => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);
    for (const id of ["project", "other"])
      db.query(
        "INSERT INTO projects(id,name,path,created_at,updated_at) VALUES(?,'Demo',?,'now','now')",
      ).run(id, `/${id}`);
    const store = makeDismissalStore(db);
    const placed = (item: ReviewFinding, projectId = project) =>
      placement(adjudicate([item], { patterns: store.list(projectId), proof: notRun })[0]);
    return { store, placed };
  };
  const noisy = (filePath: string, rest: Partial<ReviewFinding> = {}) =>
    finding({ title: "Missing null check on session user", filePath, ...rest });

  it("quiets the same file after one dismissal and the project after two", () => {
    const { store, placed } = setup();
    store.learn(project, noisy("src/a.ts"));
    expect(placed(noisy("src/a.ts", { title: "Session user is missing a null check" }))).toBe(
      "suppressed",
    );
    expect(placed(noisy("src/b.ts"))).toBe("ranked");

    store.learn(project, noisy("src/b.ts"));
    expect(placed(noisy("src/c.ts"))).toBe("suppressed");
    expect(placed(noisy("src/c.ts", { title: "Race between two writers" }))).toBe("ranked");
    expect(placed(noisy("src/a.ts"), ProjectId.make("other"))).toBe("ranked");
  });

  it("never hides a serious security finding", () => {
    const { store, placed } = setup();
    const serious = { category: "security", severity: "high" } as const;
    store.learn(project, noisy("src/a.ts", serious));
    store.learn(project, noisy("src/a.ts", serious));
    expect(placed(noisy("src/a.ts", serious))).toBe("ranked");
  });

  it("forgets a pattern when its finding is reopened", () => {
    const { store, placed } = setup();
    store.learn(project, noisy("src/a.ts"));
    store.forget(project, noisy("src/a.ts"));
    expect(placed(noisy("src/a.ts"))).toBe("ranked");
  });
});
